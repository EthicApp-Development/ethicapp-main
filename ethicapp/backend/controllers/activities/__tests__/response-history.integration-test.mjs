// Integration tests for responses with their history (#1372, epic #1364,
// roadmap #1294 decision "Response history"), against a real PostgreSQL
// database with migrations V1-V57 applied: POST /activities/:id/response on
// item instances and the append-only responses table, the student state read
// back from the latest iterations (full_state, current_phase_state and the
// group's previous responses), and the teacher's history endpoint.
//
// Covered: each submission appended as the next iteration; an identical
// resubmission answered with the stored row; the same body after the item's
// revision rose stored again; a submission blocked on the unique constraint
// by a concurrent one, retried as the next iteration; several concurrent
// submissions stored with distinct iterations; the former v1 body of the
// student app, refused (#1380); a response to a superseded item instance,
// refused with nothing stored; the state built from the latest iteration of
// instances that are not superseded, with the generic fields only; the
// group's previous responses,
// limited to the phases the phase's `prev_ans` names and never the phase
// itself; and the history endpoint for the activity's teacher, another
// teacher and a student.
//
// The Redis cache client's get, set and del are replaced by an in-memory map.
// Run with `npm run test:integration`, setting ETHICAPP_INTEGRATION_DATABASE_URL
// to a disposable database. The tests insert users, designs, sessions,
// phases, groups, item instances and responses, and do not remove them.

import assert from "node:assert/strict";
import { after, afterEach, before, beforeEach, describe, it, mock } from "node:test";
import pg from "pg";

import { requestRouter } from "../../__tests__/fake-pg-pool.mjs";
import { createFixtures } from "./item-response-fixtures.mjs";

const DATABASE_URL = process.env.ETHICAPP_INTEGRATION_DATABASE_URL;
const SKIP_REASON = DATABASE_URL
    ? false
    : "ETHICAPP_INTEGRATION_DATABASE_URL is not set; integration tests skipped.";

if (SKIP_REASON) {
    console.warn(SKIP_REASON);
}

let pool = null;
const query = async (sql, params = []) => (await pool.query(sql, params)).rows;
const fixtures = createFixtures(query);
const cache = new Map();

let app = null;

async function loadApplication() {
    process.env.DATABASE_URL = DATABASE_URL;
    pool = new pg.Pool({ connectionString: DATABASE_URL, max: 8 });

    const [
        { default: studentRouter, responseSubmissionEffects },
        { studentResponseHookContext },
        { default: historyRouter },
        { default: groupsRouter },
        { storeResponse },
        { default: redisClient },
        config,
        rpg2,
    ] = await Promise.all([
        import("../activities-student.js"),
        import("../../../helpers/hook-dispatch-contexts.js"),
        import("../response-history.js"),
        import("../../groups.js"),
        import("../../../helpers/response-store.js"),
        import("../../../db/redis.js"),
        import("../../../config/database.config.js"),
        import("../../../db/rest-pg-2.js"),
    ]);
    redisClient.disconnect();
    redisClient.get = async key => cache.get(key) ?? null;
    redisClient.set = async (key, value) => {
        cache.set(key, value);
        return "OK";
    };
    redisClient.del = async (...keys) => keys.filter(key => cache.delete(key)).length;

    return {
        studentRouter,
        historyRouter,
        groupsRouter,
        responseSubmissionEffects,
        studentResponseHookContext,
        storeResponse,
        async close() {
            delete redisClient.get;
            delete redisClient.set;
            delete redisClient.del;
            await (await rpg2.getDBInstance(config.dbconnString)).end();
            await pool.end();
        },
    };
}

const PHASES = [{}, { mode: "team", prevPhasesResponse: [1] }];

function submit(student, sessionId, body) {
    return requestRouter(app.studentRouter, {
        method:  "POST",
        path:    `/activities/${sessionId}/response`,
        body,
        session: student,
    });
}

function answer(phase, body) {
    return { itemInstanceId: phase.itemInstanceId, body };
}

async function history(activity, userId, session) {
    return requestRouter(app.historyRouter, {
        path: `/activities/${activity.sessionId}/users/${userId}/responses/history`,
        session,
    });
}

describe("responses with their history (#1372)", { skip: SKIP_REASON }, () => {
    let teacher;
    let otherTeacher;
    let student;
    let peer;
    let notifyTeacher;
    let dispatchHook;

    before(async () => {
        app = await loadApplication();
        teacher = await fixtures.createUser("P");
        otherTeacher = await fixtures.createUser("P");
        student = await fixtures.createUser("A");
        peer = await fixtures.createUser("A");
    });

    after(async () => {
        await app?.close();
    });

    beforeEach(() => {
        cache.clear();
        notifyTeacher = mock.method(app.responseSubmissionEffects, "notifyTeacher", () => {});
        dispatchHook = mock.method(app.responseSubmissionEffects, "dispatchHook", async () => {});
    });

    afterEach(() => {
        mock.restoreAll();
    });

    it("appends each submission as the next iteration, and returns an identical one", async () => {
        const activity = await fixtures.createActivity(teacher, [student], PHASES);
        const first = await fixtures.startPhase(activity);

        const one = await submit(student, activity.sessionId,
            answer(first, { value: 3, justification: "  First thought  " }));
        const two = await submit(student, activity.sessionId, answer(first, { value: 5 }));
        const same = await submit(student, activity.sessionId, answer(first, { value: 5 }));

        assert.deepEqual([one.status, two.status, same.status], [201, 201, 200]);
        assert.deepEqual([one.body.response.iteration, two.body.response.iteration], [1, 2]);
        assert.equal(same.body.created, false);
        assert.equal(same.body.response.id, two.body.response.id);
        assert.deepEqual(await fixtures.storedResponses(student.uid, first.itemInstanceId), [
            {
                body:            { value: 3, justification: "First thought" },
                iteration:       1,
                item_revision:   1,
                group_id:        null,
                response_schema: "semantic-differential-response/v1",
            },
            {
                body:            { value: 5 },
                iteration:       2,
                item_revision:   1,
                group_id:        null,
                response_schema: "semantic-differential-response/v1",
            },
        ]);
        // The identical resubmission set nothing off.
        assert.equal(notifyTeacher.mock.callCount(), 2);
        assert.equal(dispatchHook.mock.callCount(), 2);
        // The hook's v2 context, built from the activity's snapshot (#1376).
        const context = await app.studentResponseHookContext(dispatchHook.mock.calls[1].arguments[0]);
        assert.equal(context.contextVersion, 2);
        assert.deepEqual(context.source, { kind: "response", id: two.body.response.id });
        assert.deepEqual(
            [context.sessionId, context.phaseId, context.phaseNumber, context.itemInstanceId,
                context.responseId, context.iteration, context.userId, context.groupId],
            [activity.sessionId, first.id, 1, first.itemInstanceId, two.body.response.id, 2,
                student.uid, null]
        );
        assert.match(context.phaseKey, /^[0-9a-f-]{36}$/u);
        assert.equal(context.itemType, "semantic-differential");
        assert.deepEqual(context.body, { value: 5 });
    });

    it("stores the same body again once the item's revision rose", async () => {
        const activity = await fixtures.createActivity(teacher, [student], PHASES);
        const first = await fixtures.startPhase(activity);

        await submit(student, activity.sessionId, answer(first, { value: 4 }));
        await query("UPDATE item_instances SET revision = 2 WHERE id = $1;", [first.itemInstanceId]);
        const again = await submit(student, activity.sessionId, answer(first, { value: 4 }));

        assert.equal(again.status, 201);
        assert.deepEqual(
            (await fixtures.storedResponses(student.uid, first.itemInstanceId))
                .map(({ iteration, item_revision: revision }) => [iteration, revision]),
            [[1, 1], [2, 2]]);
    });

    it("retries a submission that a concurrent one beat to the iteration", async () => {
        const activity = await fixtures.createActivity(teacher, [student], PHASES);
        const first = await fixtures.startPhase(activity);

        // A concurrent submission holds iteration 1, not yet committed.
        const concurrent = await pool.connect();
        try {
            await concurrent.query("BEGIN");
            await concurrent.query(`
                INSERT INTO responses (item_instance_id, user_id, response_schema, body,
                                       item_revision, iteration)
                VALUES ($1, $2, 'semantic-differential-response/v1', '{"value": 1}', 1, 1);
            `, [first.itemInstanceId, student.uid]);

            const connects = [];
            const stored = app.storeResponse({
                itemInstance:   { id: first.itemInstanceId, phaseId: first.id, revision: 1 },
                userId:         student.uid,
                responseSchema: "semantic-differential-response/v1",
                body:           { value: 2 },
            }, {
                connect: async () => {
                    connects.push(Date.now());
                    return pool.connect();
                },
            });
            // The store read no row and waits on the unique index.
            await new Promise(resolve => setTimeout(resolve, 300));
            await concurrent.query("COMMIT");

            const { response, created } = await stored;
            assert.equal(created, true);
            assert.equal(response.iteration, 2);
            assert.equal(connects.length, 2, "one retry");
        } finally {
            concurrent.release();
        }
        assert.deepEqual(
            (await fixtures.storedResponses(student.uid, first.itemInstanceId))
                .map(({ body, iteration }) => [body.value, iteration]),
            [[1, 1], [2, 2]]);
    });

    it("stores concurrent submissions with distinct iterations", async () => {
        const activity = await fixtures.createActivity(teacher, [student], PHASES);
        const first = await fixtures.startPhase(activity);

        const responses = await Promise.all([1, 2, 3, 4].map(value =>
            submit(student, activity.sessionId, answer(first, { value }))));

        assert.deepEqual(responses.map(({ status }) => status), [201, 201, 201, 201]);
        const stored = await fixtures.storedResponses(student.uid, first.itemInstanceId);
        assert.deepEqual(stored.map(({ iteration }) => iteration), [1, 2, 3, 4]);
        assert.deepEqual(stored.map(({ body }) => body.value).sort(), [1, 2, 3, 4]);
    });

    it("stores concurrent identical submissions once", async () => {
        const activity = await fixtures.createActivity(teacher, [student], PHASES);
        const first = await fixtures.startPhase(activity);

        const responses = await Promise.all([1, 2, 3].map(() =>
            submit(student, activity.sessionId, answer(first, { value: 6 }))));

        assert.deepEqual(responses.map(({ status }) => status).sort(), [200, 200, 201]);
        assert.equal((await fixtures.storedResponses(student.uid, first.itemInstanceId)).length, 1);
    });

    it("refuses the former v1 body, and tells the teacher only the generic fields", async () => {
        const activity = await fixtures.createActivity(teacher, [student], PHASES);
        const first = await fixtures.startPhase(activity);

        const refused = await submit(student, activity.sessionId, {
            phaseId: first.id, questionId: first.itemInstanceId, value: 2, justification: "",
        });
        assert.equal(refused.status, 400);
        assert.equal(refused.body.code, "INVALID_REQUEST");
        assert.deepEqual(await fixtures.storedResponses(student.uid, first.itemInstanceId), []);
        assert.equal(notifyTeacher.mock.callCount(), 0);

        const response = await submit(student, activity.sessionId, answer(first, { value: 2 }));
        assert.equal(response.status, 201);
        // The teacher's notification is the response in the shape of the
        // teacher's APIs (#1374), with its phase, and no v1 field.
        const notification = notifyTeacher.mock.calls[0].arguments[2];
        assert.deepEqual(Object.keys(notification).sort(), [
            "body", "groupId", "itemInstanceId", "itemKey", "iteration", "phaseId", "submittedAt",
            "userId",
        ]);
        assert.deepEqual(
            [notification.itemInstanceId, notification.phaseId, notification.userId,
                notification.body],
            [first.itemInstanceId, first.id, student.uid, { value: 2 }]);
    });

    it("refuses a response to a superseded item instance with 409 ITEM_SUPERSEDED, and stores "
        + "nothing", async () => {
        const activity = await fixtures.createActivity(teacher, [student], PHASES);
        const first = await fixtures.startPhase(activity);
        await query("UPDATE item_instances SET superseded_at = now() WHERE id = $1;",
            [first.itemInstanceId]);
        await fixtures.addItemInstance(activity, first.id, 1);

        for (const body of [
            answer(first, { value: 3 }),
            { phaseId: first.id, ...answer(first, { value: 3 }) },
        ]) {
            const refused = await submit(student, activity.sessionId, body);
            assert.equal(refused.status, 409);
            assert.equal(refused.body.code, "ITEM_SUPERSEDED");
        }
        assert.deepEqual(await fixtures.storedResponses(student.uid, first.itemInstanceId), []);
        assert.equal(notifyTeacher.mock.callCount(), 0);
        assert.equal(dispatchHook.mock.callCount(), 0);
    });

    describe("the student state, read back from the latest iterations", () => {
        let activity;
        let first;
        let second;

        before(async () => {
            activity = await fixtures.createActivity(teacher, [student, peer], PHASES);
            first = await fixtures.startPhase(activity);
            for (const [user, value] of [[student, 2], [student, 6], [peer, 3]]) {
                const response = await submit(user, activity.sessionId,
                    answer(first, { value, justification: `Value ${value}` }));
                assert.equal(response.status, 201);
            }
            second = await fixtures.startPhase(activity, "teacher",
                { groupMembers: [student, peer] });
            for (const [user, value] of [[peer, 1], [peer, 4]]) {
                await submit(user, activity.sessionId, answer(second, { value }));
            }
        });

        function fullState(invalidate = true) {
            return requestRouter(app.studentRouter, {
                path:    `/activities/${activity.sessionId}/users/${student.uid}/full_state`
                    + `?invalidate=${invalidate}`,
                session: student,
            });
        }

        it("gives full_state the item instances as tasks and the latest responses", async () => {
            const { status, body } = await fullState();

            assert.equal(status, 200);
            const [phaseOne, phaseTwo] = body.state.phases.sort((a, b) => a.number - b.number);
            assert.deepEqual(phaseOne.tasks.map(task => ({
                itemInstanceId: task.itemInstanceId,
                itemType:       task.itemType,
                order:          task.order,
                points:         task.definition.points,
                question:       task.definition.q_text,
            })), [{
                itemInstanceId: first.itemInstanceId,
                itemType:       "semantic-differential",
                order:          1,
                points:         7,
                question:       "Is it fair?",
            }]);
            // No v1 field names (#1380).
            for (const name of ["id", "title", "numValues", "minWordCount", "leftPole"]) {
                assert.equal(Object.hasOwn(phaseOne.tasks[0], name), false, name);
            }
            assert.equal(phaseOne.tasks[0].itemKey, activity.snapshot.phases[0].items[0].key);
            assert.deepEqual(phaseOne.responses.map(response => ({
                itemInstanceId: response.itemInstanceId,
                body:           response.body,
                iteration:      response.iteration,
            })), [{
                itemInstanceId: first.itemInstanceId,
                body:           { value: 6, justification: "Value 6" },
                iteration:      2,
            }]);
            for (const name of ["taskId", "selection", "justification", "timestamp"]) {
                assert.equal(Object.hasOwn(phaseOne.responses[0], name), false, name);
            }
            // The peer's latest answer in the team phase they share.
            assert.deepEqual(phaseTwo.peerResponses.map(response => ({
                itemInstanceId: response.itemInstanceId,
                value:          response.body.value,
                iteration:      response.iteration,
                peer:           response.peer.id,
            })), [{ itemInstanceId: second.itemInstanceId, value: 4, iteration: 2, peer: peer.uid }]);
            assert.deepEqual(phaseTwo.features.previousResponses, [1]);
            assert.deepEqual(phaseOne.peerResponses, []);
        });

        it("gives current_phase_state the phase's item instances", async () => {
            const { status, body } = await requestRouter(app.studentRouter, {
                path:    `/activities/${activity.sessionId}/current_phase_state?invalidate=true`,
                session: student,
            });

            assert.equal(status, 200);
            assert.equal(body.phase.id, second.id);
            assert.deepEqual(body.phase.tasks.map(({ itemInstanceId }) => itemInstanceId),
                [second.itemInstanceId]);
            assert.deepEqual(body.phase.features.previousResponses, [1]);
            // No blank v1 responses (#1380): a new phase has none yet.
            assert.deepEqual(body.phase.responses, []);
        });

        it("gives the group's previous responses the latest iteration of each member", async () => {
            const { status, body } = await requestRouter(app.groupsRouter, {
                path:    `/phases/${second.id}/user_group/${student.uid}/previous_responses`
                    + "?phase_numbers=1&invalidate=true",
                session: student,
            });

            assert.equal(status, 200);
            const [task] = body.phases[0].tasks;
            assert.equal(task.itemInstanceId, first.itemInstanceId);
            assert.equal(task.order, 1);
            assert.deepEqual(task.responses.map(({ userId, body: answer, iteration }) =>
                [userId, answer.value, iteration]).sort((a, b) => a[0] - b[0]),
            [[student.uid, 6, 2], [peer.uid, 3, 1]].sort((a, b) => a[0] - b[0]));
        });

        it("limits the group's previous responses to the phase's prev_ans, never the phase itself",
            async () => {
                const previous = phaseNumbers => requestRouter(app.groupsRouter, {
                    path: `/phases/${second.id}/user_group/${student.uid}/previous_responses`
                        + `?phase_numbers=${phaseNumbers}&invalidate=true`,
                    session: student,
                });

                // The peer answered the current phase; those answers never
                // come back, whatever the request names.
                const asked = await previous("2,1,3");
                assert.equal(asked.status, 200);
                assert.deepEqual(asked.body.phases.map(({ phaseNumber }) => phaseNumber), [1]);

                for (const phaseNumbers of ["2", "3", "2,3"]) {
                    const refused = await previous(phaseNumbers);
                    assert.equal(refused.status, 200);
                    assert.deepEqual(refused.body, { phaseAnonymous: false, participants: [], phases: [] },
                        phaseNumbers);
                }

                // An earlier phase that prev_ans does not name is not read
                // either.
                await query("UPDATE stages SET prev_ans = '[]' WHERE id = $1;", [second.id]);
                try {
                    assert.deepEqual((await previous("1")).body.phases, []);
                } finally {
                    await query("UPDATE stages SET prev_ans = '[1]' WHERE id = $1;", [second.id]);
                }
            });

        it("leaves out superseded item instances, and keeps them in the history", async () => {
            await query("UPDATE item_instances SET superseded_at = now() WHERE id = $1;",
                [first.itemInstanceId]);
            const replacement = await fixtures.addItemInstance(activity, first.id, 1);

            const { body } = await fullState();
            const phaseOne = body.state.phases.find(phase => phase.number === 1);
            assert.deepEqual(phaseOne.tasks.map(({ itemInstanceId }) => itemInstanceId), [replacement]);
            assert.deepEqual(phaseOne.responses, []);

            const { status, body: historyBody } = await history(activity, student.uid, teacher);
            assert.equal(status, 200);
            const superseded = historyBody.items.find(item =>
                item.itemInstanceId === first.itemInstanceId);
            assert.ok(superseded.supersededAt);
            assert.deepEqual(superseded.responses.map(({ iteration }) => iteration), [1, 2]);
        });
    });

    describe("GET /activities/:session_id/users/:user_id/responses/history", () => {
        let activity;
        let first;
        let second;

        before(async () => {
            activity = await fixtures.createActivity(teacher, [student, peer], PHASES);
            first = await fixtures.startPhase(activity);
            await submit(student, activity.sessionId, answer(first, { value: 1 }));
            await submit(student, activity.sessionId,
                answer(first, { value: 2, justification: "Changed my mind" }));
            second = await fixtures.startPhase(activity, "teacher",
                { groupMembers: [student, peer] });
            await submit(student, activity.sessionId, answer(second, { value: 7 }));
            await submit(peer, activity.sessionId, answer(second, { value: 3 }));
        });

        it("gives the activity's teacher every iteration per item instance", async () => {
            const { status, body } = await history(activity, student.uid, teacher);

            assert.equal(status, 200);
            assert.equal(body.sessionId, activity.sessionId);
            assert.equal(body.userId, student.uid);
            assert.deepEqual(body.items.map(item => ({
                itemInstanceId: item.itemInstanceId,
                phaseNumber:    item.phaseNumber,
                itemKey:        item.itemKey,
                itemType:       item.itemType,
                revision:       item.revision,
                responses:      item.responses.map(({ iteration, itemRevision, body: value, groupId }) =>
                    ({ iteration, itemRevision, body: value, groupId })),
            })), [
                {
                    itemInstanceId: first.itemInstanceId,
                    phaseNumber:    1,
                    itemKey:        activity.snapshot.phases[0].items[0].key,
                    itemType:       "semantic-differential",
                    revision:       1,
                    responses:      [
                        { iteration: 1, itemRevision: 1, body: { value: 1 }, groupId: null },
                        {
                            iteration:    2,
                            itemRevision: 1,
                            body:         { value: 2, justification: "Changed my mind" },
                            groupId:      null,
                        },
                    ],
                },
                {
                    itemInstanceId: second.itemInstanceId,
                    phaseNumber:    2,
                    itemKey:        activity.snapshot.phases[1].items[0].key,
                    itemType:       "semantic-differential",
                    revision:       1,
                    responses:      [
                        { iteration: 1, itemRevision: 1, body: { value: 7 }, groupId: second.groupId },
                    ],
                },
            ]);
            assert.ok(body.items[0].responses.every(({ submittedAt, responseId }) =>
                typeof submittedAt === "string" && Number.isInteger(responseId)));
        });

        it("gives a participant without responses, or another user, no items", async () => {
            const outsider = await fixtures.createUser("A");

            const { status, body } = await history(activity, outsider.uid, teacher);

            assert.equal(status, 200);
            assert.deepEqual(body.items, []);
        });

        it("answers another teacher with 404 and a student with 403", async () => {
            const other = await history(activity, student.uid, otherTeacher);
            const asStudent = await history(activity, student.uid, student);
            const unknown = await requestRouter(app.historyRouter, {
                path:    `/activities/${2_000_000_000}/users/${student.uid}/responses/history`,
                session: teacher,
            });

            assert.equal(other.status, 404);
            assert.deepEqual(other.body, { error: "Session not found." });
            assert.deepEqual(unknown, other);
            assert.equal(asStudent.status, 403);
        });
    });

    it("never stores a response to an item instance of another session", async () => {
        const activity = await fixtures.createActivity(teacher, [student], PHASES);
        await fixtures.startPhase(activity);
        const other = await fixtures.createActivity(teacher, [student], PHASES);
        const otherFirst = await fixtures.startPhase(other);

        const response = await submit(student, activity.sessionId,
            answer(otherFirst, { value: 1 }));

        assert.equal(response.status, 400);
        assert.equal(response.body.code, "QUESTION_NOT_IN_PHASE");
        assert.deepEqual(await fixtures.storedResponses(student.uid, otherFirst.itemInstanceId), []);
    });
});
