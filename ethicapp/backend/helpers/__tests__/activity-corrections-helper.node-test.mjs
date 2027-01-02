// The text corrections of a running activity (epic #1414, #1418) with a fake
// pg client: the statements of each correction in their order, the lock order
// (teacher, session, activity, then the instance), every refusal rolled back
// with nothing announced, the work after the commit and its failures, and the
// pure helpers: phase references and where a snapshot phase stands. The
// statements themselves, and the default cache invalidation, are covered by
// controllers/activities/__tests__/activity-corrections.integration-test.mjs.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
    CORRECT_ITEM_INSTANCE_SQL,
    createActivityCorrector,
    INSERT_FIRST_REVISION_SQL,
    INSERT_REVISION_SQL,
    LOCK_CORRECTION_SESSION_SQL,
    LOCK_CORRECTION_TEACHER_SQL,
    LOCK_ITEM_INSTANCE_SQL,
    locateSnapshotPhase,
    phaseReferenceOf,
    SESSION_PHASES_SQL,
} from "../activity-corrections-helper.js";
import {
    LOCK_ACTIVITY_SNAPSHOT_SQL,
    WRITE_ACTIVITY_SNAPSHOT_SQL,
} from "../activity-snapshot-writer.js";
import {
    designKey,
    designPhase,
    designV2,
    semanticDifferentialItem,
} from "./phase-start-design-fixtures.mjs";

const TEACHER_ID = 5;
const SESSION_ID = 10;
const INSTANCE_ID = 300;
const PHASE_KEYS = [designKey(1), designKey(2), designKey(3)];
const ITEM_KEYS = [designKey(11), designKey(21), designKey(31)];

function snapshot() {
    return designV2(PHASE_KEYS.map((key, index) => designPhase(key, {
        instructions: `Phase ${index + 1}`,
        items:        [semanticDifferentialItem(ITEM_KEYS[index], `Question ${index + 1}`)],
    })));
}

const STAGES = [{ id: 101, number: 1 }, { id: 102, number: 2 }];

/**
 * A fake client over this state. `queries` records [sql, params].
 */
function fakeDatabase({
    teacher = true,
    session = { id: SESSION_ID, creator: TEACHER_ID, status: 2, archived: false, current_stage: 102 },
    design = snapshot(),
    stages = STAGES,
    instance = {},
} = {}) {
    const queries = [];
    const row = {
        id:                INSTANCE_ID,
        phase_id:          102,
        item_key:          ITEM_KEYS[1],
        item_type:         "semantic-differential",
        definition_schema: "semantic-differential/v1",
        definition:        semanticDifferentialItem(ITEM_KEYS[1], "Question 2").definition,
        revision:          1,
        superseded_at:     null,
        phase_number:      2,
        ...instance,
    };
    const answers = new Map([
        [LOCK_CORRECTION_TEACHER_SQL, () => (teacher ? [{ id: TEACHER_ID }] : [])],
        [LOCK_CORRECTION_SESSION_SQL, () => (session ? [session] : [])],
        [LOCK_ACTIVITY_SNAPSHOT_SQL, () => (design ? [{ id: 77, design_snapshot: design }] : [])],
        [SESSION_PHASES_SQL, () => stages],
        [LOCK_ITEM_INSTANCE_SQL, () => (instance === null ? [] : [row])],
        [INSERT_FIRST_REVISION_SQL, () => []],
        [CORRECT_ITEM_INSTANCE_SQL, () => [{ revision: row.revision + 1 }]],
        [INSERT_REVISION_SQL, () => []],
        [WRITE_ACTIVITY_SNAPSHOT_SQL, () => [{ id: 77 }]],
    ]);
    let released = 0;
    const client = {
        async query(sql, params) {
            queries.push([sql, params]);
            if (["BEGIN", "COMMIT", "ROLLBACK"].includes(sql)) {
                return { rows: [] };
            }
            const answer = answers.get(sql);
            if (!answer) {
                throw new Error(`Unexpected SQL: ${sql}`);
            }
            return { rows: answer() };
        },
        release() {
            released += 1;
        },
    };
    return {
        queries,
        statements: () => queries.map(([sql]) => sql),
        released:   () => released,
        connect:    async () => client,
    };
}

function corrector(db, overrides = {}) {
    const effects = { invalidated: [], notified: [], committed: [], logged: [] };
    const instance = createActivityCorrector({
        connect:                       db.connect,
        invalidateStudentPhaseContent: async (sessionId, scope) => {
            effects.invalidated.push([sessionId, scope]);
        },
        notifyItemsCorrected: (sessionId, correction) => {
            effects.notified.push([sessionId, correction]);
        },
        afterCommit: async (correction) => {
            effects.committed.push(correction);
        },
        logger: { error: (...args) => effects.logged.push(args) },
        ...overrides,
    });
    return { corrector: instance, effects };
}

const corrected = text => ({
    ...semanticDifferentialItem(ITEM_KEYS[1], text).definition,
});

describe("correctItemInstance", () => {
    it("locks, stores both revisions, writes the snapshot, commits, then announces", async () => {
        const db = fakeDatabase();
        const { corrector: c, effects } = corrector(db);
        const definition = corrected("Question two");

        const result = await c.correctItemInstance({
            sessionId:      SESSION_ID, itemInstanceId: INSTANCE_ID, teacherId:      TEACHER_ID,
            definition, reason:         "Typo",
        });

        assert.equal(result.status, "corrected");
        assert.deepEqual(result.itemInstance,
            { id: INSTANCE_ID, itemKey: ITEM_KEYS[1], revision: 2, definition });
        assert.deepEqual(result.change, { kind: "text", changedFields: ["q_text"] });
        assert.equal(result.before.q_text, "Question 2");
        assert.deepEqual(db.statements(), [
            "BEGIN",
            LOCK_CORRECTION_TEACHER_SQL,
            LOCK_CORRECTION_SESSION_SQL,
            LOCK_ACTIVITY_SNAPSHOT_SQL,
            SESSION_PHASES_SQL,
            LOCK_ITEM_INSTANCE_SQL,
            INSERT_FIRST_REVISION_SQL,
            CORRECT_ITEM_INSTANCE_SQL,
            INSERT_REVISION_SQL,
            WRITE_ACTIVITY_SNAPSHOT_SQL,
            "COMMIT",
        ]);
        const params = sql => db.queries.find(([candidate]) => candidate === sql)[1];
        assert.deepEqual(params(INSERT_REVISION_SQL),
            [INSTANCE_ID, 2, JSON.stringify(definition), TEACHER_ID, "Typo"]);
        const [, written] = params(WRITE_ACTIVITY_SNAPSHOT_SQL);
        const design = JSON.parse(written);
        assert.deepEqual(design.phases[1].items[0].definition, definition);
        assert.deepEqual(design.phases[0], snapshot().phases[0]);
        assert.equal(db.released(), 1);

        assert.deepEqual(effects.invalidated, [[SESSION_ID, { phaseIds: [101, 102] }]]);
        assert.deepEqual(effects.notified, [[SESSION_ID, {
            phaseId:               102,
            phaseNumber:           2,
            items:                 [{ itemInstanceId: INSTANCE_ID, revision: 2 }],
            instructionsCorrected: false,
        }]]);
        assert.equal(effects.committed.length, 1);
        assert.deepEqual(
            [effects.committed[0].kind, effects.committed[0].phaseKey,
                effects.committed[0].itemKey, effects.committed[0].before.q_text,
                effects.committed[0].after.q_text],
            ["item-instance", PHASE_KEYS[1], ITEM_KEYS[1], "Question 2", "Question two"]);
    });

    const refusals = [
        ["an anonymized teacher", { teacher: false }, { status: "not_found" }],
        ["another teacher's session", {
            session: { id: SESSION_ID, creator: 6, status: 2, archived: false, current_stage: 102 },
        }, { status: "not_found" }],
        ["a finished activity", {
            session: { id:            SESSION_ID, creator:       TEACHER_ID, status:        3, archived:      false,
                current_stage: 102 },
        }, { status: "finished" }],
        ["an archived activity", {
            session: { id:            SESSION_ID, creator:       TEACHER_ID, status:        2, archived:      true,
                current_stage: 102 },
        }, { status: "archived" }],
        ["a session without an activity", { design: null }, { status: "not_launched" }],
        ["an instance of another session", { instance: null }, { status: "item_not_found" }],
        ["a superseded instance", { instance: { superseded_at: new Date() } },
            { status: "superseded" }],
    ];
    for (const [name, state, expected] of refusals) {
        it(`refuses ${name}, rolled back and not announced`, async () => {
            const db = fakeDatabase(state);
            const { corrector: c, effects } = corrector(db);

            const result = await c.correctItemInstance({
                sessionId:      SESSION_ID, itemInstanceId: INSTANCE_ID, teacherId:      TEACHER_ID,
                definition:     corrected("Question two"),
            });

            assert.deepEqual(result, expected);
            assert.equal(db.statements().at(-1), "ROLLBACK");
            assert.equal(db.statements().includes(CORRECT_ITEM_INSTANCE_SQL), false);
            assert.deepEqual([effects.invalidated, effects.notified, effects.committed],
                [[], [], []]);
        });
    }

    it("never locks the instance before the session", async () => {
        const db = fakeDatabase();
        const { corrector: c } = corrector(db);
        await c.correctItemInstance({
            sessionId:      SESSION_ID, itemInstanceId: INSTANCE_ID, teacherId:      TEACHER_ID,
            definition:     corrected("Question two"),
        });
        const order = db.statements();
        assert.ok(order.indexOf(LOCK_CORRECTION_SESSION_SQL) < order.indexOf(LOCK_ITEM_INSTANCE_SQL));
    });

    it("refuses a structural change with its fields, and an invalid one with its errors",
        async () => {
            const structural = await corrector(fakeDatabase()).corrector.correctItemInstance({
                sessionId:      SESSION_ID, itemInstanceId: INSTANCE_ID, teacherId:      TEACHER_ID,
                definition:     { ...corrected("Question two"), points: 5 },
            });
            const invalid = await corrector(fakeDatabase()).corrector.correctItemInstance({
                sessionId:      SESSION_ID, itemInstanceId: INSTANCE_ID, teacherId:      TEACHER_ID,
                definition:     { ...corrected("Question two"), extra: true },
            });

            assert.deepEqual(structural, { status: "structural", changedFields: ["points", "q_text"] });
            assert.equal(invalid.status, "invalid");
            assert.ok(invalid.errors.length > 0);
        });

    it("answers a change of nothing as unchanged, rolled back and not announced", async () => {
        const db = fakeDatabase();
        const { corrector: c, effects } = corrector(db);

        const result = await c.correctItemInstance({
            sessionId:      SESSION_ID, itemInstanceId: INSTANCE_ID, teacherId:      TEACHER_ID,
            definition:     corrected("Question 2"),
        });

        assert.equal(result.status, "unchanged");
        assert.equal(result.itemInstance.revision, 1);
        assert.equal(result.before, null);
        assert.equal(db.statements().at(-1), "ROLLBACK");
        assert.deepEqual(effects.notified, []);
    });

    it("logs the failures after the commit and still answers corrected", async () => {
        const db = fakeDatabase();
        const failing = async () => {
            throw new Error("down");
        };
        const { corrector: c, effects } = corrector(db, {
            invalidateStudentPhaseContent: failing,
            notifyItemsCorrected:          failing,
            afterCommit:                   failing,
        });

        const result = await c.correctItemInstance({
            sessionId:      SESSION_ID, itemInstanceId: INSTANCE_ID, teacherId:      TEACHER_ID,
            definition:     corrected("Question two"),
        });

        assert.equal(result.status, "corrected");
        assert.equal(effects.logged.length, 3);
    });

    it("rolls back and rethrows a database error", async () => {
        const db = fakeDatabase();
        const connect = async () => {
            const client = await db.connect();
            return {
                ...client,
                async query(sql, params) {
                    if (sql === INSERT_REVISION_SQL) {
                        throw new Error("duplicate key");
                    }
                    return client.query(sql, params);
                },
            };
        };
        const { corrector: c, effects } = corrector(db, { connect });

        await assert.rejects(c.correctItemInstance({
            sessionId:      SESSION_ID, itemInstanceId: INSTANCE_ID, teacherId:      TEACHER_ID,
            definition:     corrected("Question two"),
        }), /duplicate key/u);
        assert.equal(db.statements().at(-1), "ROLLBACK");
        assert.equal(db.released(), 1);
        assert.deepEqual(effects.notified, []);
    });
});

describe("correctSnapshotItem", () => {
    it("writes only the snapshot of a phase not started, and announces no item", async () => {
        const db = fakeDatabase();
        const { corrector: c, effects } = corrector(db);
        const definition = { ...corrected("Question three") };

        const result = await c.correctSnapshotItem({
            sessionId: SESSION_ID, phase:     { phaseKey: PHASE_KEYS[2] }, itemKey:   ITEM_KEYS[2],
            teacherId: TEACHER_ID, definition,
        });

        assert.equal(result.status, "corrected");
        assert.deepEqual([result.phaseId, result.phaseNumber, result.item.key],
            [null, 3, ITEM_KEYS[2]]);
        assert.equal(db.statements().includes(INSERT_REVISION_SQL), false);
        assert.equal(db.statements().includes(LOCK_ITEM_INSTANCE_SQL), false);
        assert.deepEqual(db.statements().slice(-2), [WRITE_ACTIVITY_SNAPSHOT_SQL, "COMMIT"]);
        assert.deepEqual(effects.notified, [[SESSION_ID, {
            phaseId: null, phaseNumber: 3, items: [], instructionsCorrected: false,
        }]]);
    });

    it("refuses a started phase, an unknown phase and an unknown item", async () => {
        const request = phase => ({
            sessionId:  SESSION_ID, phase, itemKey:    ITEM_KEYS[2], teacherId:  TEACHER_ID,
            definition: corrected("Question three"),
        });
        const started = await corrector(fakeDatabase()).corrector
            .correctSnapshotItem({ ...request({ phaseId: 102 }), itemKey: ITEM_KEYS[1] });
        const unknown = await corrector(fakeDatabase()).corrector
            .correctSnapshotItem(request({ phaseKey: designKey(9) }));
        const noItem = await corrector(fakeDatabase()).corrector
            .correctSnapshotItem({ ...request({ phaseKey: PHASE_KEYS[2] }), itemKey: designKey(99) });

        assert.deepEqual(started, { status: "phase_started", phaseId: 102 });
        assert.deepEqual(unknown, { status: "phase_not_found" });
        assert.deepEqual(noItem, { status: "item_not_found" });
    });
});

describe("correctPhaseInstructions", () => {
    it("writes the instructions of the current phase and keeps its other fields", async () => {
        const db = fakeDatabase();
        const { corrector: c, effects } = corrector(db);

        const result = await c.correctPhaseInstructions({
            sessionId:    SESSION_ID, phase:        { phaseId: 102 }, teacherId:    TEACHER_ID,
            instructions: "Discuss in pairs.",
        });

        assert.equal(result.status, "corrected");
        assert.deepEqual(
            [result.phaseId, result.instructions, result.instructionsContentType,
                result.change.changedFields],
            [102, "Discuss in pairs.", "text/plain", ["instructions"]]);
        const [, written] = db.queries
            .find(([sql]) => sql === WRITE_ACTIVITY_SNAPSHOT_SQL)[1];
        const phase = JSON.parse(written).phases[1];
        assert.deepEqual(phase, { ...snapshot().phases[1], instructions: "Discuss in pairs." });
        assert.equal(Object.hasOwn(phase, "instructionsContentType"), false);
        assert.deepEqual(effects.notified, [[SESSION_ID, {
            phaseId: 102, phaseNumber: 2, items: [], instructionsCorrected: true,
        }]]);
    });

    it("refuses a finished phase, empty instructions and bad input, writing nothing", async () => {
        const request = fields => ({
            sessionId: SESSION_ID, teacherId: TEACHER_ID, phase: { phaseId: 102 }, ...fields,
        });
        const finished = await corrector(fakeDatabase()).corrector
            .correctPhaseInstructions(request({ phase: { phaseId: 101 }, instructions: "x" }));
        const emptyDb = fakeDatabase();
        const empty = await corrector(emptyDb).corrector
            .correctPhaseInstructions(request({ instructions: "" }));
        const nullDb = fakeDatabase();
        const notText = await corrector(nullDb).corrector
            .correctPhaseInstructions(request({ instructions: null }));
        const badType = await corrector(fakeDatabase()).corrector
            .correctPhaseInstructions(request({ instructions: "x", instructionsContentType: "html" }));

        assert.deepEqual(finished, { status: "phase_finished" });
        assert.equal(empty.status, "invalid");
        assert.deepEqual(empty.errors.map(({ code }) => code), ["empty-text"]);
        assert.equal(emptyDb.statements().includes(WRITE_ACTIVITY_SNAPSHOT_SQL), false);
        assert.deepEqual(notText,
            { status: "invalid", errors: [{ code: "invalid-instructions", path: "instructions" }] });
        assert.deepEqual(nullDb.statements(), [], "refused before any query");
        assert.equal(badType.errors[0].path, "instructionsContentType");
    });

    it("turns the instructions off, keeping their text, and tells participants (#1491)", async () => {
        const db = fakeDatabase();
        const { corrector: c, effects } = corrector(db);

        const result = await c.correctPhaseInstructions({
            sessionId:       SESSION_ID,
            phase:           { phaseId: 102 },
            teacherId:       TEACHER_ID,
            instructions:    "Phase 2",
            hasInstructions: false,
        });

        assert.equal(result.status, "corrected");
        assert.deepEqual([result.hasInstructions, result.change.changedFields],
            [false, ["hasInstructions"]]);
        const [, written] = db.queries.find(([sql]) => sql === WRITE_ACTIVITY_SNAPSHOT_SQL)[1];
        assert.deepEqual(JSON.parse(written).phases[1],
            { ...snapshot().phases[1], hasInstructions: false });
        assert.deepEqual(effects.notified, [[SESSION_ID, {
            phaseId: 102, phaseNumber: 2, items: [], instructionsCorrected: true,
        }]]);
        assert.deepEqual([effects.committed[0].before, effects.committed[0].after], [
            { instructions: "Phase 2", instructionsContentType: "text/plain", hasInstructions: true },
            { instructions: "Phase 2", instructionsContentType: "text/plain", hasInstructions: false },
        ]);
    });

    it("turns the instructions of a phase without them on, with text (#1491)", async () => {
        const design = snapshot();
        design.phases[1] = { ...design.phases[1], instructions: "", hasInstructions: false };
        const db = fakeDatabase({ design });
        const { corrector: c, effects } = corrector(db);

        const result = await c.correctPhaseInstructions({
            sessionId:       SESSION_ID,
            phase:           { phaseId: 102 },
            teacherId:       TEACHER_ID,
            instructions:    "Discuss in pairs.",
            hasInstructions: true,
        });

        assert.equal(result.status, "corrected");
        assert.deepEqual(result.change.changedFields, ["hasInstructions", "instructions"]);
        const [, written] = db.queries.find(([sql]) => sql === WRITE_ACTIVITY_SNAPSHOT_SQL)[1];
        const phase = JSON.parse(written).phases[1];
        assert.equal(Object.hasOwn(phase, "hasInstructions"), false, "true is written as no field");
        assert.equal(phase.instructions, "Discuss in pairs.");
        assert.equal(effects.notified.length, 1);
    });

    it("refuses turning instructions on with a blank text, writing nothing (#1491)", async () => {
        const design = snapshot();
        design.phases[1] = { ...design.phases[1], instructions: "", hasInstructions: false };
        const db = fakeDatabase({ design });
        const { corrector: c, effects } = corrector(db);

        const result = await c.correctPhaseInstructions({
            sessionId:       SESSION_ID,
            phase:           { phaseId: 102 },
            teacherId:       TEACHER_ID,
            instructions:    "  ",
            hasInstructions: true,
        });

        assert.equal(result.status, "invalid");
        assert.deepEqual(result.errors.map(({ code, path }) => [code, path]),
            [["empty-text", "/phases/1/instructions"]]);
        assert.equal(db.statements().includes(WRITE_ACTIVITY_SNAPSHOT_SQL), false);
        assert.deepEqual(effects.notified, []);
    });

    it("keeps a phase without instructions off while its hidden text changes (#1491)", async () => {
        const design = snapshot();
        design.phases[1] = { ...design.phases[1], instructions: "", hasInstructions: false };
        const db = fakeDatabase({ design });

        const result = await corrector(db).corrector.correctPhaseInstructions({
            sessionId:    SESSION_ID,
            phase:        { phaseId: 102 },
            teacherId:    TEACHER_ID,
            instructions: "Draft",
        });

        assert.deepEqual([result.status, result.hasInstructions], ["corrected", false]);
    });

    it("refuses a hasInstructions that is not a boolean before any query (#1491)", async () => {
        const db = fakeDatabase();
        const result = await corrector(db).corrector.correctPhaseInstructions({
            sessionId:       SESSION_ID,
            phase:           { phaseId: 102 },
            teacherId:       TEACHER_ID,
            instructions:    "x",
            hasInstructions: "no",
        });
        assert.deepEqual(result,
            { status: "invalid", errors: [{ code: "invalid-instructions", path: "hasInstructions" }] });
        assert.deepEqual(db.statements(), []);
    });

    it("answers instructions written out with their default as unchanged", async () => {
        const result = await corrector(fakeDatabase()).corrector.correctPhaseInstructions({
            sessionId:               SESSION_ID, teacherId:               TEACHER_ID, phase:                   { phaseKey: PHASE_KEYS[1] },
            instructions:            "Phase 2", instructionsContentType: "text/plain",
        });
        assert.equal(result.status, "unchanged");
        const withChoice = await corrector(fakeDatabase()).corrector.correctPhaseInstructions({
            sessionId:       SESSION_ID,
            teacherId:       TEACHER_ID,
            phase:           { phaseKey: PHASE_KEYS[1] },
            instructions:    "Phase 2",
            hasInstructions: true,
        });
        assert.deepEqual([withChoice.status, withChoice.hasInstructions], ["unchanged", true]);
    });
});

describe("pure helpers", () => {
    it("phaseReferenceOf: a stage id or a phase key", () => {
        assert.deepEqual(phaseReferenceOf("12"), { phaseId: 12 });
        assert.deepEqual(phaseReferenceOf(PHASE_KEYS[0]), { phaseKey: PHASE_KEYS[0] });
        for (const value of ["0", "-1", "1.5", "abc", "ABCDEF00-0000-4000-8000-000000000001", true, null]) {
            assert.equal(phaseReferenceOf(value), null, String(value));
        }
    });

    it("locateSnapshotPhase: finished, current and pending phases", () => {
        const activity = { design: snapshot(), phases: STAGES, currentPhaseId: 102 };
        assert.deepEqual(locateSnapshotPhase(activity, { phaseId: 101 }),
            { index: 0, number: 1, key: PHASE_KEYS[0], phaseId: 101, state: "finished" });
        assert.deepEqual(locateSnapshotPhase(activity, { phaseKey: PHASE_KEYS[1] }),
            { index: 1, number: 2, key: PHASE_KEYS[1], phaseId: 102, state: "current" });
        assert.deepEqual(locateSnapshotPhase(activity, { phaseKey: PHASE_KEYS[2] }),
            { index: 2, number: 3, key: PHASE_KEYS[2], phaseId: null, state: "pending" });
        assert.equal(locateSnapshotPhase(activity, { phaseId: 999 }), null);
        // Before the first phase, every phase is pending; a leftover stage
        // above the current phase is not a started one.
        const before = { design: snapshot(), phases: [{ id: 105, number: 1 }], currentPhaseId: null };
        assert.equal(locateSnapshotPhase(before, { phaseId: 105 }), null);
        assert.equal(locateSnapshotPhase(before, { phaseKey: PHASE_KEYS[0] }).state, "pending");
    });
});

// Carrying a correction to the library design (#1420, wave 3 contract 13):
// what `afterCommit` resolves to is the answer's `design` when the request
// asked for a carry, and its failure never undoes the correction.
describe("applyToDesign", () => {
    const request = {
        sessionId:      SESSION_ID, itemInstanceId: INSTANCE_ID, teacherId:      TEACHER_ID,
        definition:     corrected("Question two"),
    };

    it("answers the carry's result as design, with the corrected fields in the correction",
        async () => {
            const carried = { applied: [{ phaseKey: PHASE_KEYS[1], itemKey: ITEM_KEYS[1] }],
                skipped: [] };
            const { corrector: c, effects } = corrector(fakeDatabase(), {
                afterCommit: async (correction) => {
                    effects.committed.push(correction);
                    return carried;
                },
            });

            const result = await c.correctItemInstance({ ...request, applyToDesign: true });

            assert.equal(result.status, "corrected");
            assert.deepEqual(result.design, carried);
            assert.equal(effects.committed[0].applyToDesign, true);
            assert.deepEqual(effects.committed[0].changedFields, ["q_text"]);
            assert.equal(effects.committed[0].teacherId, TEACHER_ID);
        });

    it("answers no design when the request did not ask, whatever the hook returns", async () => {
        const { corrector: c, effects } = corrector(fakeDatabase(), {
            afterCommit: async (correction) => {
                effects.committed.push(correction);
                return { applied: [], skipped: [] };
            },
        });
        const result = await c.correctItemInstance(request);
        assert.equal(Object.hasOwn(result, "design"), false);
        assert.equal(effects.committed[0].applyToDesign, false);
    });

    it("answers design-save-failed when the hook throws, and keeps the correction", async () => {
        const db = fakeDatabase();
        const { corrector: c, effects } = corrector(db, {
            afterCommit: async () => {
                throw new Error("down");
            },
        });

        const result = await c.correctItemInstance({ ...request, applyToDesign: true });

        assert.equal(result.status, "corrected");
        assert.deepEqual(result.design, { error: "design-save-failed" });
        assert.ok(db.statements().includes("COMMIT"));
        assert.equal(effects.logged.length, 1);
    });

    it("answers an empty carry for an unchanged correction, and none for a refusal",
        async () => {
            const { corrector: c, effects } = corrector(fakeDatabase());
            const unchanged = await c.correctItemInstance({
                ...request,
                definition:    semanticDifferentialItem(ITEM_KEYS[1], "Question 2").definition,
                applyToDesign: true,
            });
            const refused = await corrector(fakeDatabase({ instance: null })).corrector
                .correctItemInstance({ ...request, applyToDesign: true });

            assert.deepEqual([unchanged.status, unchanged.design],
                ["unchanged", { applied: [], skipped: [] }]);
            assert.deepEqual([refused.status, Object.hasOwn(refused, "design")],
                ["item_not_found", false]);
            assert.deepEqual(effects.committed, []);
        });

    it("passes applyToDesign with the instructions and the snapshot item", async () => {
        const { corrector: c, effects } = corrector(fakeDatabase());
        await c.correctPhaseInstructions({
            sessionId:     SESSION_ID, phase:         { phaseId: 102 }, teacherId:     TEACHER_ID,
            instructions:  "Discuss.", applyToDesign: true,
        });
        await c.correctSnapshotItem({
            sessionId:     SESSION_ID, phase:         { phaseKey: PHASE_KEYS[2] }, itemKey:       ITEM_KEYS[2],
            teacherId:     TEACHER_ID,
            definition:    semanticDifferentialItem(ITEM_KEYS[2], "Question three").definition,
            applyToDesign: true,
        });
        assert.deepEqual(effects.committed.map(entry => [entry.kind, entry.applyToDesign]),
            [["phase-instructions", true], ["snapshot-item", true]]);
    });
});
