// Integration tests for the grace window after an automatic advance (#1114,
// epic #1105), against a real PostgreSQL database with migrations V1-V56
// applied. POST /activities/:id/response runs with its real policy SQL and
// response writes, on item instances and the append-only responses table
// (#1372, epic #1364). Phases are inserted as phase start leaves them, with
// `start_trigger` and `started_at` (item-response-fixtures.mjs), so the suite
// does not depend on phase start (#1371). The window is measured by the
// database's clock, which fakes cannot check.
//
// Covered: an answer to the previous phase within 15 s of a deadline advance
// is stored against that phase, and a second answer appends an iteration;
// after 15 s, after a teacher's advance, to an older phase and to another
// session's phase it is refused with PHASE_CHANGED and nothing is written.
// The new body, without phaseId, takes the phase from the item instance. The
// group's view of earlier answers (getCachedPreviousGroupResponses) shows the
// late answer and is not cached inside the window, and is cached once it
// closes; the suite replaces Redis's get and set with an in-memory map.
//
// Run with `npm run test:integration`, setting ETHICAPP_INTEGRATION_DATABASE_URL
// to a disposable database. The tests insert users, designs, sessions, phases,
// item instances and responses of their own, which are not removed.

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

// Loaded in before(): the application's database settings are read when its
// modules are imported, so DATABASE_URL must be set first.
let app = null;

async function loadApplication() {
    process.env.DATABASE_URL = DATABASE_URL;
    pool = new pg.Pool({ connectionString: DATABASE_URL, max: 4 });

    const [
        { default: router, responseSubmissionEffects },
        { getCachedPreviousGroupResponses },
        { DEADLINE_GRACE_WINDOW_SECONDS },
        { default: redisClient },
        config,
        rpg2,
    ] = await Promise.all([
        import("../activities-student.js"),
        import("../../../helpers/student-activity-state-helper.js"),
        import("../../../helpers/student-response-policy.js"),
        import("../../../db/redis.js"),
        import("../../../config/database.config.js"),
        import("../../../db/rest-pg-2.js"),
    ]);
    // The cache is an in-memory map installed per test; no Redis is reached.
    redisClient.disconnect();

    return {
        router,
        responseSubmissionEffects,
        getCachedPreviousGroupResponses,
        windowSeconds: DEADLINE_GRACE_WINDOW_SECONDS,
        redisClient,
        async close() {
            await (await rpg2.getDBInstance(config.dbconnString)).end();
            await pool.end();
        },
    };
}

// Three phases; the second is a team phase that shows the group's answers to
// the first.
const PHASES = [{}, { mode: "team", prevPhasesResponse: [1] }, {}];

function submit(student, sessionId, body) {
    return requestRouter(app.router, {
        method:  "POST",
        path:    `/activities/${sessionId}/response`,
        body,
        session: student,
    });
}

// The student app's body (#1377): the item instance answered and the
// response body, with the phase the student loaded.
function answer(phase, value = 4) {
    return { phaseId: phase.id, itemInstanceId: phase.itemInstanceId, body: { value } };
}

async function storedValues(userId, itemInstanceId) {
    return (await fixtures.storedResponses(userId, itemInstanceId))
        .map(({ body, iteration }) => [body.value, iteration]);
}

describe("POST /activities/:id/response after an automatic advance (#1114)", {
    skip: SKIP_REASON,
}, () => {
    let teacher;
    let student;
    let peer;
    let outsider;
    let notifyTeacher;
    let dispatchHook;

    before(async () => {
        app = await loadApplication();
        teacher = await fixtures.createUser("P");
        student = await fixtures.createUser("A");
        peer = await fixtures.createUser("A");
        outsider = await fixtures.createUser("A");
    });

    after(async () => {
        await app?.close();
    });

    beforeEach(() => {
        notifyTeacher = mock.method(app.responseSubmissionEffects, "notifyTeacher", () => {});
        dispatchHook = mock.method(app.responseSubmissionEffects, "dispatchHook", async () => {});
    });

    afterEach(() => {
        mock.restoreAll();
    });

    async function assertRefused(response, code = "PHASE_CHANGED", status = 409) {
        assert.equal(response.status, status);
        assert.equal(response.body.code, code);
        assert.equal(notifyTeacher.mock.callCount(), 0);
        assert.equal(dispatchHook.mock.callCount(), 0);
    }

    it("stores an answer to the previous phase within the window, against that phase", async () => {
        const activity = await fixtures.createActivity(teacher, [student, peer], PHASES);
        const first = await fixtures.startPhase(activity, "teacher");
        const second = await fixtures.startPhase(activity, "deadline",
            { groupMembers: [student, peer] });

        const response = await submit(student, activity.sessionId, answer(first, 5));

        assert.equal(response.status, 201);
        assert.deepEqual(await storedValues(student.uid, first.itemInstanceId), [[5, 1]]);
        const [notifiedSession, notifiedPhase] = notifyTeacher.mock.calls[0].arguments;
        assert.deepEqual([notifiedSession, notifiedPhase], [activity.sessionId, first.id]);
        assert.equal(dispatchHook.mock.callCount(), 0);

        // An answer sent again in the window is the next iteration.
        const again = await submit(student, activity.sessionId, answer(first, 2));
        assert.equal(again.status, 201);
        assert.deepEqual(await storedValues(student.uid, first.itemInstanceId), [[5, 1], [2, 2]]);

        // The current phase still takes answers, which dispatch the hook and
        // store the student's group.
        const current = await submit(student, activity.sessionId, answer(second, 3));
        assert.equal(current.status, 201);
        assert.equal(dispatchHook.mock.callCount(), 1);
        assert.equal(dispatchHook.mock.calls[0].arguments[0].phaseId, second.id);
        const [stored] = await fixtures.storedResponses(student.uid, second.itemInstanceId);
        assert.equal(stored.group_id, second.groupId);
    });

    it("takes the previous phase from the item instance in the new body", async () => {
        const activity = await fixtures.createActivity(teacher, [student], PHASES);
        const first = await fixtures.startPhase(activity, "teacher");
        await fixtures.startPhase(activity, "deadline");

        const response = await submit(student, activity.sessionId, {
            itemInstanceId: first.itemInstanceId,
            body:           { value: 6 },
        });

        assert.equal(response.status, 201);
        assert.equal(notifyTeacher.mock.calls[0].arguments[1], first.id);
        assert.deepEqual(await storedValues(student.uid, first.itemInstanceId), [[6, 1]]);
    });

    it("keeps the window open until 15 s after the advance, and refuses after", async () => {
        const activity = await fixtures.createActivity(teacher, [student], PHASES);
        const first = await fixtures.startPhase(activity, "teacher");
        const second = await fixtures.startPhase(activity, "deadline");

        await fixtures.startedSecondsAgo(second.id, app.windowSeconds - 2);
        const late = await submit(student, activity.sessionId, answer(first));
        assert.equal(late.status, 201);

        notifyTeacher.mock.resetCalls();
        await fixtures.startedSecondsAgo(second.id, app.windowSeconds);
        await assertRefused(await submit(student, activity.sessionId, answer(first, 6)));
        await assertRefused(await submit(student, activity.sessionId, {
            itemInstanceId: first.itemInstanceId,
            body:           { value: 6 },
        }));
        assert.deepEqual(await storedValues(student.uid, first.itemInstanceId), [[4, 1]]);
    });

    it("refuses the previous phase after a teacher's advance", async () => {
        const activity = await fixtures.createActivity(teacher, [student], PHASES);
        const first = await fixtures.startPhase(activity, "teacher");
        await fixtures.startPhase(activity, "teacher");

        await assertRefused(await submit(student, activity.sessionId, answer(first)));
        assert.deepEqual(await storedValues(student.uid, first.itemInstanceId), []);
    });

    it("refuses an older phase, and another session's phase, within the window", async () => {
        const activity = await fixtures.createActivity(teacher, [student, peer], PHASES);
        const first = await fixtures.startPhase(activity, "teacher");
        const second = await fixtures.startPhase(activity, "deadline");
        const third = await fixtures.startPhase(activity, "deadline");

        // Another activity of the same student, also just advanced by the
        // deadline: its previous phase is not this session's.
        const other = await fixtures.createActivity(teacher, [student], PHASES);
        const otherFirst = await fixtures.startPhase(other, "teacher");
        await fixtures.startPhase(other, "deadline");

        await assertRefused(await submit(student, activity.sessionId, answer(first)));
        await assertRefused(await submit(student, activity.sessionId, answer(otherFirst)));
        assert.deepEqual(await storedValues(student.uid, first.itemInstanceId), []);
        assert.deepEqual(await storedValues(student.uid, otherFirst.itemInstanceId), []);

        // The phase just before the current one is still accepted.
        const response = await submit(student, activity.sessionId, answer(second));
        assert.equal(response.status, 201);
        assert.equal(notifyTeacher.mock.calls[0].arguments[1], second.id);
        assert.ok(third.id > second.id);
    });

    it("checks a late answer as a current one: enrollment, item and value", async () => {
        const activity = await fixtures.createActivity(teacher, [student], PHASES);
        const first = await fixtures.startPhase(activity, "teacher");
        const second = await fixtures.startPhase(activity, "deadline");
        mock.method(console, "warn", () => {});

        // A student of another session.
        await assertRefused(await submit(outsider, activity.sessionId, answer(first)),
            "SESSION_NOT_FOUND", 404);
        // The current phase's item, sent as the previous phase's.
        await assertRefused(await submit(student, activity.sessionId, {
            phaseId: first.id, itemInstanceId: second.itemInstanceId, body: { value: 3 },
        }), "QUESTION_NOT_IN_PHASE", 400);
        // A value out of the item's scale.
        const invalid = await submit(student, activity.sessionId, answer(first, 8));
        assert.equal(invalid.status, 400);
        assert.equal(invalid.body.code, "INVALID_RESPONSE");
        assert.equal(notifyTeacher.mock.callCount(), 0);

        assert.deepEqual(await storedValues(outsider.uid, first.itemInstanceId), []);
        assert.deepEqual(await storedValues(student.uid, first.itemInstanceId), []);
        assert.deepEqual(await storedValues(student.uid, second.itemInstanceId), []);
    });

    it("refuses the previous phase once the activity is finished", async () => {
        const activity = await fixtures.createActivity(teacher, [student], PHASES);
        const first = await fixtures.startPhase(activity, "teacher");
        await fixtures.startPhase(activity, "deadline");
        await query("UPDATE sessions SET status = 3, current_stage = NULL WHERE id = $1;",
            [activity.sessionId]);

        await assertRefused(await submit(student, activity.sessionId, answer(first)),
            "ACTIVITY_FINISHED");
    });

    it("does not cache the group's earlier answers in the window, and does after", async () => {
        const cache = new Map();
        mock.method(app.redisClient, "get", async key => cache.get(key) ?? null);
        mock.method(app.redisClient, "set", async (key, value) => {
            cache.set(key, value);
            return "OK";
        });

        // The cached views, without the session's content generation that
        // keys them (#1430).
        const cachedViews = () => [...cache.keys()]
            .filter(key => !key.endsWith(":content_generation")).length;

        const activity = await fixtures.createActivity(teacher, [student, peer], PHASES);
        const first = await fixtures.startPhase(activity, "teacher");
        const second = await fixtures.startPhase(activity, "deadline",
            { groupMembers: [student, peer] });
        const groupAnswers = async () => {
            const view = await app.getCachedPreviousGroupResponses(second.id, peer.uid, [1]);
            return view.phases.flatMap(phase => phase.tasks.flatMap(task =>
                task.responses.map(response => [response.userId, response.body.value])));
        };

        // The peer opens the team phase before the student's late answer.
        assert.deepEqual(await groupAnswers(), []);
        assert.equal(cachedViews(), 0);

        assert.equal((await submit(student, activity.sessionId, answer(first))).status, 201);
        assert.deepEqual(await groupAnswers(), [[student.uid, 4]]);
        assert.equal(cachedViews(), 0);

        // A second late answer: the view shows the latest iteration.
        assert.equal((await submit(student, activity.sessionId, answer(first, 6))).status, 201);
        assert.deepEqual(await groupAnswers(), [[student.uid, 6]]);

        // Once the window closed, the view is cached again.
        await fixtures.startedSecondsAgo(second.id, app.windowSeconds + 1);
        assert.deepEqual(await groupAnswers(), [[student.uid, 6]]);
        assert.equal(cachedViews(), 1);
    });
});
