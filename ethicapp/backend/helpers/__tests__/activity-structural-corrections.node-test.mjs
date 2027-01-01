// Structural corrections of a running activity (epic #1414, #1420, wave 3
// contract 12) with a fake pg client and a fake restart: the snapshot-only
// correction of a phase not started, the correction with a restart of the
// phase in progress, the restart that must be confirmed, the refusals (a
// finished phase, a refused or invalid change, missing case inputs, a refused
// restart), each rolled back with nothing announced, what each announces
// after the commit, and the carry's result. The statements and the restart
// themselves are covered by structural-corrections.integration-test.mjs.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
    ACTIVITY_CASE_SQL,
    correctedPhaseOf,
    createStructuralCorrector,
    emptiedContextItems,
} from "../activity-structural-corrections.js";
import { createPhaseRestarter } from "../phase-restart-helper.js";
import {
    LOCK_CORRECTION_SESSION_SQL,
    LOCK_CORRECTION_TEACHER_SQL,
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
const PHASE_KEYS = [designKey(1), designKey(2), designKey(3)];
const [A, B, C, C2] = [designKey(11), designKey(21), designKey(31), designKey(32)];
const STAGES = [{ id: 101, number: 1 }, { id: 102, number: 2 }];

function snapshot() {
    return designV2([
        designPhase(PHASE_KEYS[0], { items: [semanticDifferentialItem(A, "Question 1")] }),
        designPhase(PHASE_KEYS[1], {
            items: [semanticDifferentialItem(B, "Question 2")],
        }),
        designPhase(PHASE_KEYS[2], {
            items: [
                semanticDifferentialItem(C, "Question 3"),
                semanticDifferentialItem(C2, "Question 3b"),
            ],
            externalServices: { enabledServiceIds: ["tutor"], contextItemKeys: [C, C2] },
        }),
    ]);
}

function fakeDatabase({ session = {}, design = snapshot() } = {}) {
    const queries = [];
    const answers = new Map([
        [LOCK_CORRECTION_TEACHER_SQL, () => [{ id: TEACHER_ID }]],
        [LOCK_CORRECTION_SESSION_SQL, () => [{
            id: SESSION_ID, creator: TEACHER_ID, status: 2, archived: false, current_stage: 102,
            ...session,
        }]],
        [LOCK_ACTIVITY_SNAPSHOT_SQL, () => [{ id: 77, design_snapshot: design }]],
        [SESSION_PHASES_SQL, () => STAGES],
        [ACTIVITY_CASE_SQL, () => [{ case_id: 31 }]],
        [WRITE_ACTIVITY_SNAPSHOT_SQL, () => [{ id: 77 }]],
    ]);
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
        release() {},
    };
    return {
        statements: () => queries.map(([sql]) => sql),
        written:    () => queries.filter(([sql]) => sql === WRITE_ACTIVITY_SNAPSHOT_SQL)
            .map(([, params]) => JSON.parse(params[1])),
        connect: async () => client,
    };
}

const RESTARTED = Object.freeze({
    status:    "restarted",
    sessionId: SESSION_ID,
    phase:     { id: 102, number: 2 },
    clock:     { startedAt: "2026-12-23T10:00:00.000Z", endsAt: null },
    restart:   {
        id:                    9, restartedAt:           "2026-12-23T10:00:00.000Z", structuralCorrection:  true,
        supersededInstances:   1, createdInstances:      2, closedRooms:           0, openedRooms:           0,
        cancelledJobs:         0, supersededInstanceIds: [300], closedRoomIds:         [],
    },
});

function corrector(db, overrides = {}) {
    const effects = {
        invalidated: [], notified:    [], started:     [], hooks:       [], committed:   [], restarts:    [],
        caseChecks:  [], logged:      [],
    };
    const invalidateStudentPhaseContent = async (sessionId, scope) => {
        effects.invalidated.push([sessionId, scope]);
    };
    // The real restarter's announcement (helpers/phase-restart-helper.js),
    // over fakes.
    const phaseRestarter = createPhaseRestarter({
        invalidateStudentPhaseContent,
        notifyPhaseStarted: async (sessionId, transition) => {
            effects.started.push([sessionId, transition]);
        },
        dispatchPhaseHook: async (name, context) => {
            effects.hooks.push([name, context]);
        },
        enqueuePhaseHooks: (sessionId, run) => run(),
        isSessionFinished: async () => false,
        logger:            { error: (...args) => effects.logged.push(args) },
    });
    const instance = createStructuralCorrector({
        connect:              db.connect,
        invalidateStudentPhaseContent,
        notifyItemsCorrected: (sessionId, correction) => {
            effects.notified.push([sessionId, correction]);
        },
        phaseRestarter,
        afterCommit: async (correction) => {
            effects.committed.push(correction);
            return correction.applyToDesign ? { applied: [], skipped: [] } : undefined;
        },
        checkCaseInputs: async (request) => {
            effects.caseChecks.push(request);
            return { missing: [] };
        },
        restartInTransaction: async (client, request) => {
            effects.restarts.push(request);
            return RESTARTED;
        },
        logger: { error: (...args) => effects.logged.push(args) },
        ...overrides,
    });
    return { corrector: instance, effects };
}

const added = semanticDifferentialItem(designKey(23), "Question 2b");

describe("correctPhaseItems: a phase not started", () => {
    it("writes only the snapshot, then announces onItemsCorrected without a phase id", async () => {
        const db = fakeDatabase();
        const { corrector: c, effects } = corrector(db);
        const items = [
            semanticDifferentialItem(C, "Question 3", { points: 5 }),
            semanticDifferentialItem(C2, "Question 3b"),
            added,
        ];

        const result = await c.correctPhaseItems({
            sessionId: SESSION_ID, phase: { phaseKey: PHASE_KEYS[2] }, teacherId: TEACHER_ID,
            items,
        });

        assert.equal(result.status, "corrected");
        assert.deepEqual(
            [result.phaseId, result.phaseNumber, result.phaseKey, result.restarted],
            [null, 3, PHASE_KEYS[2], false]);
        assert.deepEqual(result.change.items, {
            added:     [designKey(23)],
            removed:   [],
            reordered: false,
            changed:   [{ key: C, kind: "structural", changedFields: ["points"] }],
        });
        assert.deepEqual(result.items, items);
        assert.equal(Object.hasOwn(result, "design"), false);
        assert.deepEqual(db.statements().slice(0, 6), [
            "BEGIN",
            LOCK_CORRECTION_TEACHER_SQL,
            LOCK_CORRECTION_SESSION_SQL,
            LOCK_ACTIVITY_SNAPSHOT_SQL,
            SESSION_PHASES_SQL,
            ACTIVITY_CASE_SQL,
        ]);
        assert.deepEqual(db.statements().slice(-2), [WRITE_ACTIVITY_SNAPSHOT_SQL, "COMMIT"]);
        assert.deepEqual(db.written()[0].phases[2].items, items);
        assert.deepEqual(effects.caseChecks.map(check => [check.caseId, check.phaseIndex]),
            [[31, 2]]);
        assert.deepEqual(effects.restarts, []);
        assert.deepEqual(effects.invalidated, [[SESSION_ID, { phaseIds: [101, 102] }]]);
        assert.deepEqual(effects.notified, [[SESSION_ID, {
            phaseId: null, phaseNumber: 3, items: [], instructionsCorrected: false,
        }]]);
        assert.deepEqual(effects.started, []);
        assert.equal(effects.committed[0].kind, "phase-items");
    });

    it("drops a removed item's key from the services' context items", async () => {
        const db = fakeDatabase();
        const { corrector: c } = corrector(db);

        const result = await c.correctPhaseItems({
            sessionId: SESSION_ID, phase:     { phaseKey: PHASE_KEYS[2] }, teacherId: TEACHER_ID,
            items:     [semanticDifferentialItem(C2, "Question 3b"), added],
        });

        assert.equal(result.status, "corrected");
        assert.deepEqual(db.written()[0].phases[2].externalServices,
            { enabledServiceIds: ["tutor"], contextItemKeys: [C2] });
    });

    it("answers a change of nothing as unchanged, rolled back, with an empty carry when asked",
        async () => {
            const db = fakeDatabase();
            const { corrector: c, effects } = corrector(db);

            const result = await c.correctPhaseItems({
                sessionId:     SESSION_ID, phase:         { phaseKey: PHASE_KEYS[2] }, teacherId:     TEACHER_ID,
                items:         snapshot().phases[2].items, applyToDesign: true,
            });

            assert.equal(result.status, "unchanged");
            assert.deepEqual(result.design, { applied: [], skipped: [] });
            assert.equal(db.statements().at(-1), "ROLLBACK");
            assert.deepEqual([effects.notified, effects.committed], [[], []]);
        });
});

describe("correctPhaseItems: the phase in progress", () => {
    const items = [semanticDifferentialItem(B, "Question 2", { just_required: true }), added];

    it("requires the restart to be confirmed, after its checks, writing nothing", async () => {
        const db = fakeDatabase();
        const { corrector: c, effects } = corrector(db);

        const result = await c.correctPhaseItems({
            sessionId: SESSION_ID, phase: { phaseId: 102 }, teacherId: TEACHER_ID, items,
        });

        assert.equal(result.status, "restart_required");
        assert.deepEqual([result.phaseId, result.phaseNumber], [102, 2]);
        assert.equal(result.change.kind, "structural");
        assert.equal(effects.caseChecks.length, 1, "the checks ran first");
        assert.equal(db.statements().at(-1), "ROLLBACK");
        assert.deepEqual(db.written(), []);
        assert.deepEqual(effects.restarts, []);
    });

    it("writes the snapshot and restarts from the corrected phase in one transaction, then "
        + "announces the restart", async () => {
        const db = fakeDatabase();
        const { corrector: c, effects } = corrector(db);

        const result = await c.correctPhaseItems({
            sessionId:     SESSION_ID, phase:         { phaseKey: PHASE_KEYS[1] }, teacherId:     TEACHER_ID,
            items, restart:       true, reason:        "Wrong rule", applyToDesign: true,
        });
        await result.hooks;

        assert.equal(result.status, "corrected");
        assert.deepEqual([result.phaseId, result.restarted], [102, true]);
        assert.deepEqual(result.clock, RESTARTED.clock);
        assert.equal(result.restart.structuralCorrection, true);
        assert.equal(Object.hasOwn(result.restart, "supersededInstanceIds"), false);
        assert.deepEqual(result.design, { applied: [], skipped: [] });
        assert.deepEqual(db.statements().slice(-2), [WRITE_ACTIVITY_SNAPSHOT_SQL, "COMMIT"]);
        assert.equal(effects.restarts.length, 1);
        const [restart] = effects.restarts;
        assert.deepEqual(
            [restart.sessionId, restart.phaseId, restart.userId, restart.reason,
                restart.structuralCorrection],
            [SESSION_ID, 102, TEACHER_ID, "Wrong rule", true]);
        assert.deepEqual(restart.correctedPhase.items, items);
        assert.deepEqual(restart.correctedPhase, db.written()[0].phases[1]);

        assert.deepEqual(effects.notified, [], "no onItemsCorrected on a restart");
        assert.deepEqual(effects.invalidated, [[SESSION_ID, { phaseIds: [102] }]]);
        assert.deepEqual(effects.started,
            [[SESSION_ID, { phaseId: 102, phaseNumber: 2, reason: "restart" }]]);
        const context = {
            sessionId:      SESSION_ID, phaseId:        102, startedPhaseId: 102, endedPhaseId:   102,
            reason:         "restart",
        };
        assert.deepEqual(effects.hooks, [["phase-ended", context], ["phase-started", context]]);
        assert.equal(effects.committed[0].phaseId, 102);
        assert.equal(effects.committed[0].applyToDesign, true);
    });

    // Review of wave 3 (N2): the same PUT sent again, once the first one
    // committed its snapshot and restarted the phase.
    it("answers a repeated correction with restart as unchanged, without restarting again",
        async () => {
            const first = fakeDatabase();
            const { corrector: once } = corrector(first);
            const request = {
                sessionId: SESSION_ID, phase:     { phaseId: 102 }, teacherId: TEACHER_ID, items,
                restart:   true, reason:    "Wrong rule",
            };
            const corrected = await once.correctPhaseItems(request);
            await corrected.hooks;
            assert.equal(corrected.status, "corrected");
            const [written] = first.written();

            // The snapshot the first request wrote is the one read now.
            const db = fakeDatabase({ design: written });
            const { corrector: c, effects } = corrector(db);
            const result = await c.correctPhaseItems(request);

            assert.equal(result.status, "unchanged");
            assert.equal(result.restarted, false);
            assert.deepEqual(result.items, items);
            assert.equal(result.hooks, undefined);
            assert.equal(db.statements().at(-1), "ROLLBACK");
            assert.deepEqual(db.written(), []);
            assert.deepEqual(effects.restarts, [], "no second restart");
            assert.deepEqual(
                [effects.invalidated, effects.started, effects.hooks, effects.committed],
                [[], [], [], []]);
        });

    it("rolls the snapshot back when the restart refuses", async () => {
        const db = fakeDatabase();
        const { corrector: c, effects } = corrector(db, {
            restartInTransaction: async () => ({ status: "invalid_design", problem: "No mode." }),
        });

        const result = await c.correctPhaseItems({
            sessionId: SESSION_ID, phase:     { phaseId: 102 }, teacherId: TEACHER_ID, items,
            restart:   true,
        });

        assert.deepEqual(result, {
            status:  "restart_refused",
            restart: { status: "invalid_design", problem: "No mode." },
        });
        assert.equal(db.statements().at(-1), "ROLLBACK");
        assert.deepEqual([effects.started, effects.committed], [[], []]);
    });

    it("passes the start the teacher saw to the restart, and leaves it out otherwise (#1423)",
        async () => {
            const seen = corrector(fakeDatabase());
            await seen.corrector.correctPhaseItems({
                sessionId:         SESSION_ID, phase:             { phaseId: 102 }, teacherId:         TEACHER_ID, items,
                restart:           true, expectedStartedAt: "2026-12-24T13:00:00.000Z",
            });
            assert.equal(seen.effects.restarts[0].expectedStartedAt, "2026-12-24T13:00:00.000Z");

            const unseen = corrector(fakeDatabase());
            await unseen.corrector.correctPhaseItems({
                sessionId: SESSION_ID, phase:     { phaseId: 102 }, teacherId: TEACHER_ID, items,
                restart:   true,
            });
            assert.equal(unseen.effects.restarts[0].expectedStartedAt, undefined);
        });

    it("rolls everything back when the phase restarted since the start the teacher saw (#1423)",
        async () => {
            const db = fakeDatabase();
            const { corrector: c, effects } = corrector(db, {
                restartInTransaction: async (client, request) => {
                    effects.restarts.push(request);
                    return { status: "changed", startedAt: "2026-12-24T13:05:00.000Z" };
                },
            });

            const result = await c.correctPhaseItems({
                sessionId:         SESSION_ID, phase:             { phaseId: 102 }, teacherId:         TEACHER_ID, items,
                restart:           true, expectedStartedAt: "2026-12-24T13:00:00.000Z",
            });

            assert.deepEqual(result, { status:  "restart_refused",
                restart: { status: "changed", startedAt: "2026-12-24T13:05:00.000Z" } });
            assert.equal(db.statements().at(-1), "ROLLBACK");
            assert.deepEqual([effects.started, effects.committed, effects.invalidated], [[], [], []]);
        });
});

describe("correctPhaseItems: refusals", () => {
    async function refusal(request, { database = {}, overrides = {} } = {}) {
        const db = fakeDatabase(database);
        const { corrector: c, effects } = corrector(db, overrides);
        const result = await c.correctPhaseItems({
            sessionId: SESSION_ID, teacherId: TEACHER_ID, restart: true, ...request,
        });
        assert.equal(db.statements().at(-1), "ROLLBACK", result.status);
        assert.deepEqual(db.written(), []);
        assert.deepEqual([effects.notified, effects.started, effects.committed], [[], [], []]);
        return result;
    }

    it("refuses a finished phase, an unknown phase and an archived activity", async () => {
        const items = [added];
        assert.equal((await refusal({ phase: { phaseId: 101 }, items })).status,
            "phase_finished");
        assert.equal((await refusal({ phase: { phaseKey: designKey(99) }, items })).status,
            "phase_not_found");
        assert.equal((await refusal({ phase: { phaseId: 102 }, items },
            { database: { session: { archived: true } } })).status, "archived");
    });

    it("refuses a change the classifier refuses, with its refusals", async () => {
        const result = await refusal({
            phase: { phaseKey: PHASE_KEYS[2] },
            items: [{ ...semanticDifferentialItem(C, "Question 3"), type: "rankable-list" }],
        });
        assert.equal(result.status, "invalid");
        assert.ok(result.errors.some(error => error.code === "item-type-changed"));
    });

    it("refuses a corrected snapshot that design validation refuses", async () => {
        const result = await refusal({
            phase: { phaseKey: PHASE_KEYS[2] },
            items: [semanticDifferentialItem(C, "Question 3"),
                semanticDifferentialItem(designKey(24), "   ")],
        });
        assert.equal(result.status, "invalid");
        assert.ok(result.errors.some(error => error.code === "empty-text"));
    });

    it("refuses an item a phase start could not run", async () => {
        const result = await refusal({
            phase: { phaseKey: PHASE_KEYS[2] },
            items: [semanticDifferentialItem(C, "Question 3"), {
                key:              designKey(25),
                type:             "rankable-list",
                definitionSchema: "rankable-list/v1",
                definition:       {
                    q_text:   "Rank them",
                    elements: [
                        { key:             designKey(26), name:            "One", just_required:   false,
                            justify_order:   false, min_just_length: 0 },
                        { key:             designKey(27), name:            "Two", just_required:   false,
                            justify_order:   false, min_just_length: 0 },
                    ],
                },
            }],
        });
        assert.equal(result.status, "invalid");
        assert.ok(result.errors.length > 0);
    });

    it("refuses removing every item the services receive as context, before the case inputs",
        async () => {
            let checked = false;
            const result = await refusal({ phase: { phaseKey: PHASE_KEYS[2] }, items: [added] }, {
                overrides: {
                    checkCaseInputs: async () => {
                        checked = true;
                        return { missing: [] };
                    },
                },
            });
            assert.deepEqual(result, {
                status: "context_items_removed", serviceIds: ["tutor"], phaseKey: PHASE_KEYS[2],
            });
            assert.equal(checked, false);
        });

    it("refuses missing case inputs with the phase number", async () => {
        const missing = [{ phaseIndex: 2, serviceId: "tutor", key: "glossary", status: "absent" }];
        const result = await refusal({
            phase: { phaseKey: PHASE_KEYS[2] },
            items: [...snapshot().phases[2].items, added],
        }, {
            overrides: { checkCaseInputs: async () => ({ missing }) },
        });
        assert.deepEqual(result, { status: "missing_case_inputs", phaseNumber: 3, missing });
    });
});

describe("correctedPhaseOf and emptiedContextItems", () => {
    it("replaces the items and keeps only the context item keys of items it has", () => {
        const phase = snapshot().phases[2];
        const corrected = correctedPhaseOf(phase, [added, phase.items[1]]);
        assert.deepEqual(corrected.items, [added, phase.items[1]]);
        assert.deepEqual(corrected.externalServices.contextItemKeys, [C2]);
        assert.deepEqual(phase.externalServices.contextItemKeys, [C, C2], "pure");
        assert.equal(correctedPhaseOf(snapshot().phases[0], []).externalServices, undefined);
    });

    it("names the services when the corrected items empty a list that was not empty", () => {
        const phase = snapshot().phases[2];
        assert.deepEqual(emptiedContextItems(phase, correctedPhaseOf(phase, [added])),
            { serviceIds: ["tutor"] });
        assert.equal(emptiedContextItems(phase, correctedPhaseOf(phase, [phase.items[0]])), null);
        const empty = { ...phase, externalServices: { contextItemKeys: [] } };
        assert.equal(emptiedContextItems(empty, correctedPhaseOf(empty, [added])), null,
            "a list already empty stays empty");
        assert.equal(emptiedContextItems(snapshot().phases[0],
            correctedPhaseOf(snapshot().phases[0], [added])), null);
    });
});
