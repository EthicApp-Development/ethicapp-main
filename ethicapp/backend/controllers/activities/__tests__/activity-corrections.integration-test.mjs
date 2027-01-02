// Integration tests for the text corrections of a running activity (epic
// #1414, #1418), against a real PostgreSQL database with migrations V1-V59
// applied: PATCH /activities/:session_id/items/:item_instance_id,
// PATCH /activities/:session_id/phases/:phase_id/items/:item_key and
// PATCH /activities/:session_id/phases/:phase_id/instructions, on the tables
// of V56 and the item instance revisions of V59.
//
// Covered: a correction with responses, whose earlier responses keep their
// revision while new ones get the new one, with the two revision rows, the
// instance and the snapshot agreeing, the event, and the student state read
// from its cache showing the new text; a structural change, another teacher,
// a superseded instance, a finished and an archived activity, all refused
// with nothing written; a correction that changes nothing; the instructions
// of the current phase, of a later phase and of a finished phase; a
// snapshot-only correction of a phase not started, which the phase start
// then materializes at revision 1; and concurrent corrections of one
// instance, which get consecutive revisions.
//
// The Redis cache client's get, set, del, scan and unlink are replaced by an
// in-memory map that keeps the client's key prefix, so the correction's
// default cache invalidation runs as in production. Run with
// `npm run test:integration`, setting ETHICAPP_INTEGRATION_DATABASE_URL to a
// disposable database. The tests insert users, designs, sessions, phases,
// item instances, revisions and responses, and do not remove them.

import assert from "node:assert/strict";
import { after, afterEach, before, beforeEach, describe, it, mock } from "node:test";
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

const FINISHED = 3;

let pool = null;
const query = async (sql, params = []) => (await pool.query(sql, params)).rows;
const fixtures = createFixtures(query);

// The cache, by key without the client's prefix.
const cache = new Map();
let events = [];
let app = null;

function globToRegExp(pattern) {
    const escaped = pattern.replace(/[.+^${}()|[\]\\]/gu, "\\$&")
        .replace(/\*/gu, ".*")
        .replace(/\?/gu, ".");
    return new RegExp(`^${escaped}$`, "u");
}

function installCache(redisClient) {
    const prefix = redisClient.options.keyPrefix ?? "";
    redisClient.get = async key => cache.get(key) ?? null;
    redisClient.set = async (key, value) => {
        cache.set(key, value);
        return "OK";
    };
    redisClient.del = async (...keys) => keys.flat().filter(key => cache.delete(key)).length;
    // SCAN neither adds the prefix to MATCH nor takes it off the keys.
    redisClient.scan = async (_cursor, _match, pattern) => {
        const matcher = globToRegExp(pattern);
        return ["0", [...cache.keys()].map(key => `${prefix}${key}`)
            .filter(key => matcher.test(key))];
    };
    redisClient.unlink = async (...keys) => keys.filter(key => cache.delete(key)).length;
}

async function loadApplication() {
    process.env.DATABASE_URL = DATABASE_URL;
    pool = new pg.Pool({ connectionString: DATABASE_URL, max: 12 });

    const [
        { createCorrectionsRouter },
        { createActivityCorrector },
        { default: studentRouter, responseSubmissionEffects },
        { createPhaseStarter },
        { default: redisClient },
        config,
        rpg2,
    ] = await Promise.all([
        import("../corrections.js"),
        import("../../../helpers/activity-corrections-helper.js"),
        import("../activities-student.js"),
        import("../../../helpers/phase-start-helper.js"),
        import("../../../db/redis.js"),
        import("../../../config/database.config.js"),
        import("../../../db/rest-pg-2.js"),
    ]);
    redisClient.disconnect();
    installCache(redisClient);

    const corrector = createActivityCorrector({
        connect:              () => pool.connect(),
        notifyItemsCorrected: (sessionId, correction) => {
            events.push({ sessionId, ...correction });
        },
        logger: { error() {} },
    });
    const phaseStarter = createPhaseStarter({
        connect:                     () => pool.connect(),
        invalidateStudentPhaseState: async () => {},
        notifyPhaseStarted:          async () => {},
        dispatchPhaseHook:           async () => {},
        logger:                      { warn() {}, error() {} },
    });

    return {
        correctionsRouter: createCorrectionsRouter({ corrector }),
        studentRouter,
        responseSubmissionEffects,
        phaseStarter,
        async close() {
            for (const name of ["get", "set", "del", "scan", "unlink"]) {
                delete redisClient[name];
            }
            await (await rpg2.getDBInstance(config.dbconnString)).end();
            await pool.end();
        },
    };
}

function patch(path, body, session) {
    return requestRouter(app.correctionsRouter, { method: "PATCH", path, body, session });
}

function correctItem(activity, itemInstanceId, body, session) {
    return patch(`/activities/${activity.sessionId}/items/${itemInstanceId}`, body, session);
}

function submit(student, activity, phase, body) {
    return requestRouter(app.studentRouter, {
        method:  "POST",
        path:    `/activities/${activity.sessionId}/response`,
        body:    { itemInstanceId: phase.itemInstanceId, body },
        session: student,
    });
}

async function instanceOf(itemInstanceId) {
    const [row] = await query(`
        SELECT revision, definition, created_at
        FROM item_instances
        WHERE id = $1;
    `, [itemInstanceId]);
    return row;
}

async function revisionsOf(itemInstanceId) {
    return query(`
        SELECT revision, definition, corrected_by, corrected_at, reason
        FROM item_instance_revisions
        WHERE item_instance_id = $1
        ORDER BY revision;
    `, [itemInstanceId]);
}

async function snapshotOf(activity) {
    const [row] = await query("SELECT design_snapshot FROM activity WHERE session = $1;",
        [activity.sessionId]);
    return row.design_snapshot;
}

const corrected = (text, fields = {}) => ({ ...SD_DEFINITION, q_text: text, ...fields });

describe("text corrections of a running activity (#1418)", { skip: SKIP_REASON }, () => {
    let teacher;
    let otherTeacher;
    let student;

    before(async () => {
        app = await loadApplication();
        teacher = await fixtures.createUser("P");
        otherTeacher = await fixtures.createUser("P");
        student = await fixtures.createUser("A");
    });

    after(async () => {
        await app?.close();
    });

    beforeEach(() => {
        cache.clear();
        events = [];
        mock.method(app.responseSubmissionEffects, "notifyTeacher", () => {});
        mock.method(app.responseSubmissionEffects, "dispatchHook", async () => {});
    });

    afterEach(() => {
        mock.restoreAll();
    });

    it("corrects an item with responses: old ones keep their revision, new ones get the new one",
        async () => {
            const activity = await fixtures.createActivity(teacher, [student], [{}, {}]);
            const first = await fixtures.startPhase(activity);
            assert.equal((await submit(student, activity, first, { value: 3 })).status, 201);

            // The student's state, cached before the correction.
            const statePath = `/activities/${activity.sessionId}/users/${student.uid}/full_state`;
            const cachedBefore = await requestRouter(app.studentRouter,
                { path: `${statePath}?invalidate=true`, session: student });
            assert.equal(cachedBefore.body.state.phases[0].tasks[0].definition.q_text,
                "Is it fair?");

            const { created_at: createdAt } = await instanceOf(first.itemInstanceId);
            const definition = corrected("Is it just?", { l_pole: "Unjust", r_pole: "Just" });
            const response = await correctItem(activity, first.itemInstanceId,
                { definition, reason: "  Wording  " }, teacher);

            assert.equal(response.status, 200);
            assert.equal(response.body.status, "corrected");
            assert.deepEqual(response.body.change,
                { kind: "text", changedFields: ["l_pole", "q_text", "r_pole"] });
            assert.deepEqual(
                [response.body.phaseId, response.body.phaseNumber, response.body.phaseKey],
                [first.id, 1, activity.snapshot.phases[0].key]);
            assert.deepEqual(response.body.itemInstance, {
                id:       first.itemInstanceId,
                itemKey:  activity.snapshot.phases[0].items[0].key,
                revision: 2,
                definition,
            });
            assert.equal(Object.hasOwn(response.body, "before"), false);

            // The instance and the snapshot agree.
            const instance = await instanceOf(first.itemInstanceId);
            assert.equal(instance.revision, 2);
            assert.deepEqual(instance.definition, definition);
            const snapshot = await snapshotOf(activity);
            assert.deepEqual(snapshot.phases[0].items[0].definition, definition);
            assert.deepEqual(snapshot.phases[1], activity.snapshot.phases[1]);

            // Both revisions, with the first dated as the instance.
            const revisions = await revisionsOf(first.itemInstanceId);
            assert.deepEqual(revisions.map(row => [row.revision, row.corrected_by, row.reason]),
                [[1, null, null], [2, teacher.uid, "Wording"]]);
            assert.deepEqual(revisions[0].definition, SD_DEFINITION);
            assert.equal(revisions[0].corrected_at.getTime(), createdAt.getTime());
            assert.deepEqual(revisions[1].definition, definition);

            assert.deepEqual(events, [{
                sessionId:             activity.sessionId,
                phaseId:               first.id,
                phaseNumber:           1,
                items:                 [{ itemInstanceId: first.itemInstanceId, revision: 2 }],
                instructionsCorrected: false,
            }]);

            // The student's state, read without invalidate, has the new text.
            const cachedAfter = await requestRouter(app.studentRouter,
                { path: `${statePath}?invalidate=false`, session: student });
            const task = cachedAfter.body.state.phases[0].tasks[0];
            assert.equal(task.definition.q_text, "Is it just?");
            assert.equal(task.revision, 2);

            // The earlier response keeps revision 1; a new one stores 2.
            assert.equal((await submit(student, activity, first, { value: 5 })).status, 201);
            const stored = await fixtures.storedResponses(student.uid, first.itemInstanceId);
            assert.deepEqual(stored.map(row => [row.iteration, row.body.value, row.item_revision]),
                [[1, 3, 1], [2, 5, 2]]);
        });

    it("refuses a structural change with its fields, and writes nothing", async () => {
        const activity = await fixtures.createActivity(teacher, [student], [{}]);
        const first = await fixtures.startPhase(activity);

        const response = await correctItem(activity, first.itemInstanceId,
            { definition: corrected("Is it just?", { points: 5 }) }, teacher);

        assert.equal(response.status, 422);
        assert.equal(response.body.code, "STRUCTURAL_CHANGE");
        assert.deepEqual(response.body.changedFields, ["points", "q_text"]);
        assert.equal((await instanceOf(first.itemInstanceId)).revision, 1);
        assert.deepEqual(await revisionsOf(first.itemInstanceId), []);
        assert.deepEqual(await snapshotOf(activity), activity.snapshot);
        assert.deepEqual(events, []);
    });

    it("refuses an incomplete definition with the registry's errors", async () => {
        const activity = await fixtures.createActivity(teacher, [student], [{}]);
        const first = await fixtures.startPhase(activity);

        const response = await correctItem(activity, first.itemInstanceId,
            { definition: corrected("   ") }, teacher);

        assert.equal(response.status, 422);
        assert.equal(response.body.code, "INVALID_CORRECTION");
        assert.ok(response.body.errors.length > 0);
        assert.deepEqual(await revisionsOf(first.itemInstanceId), []);
    });

    it("answers another teacher 404, and writes nothing", async () => {
        const activity = await fixtures.createActivity(teacher, [student], [{}]);
        const first = await fixtures.startPhase(activity);

        for (const path of [
            `/activities/${activity.sessionId}/items/${first.itemInstanceId}`,
            `/activities/${activity.sessionId}/phases/${first.id}/instructions`,
        ]) {
            const response = await patch(path,
                { definition: corrected("Taken over"), instructions: "Taken over" }, otherTeacher);
            assert.equal(response.status, 404, path);
            assert.deepEqual(response.body, { error: "Session not found." });
        }
        assert.equal((await instanceOf(first.itemInstanceId)).revision, 1);
        assert.deepEqual(await snapshotOf(activity), activity.snapshot);
    });

    it("refuses a superseded instance with 409", async () => {
        const activity = await fixtures.createActivity(teacher, [student], [{}]);
        const first = await fixtures.startPhase(activity);
        await query("UPDATE item_instances SET superseded_at = now() WHERE id = $1;",
            [first.itemInstanceId]);

        const response = await correctItem(activity, first.itemInstanceId,
            { definition: corrected("Too late") }, teacher);

        assert.equal(response.status, 409);
        assert.equal(response.body.code, "ITEM_SUPERSEDED");
        assert.deepEqual(await revisionsOf(first.itemInstanceId), []);
        assert.deepEqual(await snapshotOf(activity), activity.snapshot);
    });

    it("refuses an instance that a restart holding the session superseded meanwhile", async () => {
        const activity = await fixtures.createActivity(teacher, [student], [{}]);
        const first = await fixtures.startPhase(activity);

        // A restart (#1417) locks the session first and supersedes the
        // instance; the correction waits for the session, then reads the
        // instance as the restart left it.
        const restart = await pool.connect();
        let settled = false;
        try {
            await restart.query("BEGIN");
            await restart.query("SELECT id FROM sessions WHERE id = $1 FOR UPDATE;",
                [activity.sessionId]);
            await restart.query("UPDATE item_instances SET superseded_at = now() WHERE id = $1;",
                [first.itemInstanceId]);

            const pending = correctItem(activity, first.itemInstanceId,
                { definition: corrected("Meanwhile") }, teacher)
                .finally(() => {
                    settled = true;
                });
            await new Promise(resolve => setTimeout(resolve, 300));
            assert.equal(settled, false, "the correction waits for the session");
            await restart.query("COMMIT");

            const response = await pending;
            assert.equal(response.status, 409);
            assert.equal(response.body.code, "ITEM_SUPERSEDED");
        } finally {
            restart.release();
        }
        assert.equal((await instanceOf(first.itemInstanceId)).revision, 1);
        assert.deepEqual(await revisionsOf(first.itemInstanceId), []);
        assert.deepEqual(await snapshotOf(activity), activity.snapshot);
        assert.deepEqual(events, []);
    });

    it("refuses empty or null instructions, and keeps a content type the request leaves out",
        async () => {
            const activity = await fixtures.createActivity(teacher, [student], [{}, {}]);
            const first = await fixtures.startPhase(activity);
            const path = `/activities/${activity.sessionId}/phases/${first.id}/instructions`;

            const empty = await patch(path, { instructions: "   " }, teacher);
            const missing = await patch(path, { instructions: null }, teacher);
            assert.deepEqual([empty.status, empty.body.code], [422, "INVALID_CORRECTION"]);
            assert.deepEqual(empty.body.errors.map(({ code, path: at }) => [code, at]),
                [["empty-text", "/phases/0/instructions"]]);
            assert.deepEqual([missing.status, missing.body.code], [400, "INVALID_REQUEST"]);
            assert.deepEqual(await snapshotOf(activity), activity.snapshot);

            const markdown = await patch(path,
                { instructions: "*Read*", instructionsContentType: "text/markdown" }, teacher);
            const kept = await patch(path, { instructions: "*Read* the case" }, teacher);
            assert.equal(markdown.status, 200);
            assert.deepEqual([kept.status, kept.body.instructionsContentType,
                kept.body.change.changedFields], [200, "text/markdown", ["instructions"]]);
            const phase = (await snapshotOf(activity)).phases[0];
            assert.deepEqual([phase.instructions, phase.instructionsContentType],
                ["*Read* the case", "text/markdown"]);
        });

    it("refuses a finished and an archived activity with 409", async () => {
        const activity = await fixtures.createActivity(teacher, [student], [{}]);
        const first = await fixtures.startPhase(activity);
        await query("UPDATE sessions SET status = $2 WHERE id = $1;",
            [activity.sessionId, FINISHED]);

        const finished = await correctItem(activity, first.itemInstanceId,
            { definition: corrected("Too late") }, teacher);
        // The archive route archives only finished activities; the database
        // does not, and an archived activity is refused either way.
        await query("UPDATE sessions SET status = 2, archived = true WHERE id = $1;",
            [activity.sessionId]);
        const archived = await patch(
            `/activities/${activity.sessionId}/phases/${first.id}/instructions`,
            { instructions: "Too late" }, teacher);

        assert.deepEqual([finished.status, finished.body.code], [409, "ACTIVITY_FINISHED"]);
        assert.deepEqual([archived.status, archived.body.code], [409, "ACTIVITY_ARCHIVED"]);
        assert.deepEqual(await snapshotOf(activity), activity.snapshot);
        assert.deepEqual(await revisionsOf(first.itemInstanceId), []);
    });

    it("answers a correction that changes nothing with 200, and writes nothing", async () => {
        const activity = await fixtures.createActivity(teacher, [student], [{}]);
        const first = await fixtures.startPhase(activity);

        const response = await correctItem(activity, first.itemInstanceId,
            { definition: { ...SD_DEFINITION, q_text_content_type: "text/plain" } }, teacher);

        assert.equal(response.status, 200);
        assert.equal(response.body.status, "unchanged");
        assert.deepEqual(response.body.change, { kind: "none", changedFields: [] });
        assert.equal(response.body.itemInstance.revision, 1);
        assert.deepEqual(await revisionsOf(first.itemInstanceId), []);
        assert.deepEqual(events, []);
    });

    it("corrects the instructions of the current phase and of a later one, not a finished one",
        async () => {
            const activity = await fixtures.createActivity(teacher, [student], [{}, {}, {}]);
            const first = await fixtures.startPhase(activity);
            const second = await fixtures.startPhase(activity);
            const thirdKey = activity.snapshot.phases[2].key;

            const current = await patch(
                `/activities/${activity.sessionId}/phases/${second.id}/instructions`,
                { instructions: "**Discuss**", instructionsContentType: "text/markdown" }, teacher);
            const later = await patch(
                `/activities/${activity.sessionId}/phases/${thirdKey}/instructions`,
                { instructions: "Wrap up." }, teacher);
            const finished = await patch(
                `/activities/${activity.sessionId}/phases/${first.id}/instructions`,
                { instructions: "Rewritten" }, teacher);
            const badType = await patch(
                `/activities/${activity.sessionId}/phases/${second.id}/instructions`,
                { instructions: "x", instructionsContentType: "text/html" }, teacher);

            assert.equal(current.status, 200);
            assert.deepEqual(
                [current.body.phaseId, current.body.phaseNumber, current.body.instructions,
                    current.body.instructionsContentType, current.body.change.changedFields],
                [second.id, 2, "**Discuss**", "text/markdown",
                    ["instructions", "instructionsContentType"]]);
            assert.equal(later.status, 200);
            assert.deepEqual(
                [later.body.phaseId, later.body.phaseNumber, later.body.phaseKey,
                    later.body.instructionsContentType],
                [null, 3, thirdKey, "text/plain"]);
            assert.deepEqual([finished.status, finished.body.code], [409, "PHASE_FINISHED"]);
            assert.deepEqual([badType.status, badType.body.code], [422, "INVALID_CONTENT_TYPE"]);

            const snapshot = await snapshotOf(activity);
            assert.equal(snapshot.phases[0].instructions, "Phase 1");
            assert.equal(snapshot.phases[1].instructions, "**Discuss**");
            assert.equal(snapshot.phases[1].instructionsContentType, "text/markdown");
            assert.equal(snapshot.phases[2].instructions, "Wrap up.");
            assert.deepEqual(snapshot.phases[1].items, activity.snapshot.phases[1].items);
            assert.deepEqual(events, [
                {
                    sessionId:             activity.sessionId,
                    phaseId:               second.id,
                    phaseNumber:           2,
                    items:                 [],
                    instructionsCorrected: true,
                },
                {
                    sessionId:             activity.sessionId,
                    phaseId:               null,
                    phaseNumber:           3,
                    items:                 [],
                    instructionsCorrected: true,
                },
            ]);
        });

    it("turns the instructions of the current phase off and on, as participants see them (#1491)",
        async () => {
            const activity = await fixtures.createActivity(teacher, [student], [{}, {}]);
            const first = await fixtures.startPhase(activity);
            const path = `/activities/${activity.sessionId}/phases/${first.id}/instructions`;
            const statePath = `/activities/${activity.sessionId}/users/${student.uid}/full_state`;
            const studentInstructions = async () => (await requestRouter(app.studentRouter,
                { path: statePath, session: student })).body.state.phases[0].instructions;
            assert.equal(await studentInstructions(), "Phase 1");

            const off = await patch(path, { instructions: "Phase 1", hasInstructions: false }, teacher);
            assert.equal(off.status, 200);
            assert.deepEqual([off.body.hasInstructions, off.body.change.changedFields],
                [false, ["hasInstructions"]]);
            assert.deepEqual(
                [(await snapshotOf(activity)).phases[0].hasInstructions,
                    (await snapshotOf(activity)).phases[0].instructions],
                [false, "Phase 1"]);
            assert.equal(await studentInstructions(), "");

            const blank = await patch(path, { instructions: " ", hasInstructions: true }, teacher);
            assert.deepEqual([blank.status, blank.body.code], [422, "INVALID_CORRECTION"]);
            assert.deepEqual(blank.body.errors.map(({ code }) => code), ["empty-text"]);

            const on = await patch(path, { instructions: "Read again.", hasInstructions: true }, teacher);
            assert.equal(on.status, 200);
            assert.equal(on.body.hasInstructions, true);
            assert.equal(Object.hasOwn((await snapshotOf(activity)).phases[0], "hasInstructions"), false);
            assert.equal(await studentInstructions(), "Read again.");
            assert.equal(events.length, 2);
            assert.ok(events.every(event => event.instructionsCorrected === true));
        });

    it("corrects an item of a phase not started in the snapshot only, which the start uses",
        async () => {
            const activity = await fixtures.createActivity(teacher, [student], [{}, {}]);
            const first = await fixtures.startPhase(activity);
            const secondPhase = activity.snapshot.phases[1];
            const itemKey = secondPhase.items[0].key;
            const definition = corrected("Is it right?");

            const startedRefusal = await patch(
                `/activities/${activity.sessionId}/phases/${first.id}/items/`
                    + `${activity.snapshot.phases[0].items[0].key}`,
                { definition }, teacher);
            const structural = await patch(
                `/activities/${activity.sessionId}/phases/${secondPhase.key}/items/${itemKey}`,
                { definition: { ...definition, just_required: true } }, teacher);
            const response = await patch(
                `/activities/${activity.sessionId}/phases/${secondPhase.key}/items/${itemKey}`,
                { definition, reason: "Typo" }, teacher);

            assert.deepEqual([startedRefusal.status, startedRefusal.body.code,
                startedRefusal.body.phaseId], [409, "PHASE_STARTED", first.id]);
            assert.deepEqual([structural.status, structural.body.code,
                structural.body.changedFields], [422, "STRUCTURAL_CHANGE",
                ["just_required", "q_text"]]);
            assert.equal(response.status, 200);
            assert.deepEqual(
                [response.body.status, response.body.phaseId, response.body.phaseNumber,
                    response.body.item.key, response.body.item.definition],
                ["corrected", null, 2, itemKey, definition]);
            const snapshot = await snapshotOf(activity);
            assert.deepEqual(snapshot.phases[1].items[0].definition, definition);
            assert.deepEqual(snapshot.phases[0], activity.snapshot.phases[0]);
            assert.deepEqual(await query(`
                SELECT r.revision
                FROM item_instance_revisions AS r
                INNER JOIN item_instances AS ii
                    ON ii.id = r.item_instance_id
                WHERE ii.session_id = $1;
            `, [activity.sessionId]), []);
            assert.deepEqual(events, [{
                sessionId:             activity.sessionId,
                phaseId:               null,
                phaseNumber:           2,
                items:                 [],
                instructionsCorrected: false,
            }]);

            // The phase start materializes the corrected item at revision 1.
            const started = await app.phaseStarter.startNextPhase({
                sessionId:           activity.sessionId,
                teacherId:           teacher.uid,
                expectedPhaseNumber: 1,
            });
            assert.equal(started.status, "started");
            const [instance] = await query(`
                SELECT revision, definition
                FROM item_instances
                WHERE phase_id = $1;
            `, [started.phase.id]);
            assert.equal(instance.revision, 1);
            assert.deepEqual(instance.definition, definition);

            // Now started, the phase's item is corrected through its instance.
            const late = await patch(
                `/activities/${activity.sessionId}/phases/${secondPhase.key}/items/${itemKey}`,
                { definition: corrected("Again") }, teacher);
            assert.deepEqual([late.status, late.body.phaseId], [409, started.phase.id]);
        });

    it("gives concurrent corrections of one instance consecutive revisions", async () => {
        const activity = await fixtures.createActivity(teacher, [student], [{}]);
        const first = await fixtures.startPhase(activity);
        const texts = ["One", "Two", "Three", "Four", "Five"];

        const responses = await Promise.all(texts.map(text =>
            correctItem(activity, first.itemInstanceId, { definition: corrected(text) }, teacher)));

        assert.deepEqual(responses.map(({ status }) => status), [200, 200, 200, 200, 200]);
        assert.deepEqual(responses.map(({ body }) => body.itemInstance.revision)
            .sort((a, b) => a - b), [2, 3, 4, 5, 6]);
        const revisions = await revisionsOf(first.itemInstanceId);
        assert.deepEqual(revisions.map(row => row.revision), [1, 2, 3, 4, 5, 6]);
        // Each revision row holds the text of the request that got it.
        for (const { body } of responses) {
            const row = revisions.find(candidate => candidate.revision === body.itemInstance.revision);
            assert.deepEqual(row.definition, body.itemInstance.definition);
        }
        const instance = await instanceOf(first.itemInstanceId);
        assert.equal(instance.revision, 6);
        assert.deepEqual(instance.definition, revisions[5].definition);
        assert.deepEqual((await snapshotOf(activity)).phases[0].items[0].definition,
            instance.definition);
    });
});
