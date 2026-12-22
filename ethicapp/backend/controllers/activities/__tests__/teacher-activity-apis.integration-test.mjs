// Integration tests of the teacher's activity APIs on the generic model
// (#1374, epic #1364), against a real PostgreSQL database with migrations
// V1-V56 applied: GET /activities/:session_id/responses,
// GET /groups/:group_id/responses, GET /activities/:session_id/phases,
// GET /activities/:session_id/descriptor, GET /phases/:id/stats and the
// teacher's `onResponseSubmitted` payload.
//
// The activity has two phases (an individual one with two items, and a team
// one with a group), several iterations per participant and, in the first
// phase, a superseded item instance with a response, which every endpoint
// leaves out, and the group has a closed and an open chat room, of which
// the phases, the descriptor and the group responses name the open one.
// Each endpoint reads the latest iteration, keeps the v1 fields
// of the AngularJS dashboard, and answers another teacher as an unknown id.
//
// The Redis cache client's get, set and del are replaced by an in-memory map.
// Run with `npm run test:integration`, setting ETHICAPP_INTEGRATION_DATABASE_URL
// to a disposable database. The tests insert users, designs, sessions,
// phases, groups, item instances and responses, and do not remove them.

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, afterEach, before, describe, it, mock } from "node:test";
import pg from "pg";

import { requestRouter } from "../../__tests__/fake-pg-pool.mjs";
import { createFixtures, SD_DEFINITION } from "./item-response-fixtures.mjs";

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
        { default: teacherRouter },
        { default: commonRouter },
        { default: phasesRouter },
        { default: studentRouter, responseSubmissionEffects },
        { default: redisClient },
        config,
        rpg2,
    ] = await Promise.all([
        import("../activities-teacher.js"),
        import("../activities-common.js"),
        import("../../phases.js"),
        import("../activities-student.js"),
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
        routers: [teacherRouter, commonRouter, phasesRouter],
        studentRouter,
        responseSubmissionEffects,
        async close() {
            delete redisClient.get;
            delete redisClient.set;
            delete redisClient.del;
            await (await rpg2.getDBInstance(config.dbconnString)).end();
            await pool.end();
        },
    };
}

function get(path, session) {
    return requestRouter(app.routers, { path, session });
}

async function respond(itemInstanceId, user, iteration, body, groupId = null) {
    await query(`
        INSERT INTO responses (item_instance_id, user_id, group_id, response_schema, body,
                               item_revision, iteration, submitted_at)
        VALUES ($1, $2, $3, 'semantic-differential-response/v1', $4, 1, $5::integer,
                now() + $5::integer * interval '1 second');
    `, [itemInstanceId, user.uid, groupId, body, iteration]);
}

describe("the teacher's activity APIs on the generic model (#1374)", { skip: SKIP_REASON }, () => {
    let teacher;
    let otherTeacher;
    let ana;
    let beto;
    let carla;
    let activity;
    let first;
    let second;
    let secondItemId;
    let supersededItemId;
    let openRoomId;
    const PHASES = [{}, { mode: "team" }];

    before(async () => {
        app = await loadApplication();
        teacher = await fixtures.createUser("P");
        otherTeacher = await fixtures.createUser("P");
        ana = await fixtures.createUser("A");
        beto = await fixtures.createUser("A");
        carla = await fixtures.createUser("A");

        activity = await fixtures.createActivity(teacher, [ana, beto, carla], PHASES);
        first = await fixtures.startPhase(activity);
        secondItemId = await fixtures.addItemInstance(activity, first.id, 1, { position: 1 });
        // An instance a phase restart replaced (roadmap #1294 decision 2).
        const [superseded] = await query(`
            INSERT INTO item_instances (session_id, phase_id, item_key, position, item_type,
                                        definition_schema, definition, superseded_at)
            VALUES ($1, $2, $3, 0, 'semantic-differential', 'semantic-differential/v1', $4,
                    now())
            RETURNING id;
        `, [activity.sessionId, first.id, randomUUID(), SD_DEFINITION]);
        supersededItemId = Number(superseded.id);
        // Carla joined after the groups were formed (#930): she has none.
        second = await fixtures.startPhase(activity, "teacher", { groupMembers: [ana, beto] });
        // The group's chat room (#1373): a closed one, then the open one.
        await query(`
            INSERT INTO chat_rooms (session_id, phase_id, group_id, opened_at, closed_at)
            VALUES ($1, $2, $3, now() - interval '1 minute', now());
        `, [activity.sessionId, second.id, second.groupId]);
        const [room] = await query(`
            INSERT INTO chat_rooms (session_id, phase_id, group_id)
            VALUES ($1, $2, $3)
            RETURNING id;
        `, [activity.sessionId, second.id, second.groupId]);
        openRoomId = Number(room.id);

        await respond(first.itemInstanceId, ana, 1, { value: 1 });
        await respond(first.itemInstanceId, ana, 2, { value: 5, justification: "Changed" });
        await respond(first.itemInstanceId, beto, 1, { value: 3 });
        await respond(secondItemId, ana, 1, { value: 2 });
        await respond(supersededItemId, ana, 1, { value: 7 });
        await respond(second.itemInstanceId, ana, 1, { value: 2 }, second.groupId);
        await respond(second.itemInstanceId, ana, 2, { value: 4 }, second.groupId);
        await respond(second.itemInstanceId, beto, 1, { value: 6 }, second.groupId);
    });

    after(async () => {
        await app?.close();
    });

    afterEach(() => {
        mock.restoreAll();
    });

    function brief(response) {
        return [response.itemInstanceId, response.userId, response.iteration, response.body.value];
    }

    describe("GET /activities/:session_id/responses", () => {
        it("returns the latest iteration per participant and item, by phase", async () => {
            const { status, body } = await get(`/activities/${activity.sessionId}/responses`,
                teacher);

            assert.equal(status, 200);
            assert.deepEqual(body.phases.map(({ phaseId, phaseNumber, phase_number: legacy }) =>
                [phaseId, phaseNumber, legacy]), [[first.id, 1, 1], [second.id, 2, 2]]);
            // In participant and item order; the superseded instance is left out.
            assert.deepEqual(body.phases[0].responses.map(brief), [
                [first.itemInstanceId, ana.uid, 2, 5],
                [secondItemId, ana.uid, 1, 2],
                [first.itemInstanceId, beto.uid, 1, 3],
            ]);
            assert.deepEqual(body.phases[1].responses.map(brief), [
                [second.itemInstanceId, ana.uid, 2, 4],
                [second.itemInstanceId, beto.uid, 1, 6],
            ]);

            const [latest] = body.phases[0].responses;
            assert.equal(latest.itemKey, activity.snapshot.phases[0].items[0].key);
            assert.equal(latest.groupId, null);
            assert.deepEqual(latest.body, { value: 5, justification: "Changed" });
            assert.ok(!Number.isNaN(Date.parse(latest.submittedAt)));
            // The v1 fields of the dashboard (#1378 stops reading them).
            assert.deepEqual({
                stageid: latest.stageid, orden: latest.orden, uid: latest.uid,
                tmid: latest.tmid, did: latest.did, sel: latest.sel, comment: latest.comment,
            }, {
                stageid: first.id, orden: 1, uid: ana.uid, tmid: null,
                did: first.itemInstanceId, sel: 5, comment: "Changed",
            });
            assert.equal(body.phases[1].responses[0].tmid, second.groupId);
            assert.equal(body.phases[0].responses[1].orden, 2);
        });

        it("answers another teacher as an unknown session, and refuses a student", async () => {
            const other = await get(`/activities/${activity.sessionId}/responses`, otherTeacher);
            const student = await get(`/activities/${activity.sessionId}/responses`, ana);

            assert.equal(other.status, 404);
            assert.deepEqual(other.body, { error: "Session not found." });
            assert.equal(student.status, 403);
        });
    });

    describe("GET /groups/:group_id/responses", () => {
        it("lists each member's latest response to the phase's items", async () => {
            const { status, body } = await get(
                `/groups/${second.groupId}/responses?phase_id=${second.id}`, teacher);

            assert.equal(status, 200);
            assert.equal(body.chatRoomId, openRoomId, "the group's open room");
            assert.deepEqual(body.responses.map(brief), [
                [second.itemInstanceId, ana.uid, 2, 4],
                [second.itemInstanceId, beto.uid, 1, 6],
            ]);
            const [response] = body.responses;
            assert.equal(response.groupId, second.groupId);
            assert.equal(response.itemKey, activity.snapshot.phases[1].items[0].key);
            assert.equal(response.userName, "Integration user");
            assert.deepEqual({
                phaseId: response.phaseId, questionOrder: response.questionOrder,
                questionId: response.questionId, value: response.value,
            }, { phaseId: second.id, questionOrder: 1, questionId: second.itemInstanceId, value: 4 });
        });

        it("answers a group of another phase and another teacher with 404", async () => {
            const mismatch = await get(
                `/groups/${second.groupId}/responses?phase_id=${first.id}`, teacher);
            const other = await get(
                `/groups/${second.groupId}/responses?phase_id=${second.id}`, otherTeacher);

            assert.equal(mismatch.status, 404);
            assert.equal(other.status, 404);
            assert.deepEqual(other.body, { error: "Phase not found." });
        });
    });

    describe("GET /activities/:session_id/phases and the descriptor", () => {
        const itemIds = phase => phase.items.map(({ itemInstanceId }) => itemInstanceId);

        it("gives each phase its snapshot key and its items that are not superseded", async () => {
            const { status, body } = await get(`/activities/${activity.sessionId}/phases`, teacher);

            assert.equal(status, 200);
            assert.deepEqual(body.phases.map(({ id, number, type }) => [id, number, type]),
                [[first.id, 1, "individual"], [second.id, 2, "team"]]);
            assert.deepEqual(body.phases.map(({ phaseKey }) => phaseKey),
                activity.snapshot.phases.map(({ key }) => key));
            assert.deepEqual(itemIds(body.phases[0]), [first.itemInstanceId, secondItemId]);
            assert.deepEqual(body.phases[0].items[0], {
                itemInstanceId:   first.itemInstanceId,
                itemKey:          activity.snapshot.phases[0].items[0].key,
                itemType:         "semantic-differential",
                position:         0,
                definitionSchema: "semantic-differential/v1",
                definition:       SD_DEFINITION,
                revision:         1,
            });
            assert.deepEqual(itemIds(body.phases[1]), [second.itemInstanceId]);
            assert.deepEqual(body.phases.map(({ chatRooms }) => chatRooms), [
                [],
                [{ chatRoomId: openRoomId, groupId: second.groupId, closed: false }],
            ]);
        });

        it("gives the descriptor's phases their items and the v1 questions", async () => {
            const { status, body } = await get(`/activities/${activity.sessionId}/descriptor`,
                teacher);

            assert.equal(status, 200);
            const { phases, currentPhase } = body.descriptor;
            assert.deepEqual(phases.map(({ id, number, mode }) => [id, number, mode]),
                [[first.id, 1, "individual"], [second.id, 2, "team"]]);
            assert.equal(currentPhase.id, second.id);
            assert.equal(phases[0].phaseKey, activity.snapshot.phases[0].key);
            assert.deepEqual(itemIds(phases[0]), [first.itemInstanceId, secondItemId]);
            assert.deepEqual(phases[1].chatRooms,
                [{ chatRoomId: openRoomId, groupId: second.groupId, closed: false }]);
            assert.deepEqual(phases[0].questions.map(({ id, number, justify, range }) =>
                [id, number, justify, range]), [
                [first.itemInstanceId, 1, false, 7],
                [secondItemId, 2, false, 7],
            ]);
        });

        it("answers another teacher as an unknown session", async () => {
            const phases = await get(`/activities/${activity.sessionId}/phases`, otherTeacher);
            const descriptor = await get(`/activities/${activity.sessionId}/descriptor`,
                otherTeacher);

            assert.deepEqual([phases.status, descriptor.status], [404, 404]);
        });
    });

    describe("GET /phases/:id/stats", () => {
        it("counts one response per participant, the latest iteration", async () => {
            const { status, body } = await get(`/phases/${first.id}/stats`, teacher);

            assert.equal(status, 200);
            assert.equal(body.phaseId, first.id);
            assert.equal(body.expectedResponsesPerQuestion, 3);
            assert.deepEqual(body.items.map(({ itemInstanceId, position, statistics }) =>
                [itemInstanceId, position, statistics.count, statistics.mean]), [
                [first.itemInstanceId, 0, 2, 4],
                [secondItemId, 1, 1, 2],
            ]);
            assert.deepEqual(body.items[0].statistics.distribution.map(({ count }) => count),
                [0, 0, 1, 0, 1, 0, 0]);
            assert.deepEqual(body.responseStats, [
                { question: first.itemInstanceId, responses: 2 },
                { question: secondItemId, responses: 1 },
            ]);

            const team = await get(`/phases/${second.id}/stats`, teacher);
            assert.deepEqual(team.body.items.map(({ statistics }) => statistics.mean), [5]);
        });

        it("answers another teacher as an unknown phase", async () => {
            const { status, body } = await get(`/phases/${first.id}/stats`, otherTeacher);

            assert.equal(status, 404);
            assert.deepEqual(body, { error: "Phase not found." });
        });
    });

    describe("onResponseSubmitted", () => {
        it("carries the stored response in the responses' shape, with its phase", async () => {
            const notifyTeacher = mock.method(app.responseSubmissionEffects, "notifyTeacher",
                () => {});
            mock.method(app.responseSubmissionEffects, "dispatchHook", async () => {});

            const submitted = await requestRouter(app.studentRouter, {
                method:  "POST",
                path:    `/activities/${activity.sessionId}/response`,
                body:    { itemInstanceId: second.itemInstanceId, body: { value: 1 } },
                session: beto,
            });

            assert.equal(submitted.status, 201);
            const [sessionId, phaseId, payload] = notifyTeacher.mock.calls[0].arguments;
            assert.deepEqual([sessionId, phaseId], [activity.sessionId, second.id]);
            assert.equal(typeof payload.submittedAt, "object", "the stored timestamp");
            assert.deepEqual({ ...payload, submittedAt: undefined }, {
                itemInstanceId: second.itemInstanceId,
                itemKey:        activity.snapshot.phases[1].items[0].key,
                userId:         beto.uid,
                groupId:        second.groupId,
                body:           { value: 1 },
                iteration:      2,
                submittedAt:    undefined,
                phaseId:        second.id,
                type:           "semantic_differential",
                uid:            beto.uid,
                did:            second.itemInstanceId,
                sel:            1,
                comment:        null,
            });

            // The responses endpoint now gives that iteration.
            const { body } = await get(`/activities/${activity.sessionId}/responses`, teacher);
            assert.deepEqual(body.phases[1].responses.map(brief)[1],
                [second.itemInstanceId, beto.uid, 2, 1]);
        });
    });
});
