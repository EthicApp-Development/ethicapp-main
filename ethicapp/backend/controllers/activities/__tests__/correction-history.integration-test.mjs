// Integration tests for the corrections history of a running activity
// (epic #1414, #1423, wave 4 contract 25), against a real PostgreSQL database
// with migrations V1 to V59 applied: GET /activities/:session_id/corrections
// with the real owner check (helpers/activity-owner-helper.js) and the real
// read (helpers/correction-history.js).
//
// The fixture is an activity of two phases. Phase 1 is started with the
// response fixtures, and its item is corrected twice with the real corrector
// (helpers/activity-corrections-helper.js, which stores revisions 1, 2 and
// 3); phase 2 is started and its item corrected once; then phase 2 is
// restarted twice with the real restartPhaseInTransaction()
// (helpers/phase-restart-helper.js), and its new item instance is corrected.
//
// Covered: the revisions from 2 onwards, oldest first, with their phase, item
// key, revision, time, reason and whether a restart superseded the instance;
// the restarts, oldest first, with their reason and counts; no user ids
// anywhere in the answer; another teacher's activity, an unknown session and a
// student refused; a session without an activity answered with
// ACTIVITY_NOT_FOUND, and an activity without corrections with empty lists.
//
// Run with `npm run test:integration`, setting ETHICAPP_INTEGRATION_DATABASE_URL
// to a disposable database. The tests insert users, designs, sessions,
// phases, item instances, revisions and restarts, and do not remove them.

/* global console, process */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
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
let app = null;
const query = async (sql, params = []) => (await pool.query(sql, params)).rows;
const fixtures = createFixtures(query);

async function loadApplication() {
    // The application's database settings are read when its modules are
    // imported, so DATABASE_URL must be set first.
    process.env.DATABASE_URL = DATABASE_URL;
    pool = new pg.Pool({ connectionString: DATABASE_URL, max: 4 });

    const [
        { default: historyRouter },
        { createActivityCorrector },
        { restartPhaseInTransaction },
        { default: redisClient },
        config,
        rpg2,
    ] = await Promise.all([
        import("../correction-history.js"),
        import("../../../helpers/activity-corrections-helper.js"),
        import("../../../helpers/phase-restart-helper.js"),
        import("../../../db/redis.js"),
        import("../../../config/database.config.js"),
        import("../../../db/rest-pg-2.js"),
    ]);
    // Nothing here reads Redis: the corrector's cache invalidation and
    // notification are replaced, and the restart is not announced.
    redisClient.disconnect();

    const corrector = createActivityCorrector({
        connect:                       () => pool.connect(),
        invalidateStudentPhaseContent: async () => {},
        notifyItemsCorrected:          () => {},
        logger:                        { error() {} },
    });

    async function restartPhase({ sessionId, phaseId, userId, reason }) {
        const client = await pool.connect();
        try {
            await client.query("BEGIN");
            const outcome = await restartPhaseInTransaction(client,
                { sessionId, phaseId, userId, reason });
            await client.query(outcome.status === "restarted" ? "COMMIT" : "ROLLBACK");
            return outcome;
        } catch (error) {
            await client.query("ROLLBACK");
            throw error;
        } finally {
            client.release();
        }
    }

    return {
        historyRouter,
        corrector,
        restartPhase,
        async close() {
            await (await rpg2.getDBInstance(config.dbconnString)).end();
            await pool.end();
        },
    };
}

function history(sessionId, session) {
    return requestRouter(app.historyRouter, { path: `/activities/${sessionId}/corrections`, session });
}

async function correct(activity, teacher, itemInstanceId, qText, reason) {
    const outcome = await app.corrector.correctItemInstance({
        sessionId:  activity.sessionId,
        itemInstanceId,
        teacherId:  teacher.uid,
        definition: { ...SD_DEFINITION, q_text: qText },
        reason,
    });
    assert.equal(outcome.status, "corrected");
    return outcome;
}

async function currentInstanceId(phaseId) {
    const [row] = await query(
        "SELECT id FROM item_instances WHERE phase_id = $1 AND superseded_at IS NULL;", [phaseId]);
    return Number(row.id);
}

describe("GET /activities/:session_id/corrections (#1423)", { skip: SKIP_REASON }, () => {
    let fx = null;

    before(async () => {
        app = await loadApplication();

        const teacher = await fixtures.createUser("P");
        const otherTeacher = await fixtures.createUser("P");
        const student = await fixtures.createUser("A");
        const activity = await fixtures.createActivity(teacher, [student], [{}, {}]);

        const first = await fixtures.startPhase(activity);
        await correct(activity, teacher, first.itemInstanceId, "Is it fair to all?", "Name who");
        await correct(activity, teacher, first.itemInstanceId, "Is it fair to everyone?", null);

        const second = await fixtures.startPhase(activity);
        await correct(activity, teacher, second.itemInstanceId, "Was it right?", "Simpler words");

        const restartOne = await app.restartPhase({
            sessionId: activity.sessionId, phaseId:   second.id, userId:    teacher.uid,
            reason:    "Started before the case was read",
        });
        assert.equal(restartOne.status, "restarted");
        const restartTwo = await app.restartPhase({
            sessionId: activity.sessionId, phaseId: second.id, userId: teacher.uid, reason: null,
        });
        assert.equal(restartTwo.status, "restarted");

        const newInstanceId = await currentInstanceId(second.id);
        await correct(activity, teacher, newInstanceId, "Was it right after all?", "After the restart");

        const bare = await fixtures.createActivity(teacher, [student], [{}]);
        const [{ id: sessionWithoutActivity }] = await query(`
            INSERT INTO sessions (name, descr, creator, time, status, type, time_mode,
                                  ai_services_enabled)
            VALUES ('No activity', '', $1, now(), 1, 'T', 'hard', false)
            RETURNING id;
        `, [teacher.uid]);

        fx = {
            teacher,
            otherTeacher,
            student,
            activity,
            first,
            second,
            newInstanceId,
            bare,
            sessionWithoutActivity: Number(sessionWithoutActivity),
            restarts:               [restartOne.restart, restartTwo.restart],
        };
    });

    after(async () => {
        await app?.close();
    });

    it("lists the item revisions from 2 onwards, oldest first, without user ids", async () => {
        const { status, body } = await history(fx.activity.sessionId, fx.teacher);

        assert.equal(status, 200);
        const firstKey = fx.activity.snapshot.phases[0].items[0].key;
        const secondKey = fx.activity.snapshot.phases[1].items[0].key;
        assert.deepEqual(body.items.map(item => ({
            itemInstanceId: item.itemInstanceId,
            phaseId:        item.phaseId,
            phaseNumber:    item.phaseNumber,
            itemKey:        item.itemKey,
            revision:       item.revision,
            reason:         item.reason,
            superseded:     item.superseded,
        })), [
            { itemInstanceId: fx.first.itemInstanceId, phaseId:        fx.first.id, phaseNumber:    1,
                itemKey:        firstKey, revision:       2, reason:         "Name who", superseded:     false },
            { itemInstanceId: fx.first.itemInstanceId, phaseId:        fx.first.id, phaseNumber:    1,
                itemKey:        firstKey, revision:       3, reason:         null, superseded:     false },
            { itemInstanceId: fx.second.itemInstanceId, phaseId:        fx.second.id, phaseNumber:    2,
                itemKey:        secondKey, revision:       2, reason:         "Simpler words", superseded:     true },
            { itemInstanceId: fx.newInstanceId, phaseId:        fx.second.id, phaseNumber:    2,
                itemKey:        secondKey, revision:       2, reason:         "After the restart", superseded:     false },
        ]);
        for (const item of body.items) {
            assert.ok(!Number.isNaN(Date.parse(item.correctedAt)));
        }
        const times = body.items.map(item => Date.parse(item.correctedAt));
        assert.deepEqual(times, [...times].sort((left, right) => left - right));
        assert.deepEqual(Object.keys(body).sort(), ["items", "restarts"]);
        assert.doesNotMatch(JSON.stringify(body), new RegExp('"(correctedBy|restartedBy|userId)"', "u"));
    });

    it("lists the restarts oldest first, with their reasons and counts", async () => {
        const { body } = await history(fx.activity.sessionId, fx.teacher);

        assert.deepEqual(body.restarts.map(restart => ({
            id:                   restart.id,
            phaseId:              restart.phaseId,
            phaseNumber:          restart.phaseNumber,
            reason:               restart.reason,
            structuralCorrection: restart.structuralCorrection,
            supersededInstances:  restart.supersededInstances,
            closedRooms:          restart.closedRooms,
            cancelledJobs:        restart.cancelledJobs,
        })), [
            { id:                   fx.restarts[0].id, phaseId:              fx.second.id, phaseNumber:          2,
                reason:               "Started before the case was read", structuralCorrection: false,
                supersededInstances:  1, closedRooms:          0, cancelledJobs:        0 },
            { id:                   fx.restarts[1].id, phaseId:              fx.second.id, phaseNumber:          2, reason:               null,
                structuralCorrection: false, supersededInstances:  1, closedRooms:          0,
                cancelledJobs:        0 },
        ]);
        assert.equal(body.restarts[0].restartedAt, new Date(fx.restarts[0].restartedAt).toISOString());
        assert.ok(Date.parse(body.restarts[0].restartedAt) <= Date.parse(body.restarts[1].restartedAt));
    });

    it("answers an activity without corrections with empty lists", async () => {
        const { status, body } = await history(fx.bare.sessionId, fx.teacher);

        assert.equal(status, 200);
        assert.deepEqual(body, { items: [], restarts: [] });
    });

    it("refuses another teacher, an unknown session and a student", async () => {
        const other = await history(fx.activity.sessionId, fx.otherTeacher);
        const unknown = await history(2147483000, fx.teacher);
        const student = await history(fx.activity.sessionId, fx.student);

        assert.deepEqual([other.status, unknown.status, student.status], [404, 404, 403]);
        assert.deepEqual(other.body, { error: "Session not found." });
        assert.deepEqual(unknown.body, { error: "Session not found." });
    });

    it("answers a session without an activity with ACTIVITY_NOT_FOUND", async () => {
        const { status, body } = await history(fx.sessionWithoutActivity, fx.teacher);

        assert.equal(status, 404);
        assert.equal(body.code, "ACTIVITY_NOT_FOUND");
    });
});
