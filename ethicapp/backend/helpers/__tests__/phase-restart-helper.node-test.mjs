// Restarting the phase in progress (#1417, epic #1414), with a fake pg client
// that answers each statement by its SQL constant: the order of the writes,
// their parameters, the counts logged and returned, every refusal writing
// nothing, the transaction around it and what is announced after the commit.
// What PostgreSQL itself decides (locks, the unique indexes, the clock) is
// covered by phase-restart.integration-test.mjs.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { setImmediate as nextTurn } from "node:timers/promises";

import {
    CANCEL_RESTARTED_JOBS_SQL,
    INSERT_PHASE_RESTART_SQL,
    LOCK_RESTART_SESSION_SQL,
    PHASE_STARTED_AT_SQL,
    RESET_PHASE_CLOCK_SQL,
    RESTART_PHASE_SQL,
    SESSION_FINISHED_SQL,
    RESTART_REASON_MAX_LENGTH,
    createPhaseRestarter,
    normalizeRestartReason,
    restartHookContext,
    restartPhaseInTransaction,
} from "../phase-restart-helper.js";
import { ACTIVITY_DESIGN_SQL, LOCK_TEACHER_SQL } from "../phase-start-helper.js";
import {
    INSERT_ITEM_INSTANCES_SQL,
    SUPERSEDE_ITEM_INSTANCES_SQL,
} from "../phase-items-helper.js";
import {
    CLOSE_OPEN_CHAT_ROOMS_SQL,
    OPEN_CHAT_ROOMS_SQL,
    PHASE_GROUP_IDS_SQL,
} from "../phase-chat-rooms.js";
import {
    designKey,
    designPhase,
    designV2,
    rankableListItem,
    semanticDifferentialItem,
} from "./phase-start-design-fixtures.mjs";

const TEACHER = 5;
const SESSION = 10;
const PHASE = 200;
const STARTED_AT = "2026-12-23T10:00:00.123Z";
const NEW_START = new Date("2026-12-23T10:05:00.000Z");
const NEW_END = new Date("2026-12-23T10:15:00.000Z");
const RESTARTED_AT = new Date("2026-12-23T10:05:00.000Z");

const NAMES = new Map([
    [LOCK_TEACHER_SQL, "LOCK_TEACHER"],
    [PHASE_STARTED_AT_SQL, "PHASE_STARTED_AT"],
    [LOCK_RESTART_SESSION_SQL, "LOCK_SESSION"],
    [RESTART_PHASE_SQL, "PHASE"],
    [ACTIVITY_DESIGN_SQL, "ACTIVITY_DESIGN"],
    [SUPERSEDE_ITEM_INSTANCES_SQL, "SUPERSEDE"],
    [INSERT_ITEM_INSTANCES_SQL, "INSERT_ITEM_INSTANCES"],
    [CLOSE_OPEN_CHAT_ROOMS_SQL, "CLOSE_ROOMS"],
    [PHASE_GROUP_IDS_SQL, "PHASE_GROUPS"],
    [OPEN_CHAT_ROOMS_SQL, "OPEN_ROOMS"],
    [CANCEL_RESTARTED_JOBS_SQL, "CANCEL_JOBS"],
    [RESET_PHASE_CLOCK_SQL, "RESET_CLOCK"],
    [INSERT_PHASE_RESTART_SQL, "INSERT_RESTART"],
    [SESSION_FINISHED_SQL, "SESSION_FINISHED"],
]);

const WRITES = new Set([
    "SUPERSEDE", "INSERT_ITEM_INSTANCES", "CLOSE_ROOMS", "OPEN_ROOMS", "CANCEL_JOBS",
    "RESET_CLOCK", "INSERT_RESTART",
]);

const ITEM_KEYS = [designKey(21), designKey(22)];

// An individual phase, then the team phase with chat that is restarted.
const DESIGN = designV2([
    designPhase(designKey(1), { items: [semanticDifferentialItem(designKey(11), "One")] }),
    designPhase(designKey(2), {
        mode:               "team",
        chat:               true,
        grouping_algorithm: "random",
        stdntAmount:        2,
        items:              [
            semanticDifferentialItem(ITEM_KEYS[0], "Two"),
            semanticDifferentialItem(ITEM_KEYS[1], "Three", { points: 5 }),
        ],
    }),
]);

/**
 * A database for one restart of phase PHASE (number 2) of session SESSION.
 * `startAsExpected` is what RESTART_PHASE_SQL computes from the expected
 * start the restarter passes.
 */
function makeDatabase({
    teacherActive = true,
    session = {
        id: SESSION, creator: TEACHER, status: 2, archived: false, current_stage: PHASE,
    },
    phase = { id: PHASE, number: 2, duration_seconds: 600, started_at: new Date(STARTED_AT) },
    startAsExpected = true,
    design = DESIGN,
    supersededIds = [31, 32],
    closedRooms = [{ id: 41, group_id: 8 }, { id: 42, group_id: 9 }],
    groupIds = [8, 9],
    cancelledJobs = 3,
    failOn = null,
    finishedAfterCommit = false,
} = {}) {
    const log = [];
    const client = {
        released: false,
        async query(sql, params = []) {
            const name = NAMES.get(sql) ?? sql.trim();
            log.push({ name, params });
            if (name === failOn) {
                throw new Error(`Failed: ${name}`);
            }
            switch (name) {
            case "LOCK_TEACHER":
                return { rows: teacherActive ? [{ id: TEACHER }] : [] };
            case "PHASE_STARTED_AT":
                return { rows: phase ? [{ started_at: STARTED_AT }] : [] };
            case "LOCK_SESSION":
                return { rows: session ? [session] : [] };
            case "PHASE":
                return { rows: phase ? [{ ...phase, start_as_expected: startAsExpected }] : [] };
            case "ACTIVITY_DESIGN":
                return { rows: design ? [{ design, case_id: null }] : [] };
            case "SUPERSEDE":
                return { rows: supersededIds.map((id, position) => ({ id, position })) };
            case "CLOSE_ROOMS":
                return { rows: closedRooms };
            case "PHASE_GROUPS":
                return { rows: groupIds.map(id => ({ id })) };
            case "CANCEL_JOBS":
                return { rows: Array.from({ length: cancelledJobs }, (_, index) => ({ id: index })) };
            case "RESET_CLOCK":
                return {
                    rows: [{
                        started_at: NEW_START,
                        ends_at:    phase.duration_seconds === null ? null : NEW_END,
                    }],
                };
            case "INSERT_RESTART":
                return { rows: [{ id: 900, restarted_at: RESTARTED_AT }] };
            case "SESSION_FINISHED":
                return { rows: [{ finished: finishedAfterCommit }] };
            default:
                return { rows: [] };
            }
        },
        release() {
            client.released = true;
        },
    };
    return { client, log, names: () => log.map(entry => entry.name) };
}

const REQUEST = Object.freeze({ sessionId: SESSION, phaseId: PHASE, userId: TEACHER });

function paramsOf(log, name) {
    return log.find(entry => entry.name === name)?.params;
}

describe("restartPhaseInTransaction (#1417)", () => {
    it("supersedes, materializes, reopens rooms, cancels jobs, resets the clock and logs",
        async () => {
            const db = makeDatabase();

            const result = await restartPhaseInTransaction(db.client,
                { ...REQUEST, reason: "Wrong poles" });

            assert.deepEqual(db.names(), [
                "LOCK_SESSION", "PHASE", "ACTIVITY_DESIGN", "SUPERSEDE",
                "INSERT_ITEM_INSTANCES", "CLOSE_ROOMS", "PHASE_GROUPS", "OPEN_ROOMS",
                "CANCEL_JOBS", "RESET_CLOCK", "INSERT_RESTART",
            ]);
            assert.deepEqual(paramsOf(db.log, "LOCK_SESSION"), [SESSION]);
            assert.deepEqual(paramsOf(db.log, "PHASE"), [PHASE, SESSION, null, false],
                "no expected start, no comparison");
            assert.deepEqual(paramsOf(db.log, "SUPERSEDE"), [PHASE]);

            const [sessionId, phaseId, keys, positions, types, schemas, definitions] =
                paramsOf(db.log, "INSERT_ITEM_INSTANCES");
            assert.deepEqual([sessionId, phaseId], [SESSION, PHASE]);
            assert.deepEqual(keys, ITEM_KEYS, "the snapshot's phase 2, by its number");
            assert.deepEqual(positions, [0, 1]);
            assert.deepEqual(types, ["semantic-differential", "semantic-differential"]);
            assert.deepEqual(schemas, ["semantic-differential/v1", "semantic-differential/v1"]);
            assert.equal(JSON.parse(definitions[1]).points, 5);

            assert.deepEqual(paramsOf(db.log, "OPEN_ROOMS"), [SESSION, PHASE, [8, 9]]);
            assert.deepEqual(paramsOf(db.log, "CANCEL_JOBS"), [[31, 32], [41, 42]]);
            assert.deepEqual(paramsOf(db.log, "RESET_CLOCK"), [PHASE]);
            assert.deepEqual(paramsOf(db.log, "INSERT_RESTART"),
                [SESSION, PHASE, TEACHER, "Wrong poles", false, 2, 2, 3]);

            assert.deepEqual(result, {
                status:    "restarted",
                sessionId: SESSION,
                phase:     { id: PHASE, number: 2 },
                clock:     { startedAt: NEW_START, endsAt: NEW_END },
                restart:   {
                    id:                    900,
                    restartedAt:           RESTARTED_AT,
                    structuralCorrection:  false,
                    supersededInstances:   2,
                    createdInstances:      2,
                    closedRooms:           2,
                    openedRooms:           2,
                    cancelledJobs:         3,
                    supersededInstanceIds: [31, 32],
                    closedRoomIds:         [41, 42],
                },
            });
        });

    it("only cancels pending and dispatched hook jobs, never room jobs", () => {
        assert.match(CANCEL_RESTARTED_JOBS_SQL, /kind = 'hook'/u);
        assert.match(CANCEL_RESTARTED_JOBS_SQL, /status IN \('pending', 'dispatched'\)/u);
        assert.match(CANCEL_RESTARTED_JOBS_SQL, /SET status = 'cancelled'/u);
    });

    it("materializes a corrected phase without reading the snapshot, and logs it as structural",
        async () => {
            const db = makeDatabase();
            const correctedPhase = designPhase(designKey(2), {
                mode:               "team",
                grouping_algorithm: "random",
                stdntAmount:        2,
                items:              [semanticDifferentialItem(designKey(99), "New")],
            });

            const result = await restartPhaseInTransaction(db.client, {
                ...REQUEST, correctedPhase, structuralCorrection: true,
            });

            assert.equal(result.status, "restarted");
            assert.ok(!db.names().includes("ACTIVITY_DESIGN"));
            assert.deepEqual(paramsOf(db.log, "INSERT_ITEM_INSTANCES")[2], [designKey(99)]);
            assert.equal(paramsOf(db.log, "INSERT_RESTART")[4], true);
            assert.equal(result.restart.structuralCorrection, true);
            assert.equal(result.restart.createdInstances, 1);
        });

    it("compares the phase's start with the expected one, to the millisecond", async () => {
        const db = makeDatabase();

        await restartPhaseInTransaction(db.client, { ...REQUEST, expectedStartedAt: STARTED_AT });
        assert.deepEqual(paramsOf(db.log, "PHASE"), [PHASE, SESSION, STARTED_AT, true]);

        const unstarted = makeDatabase();
        await restartPhaseInTransaction(unstarted.client,
            { ...REQUEST, expectedStartedAt: null });
        assert.deepEqual(paramsOf(unstarted.log, "PHASE"), [PHASE, SESSION, null, true],
            "null expects a phase without a start");
        assert.match(RESTART_PHASE_SQL, /date_trunc\('milliseconds', started_at\)/u);
    });

    it("logs zero counts for an individual phase without rooms or jobs", async () => {
        const db = makeDatabase({ closedRooms: [], groupIds: [], cancelledJobs: 0 });

        const result = await restartPhaseInTransaction(db.client, REQUEST);

        assert.ok(!db.names().includes("OPEN_ROOMS"));
        assert.deepEqual(paramsOf(db.log, "INSERT_RESTART").slice(5), [2, 0, 0]);
        assert.equal(result.restart.openedRooms, 0);
    });

    it("keeps no deadline for a phase without a duration", async () => {
        const db = makeDatabase({
            phase: { id: PHASE, number: 2, duration_seconds: null, started_at: null },
        });

        const result = await restartPhaseInTransaction(db.client, REQUEST);

        assert.deepEqual(result.clock, { startedAt: NEW_START, endsAt: null });
        assert.match(RESET_PHASE_CLOCK_SQL, /deadline_handled_at = NULL/u);
        assert.match(RESET_PHASE_CLOCK_SQL, /WHEN duration_seconds IS NULL THEN NULL/u);
    });

    const refusals = [
        ["an unknown session", { session: null }, { status: "not_found" }],
        ["another teacher's session",
            { session: { id: SESSION, creator: 6, status: 2, archived: false, current_stage: PHASE } },
            { status: "not_found" }],
        ["a phase of another session", { phase: null }, { status: "phase_not_found" }],
        ["a finished activity",
            { session: { id:            SESSION, creator:       TEACHER, status:        3, archived:      false,
                current_stage: PHASE } },
            { status: "finished" }],
        ["an archived activity",
            { session: { id:            SESSION, creator:       TEACHER, status:        2, archived:      true,
                current_stage: PHASE } },
            { status: "archived" }],
        ["a phase that is not the current one",
            { session: { id:            SESSION, creator:       TEACHER, status:        2, archived:      false,
                current_stage: PHASE + 1 } },
            { status: "not_current" }],
        ["a phase restarted since it was read", { startAsExpected: false },
            { status: "changed", startedAt: new Date(STARTED_AT) }],
        ["a session without an activity", { design: null }, { status: "not_launched" }],
    ];
    for (const [label, database, expected] of refusals) {
        it(`refuses ${label} and writes nothing`, async () => {
            const db = makeDatabase(database);

            assert.deepEqual(await restartPhaseInTransaction(db.client, REQUEST), expected);
            assert.ok(db.names().every(name => !WRITES.has(name)), db.names().join(", "));
        });
    }

    it("refuses a phase the registry can no longer materialize, writing nothing", async () => {
        const db = makeDatabase({
            design: designV2([
                designPhase(designKey(1)),
                designPhase(designKey(2), { items: [rankableListItem(designKey(3))] }),
            ]),
        });

        const result = await restartPhaseInTransaction(db.client, REQUEST);

        assert.equal(result.status, "invalid_design");
        assert.match(result.problem, /not available/u);
        assert.ok(db.names().every(name => !WRITES.has(name)));
    });

    it("refuses a snapshot without the phase's number", async () => {
        const db = makeDatabase({ design: designV2([designPhase(designKey(1))]) });

        const result = await restartPhaseInTransaction(db.client, REQUEST);

        assert.deepEqual(result, { status: "invalid_design", problem: "The design's phase has no mode." });
    });
});

describe("normalizeRestartReason", () => {
    it("trims the reason, and reads none from absent, null and blank", () => {
        assert.equal(normalizeRestartReason("  Wrong poles \n"), "Wrong poles");
        assert.equal(normalizeRestartReason(undefined), null);
        assert.equal(normalizeRestartReason(null), null);
        assert.equal(normalizeRestartReason("   "), null);
    });

    it("refuses what is not text or is too long once trimmed", () => {
        assert.equal(normalizeRestartReason(12), undefined);
        assert.equal(normalizeRestartReason({ text: "x" }), undefined);
        assert.equal(normalizeRestartReason("x".repeat(RESTART_REASON_MAX_LENGTH + 1)), undefined);
        assert.equal(normalizeRestartReason(` ${"x".repeat(RESTART_REASON_MAX_LENGTH)} `),
            "x".repeat(RESTART_REASON_MAX_LENGTH));
    });
});

/** A restarter on `db`, recording what it announces. */
function makeRestarter(db, overrides = {}) {
    const effects = [];
    const errors = [];
    const restarter = createPhaseRestarter({
        connect:                       async () => db.client,
        invalidateStudentPhaseContent: async (sessionId, options) => {
            effects.push(["invalidate", sessionId, options]);
        },
        notifyPhaseStarted: async (sessionId, transition) => {
            effects.push(["notify", sessionId, transition]);
        },
        dispatchPhaseHook: async (hookName, context) => {
            effects.push([hookName, context]);
        },
        logger: { error: (...args) => errors.push(args) },
        ...overrides,
    });
    return { restarter, effects, errors };
}

const TEACHER_REQUEST = Object.freeze({ sessionId: SESSION, phaseId: PHASE, teacherId: TEACHER });

describe("createPhaseRestarter().restartPhase (#1417)", () => {
    it("reads the start, locks the teacher, restarts, commits, then announces", async () => {
        const db = makeDatabase();
        const { restarter, effects } = makeRestarter(db);

        const result = await restarter.restartPhase({ ...TEACHER_REQUEST, reason: "Typo" });
        await result.hooks;

        assert.deepEqual(db.names().slice(0, 4),
            ["BEGIN", "PHASE_STARTED_AT", "LOCK_TEACHER", "LOCK_SESSION"]);
        // The transaction ends with the commit; the restart's phase-started
        // reads whether the session finished meanwhile (#1430).
        assert.deepEqual(db.names().slice(-2), ["COMMIT", "SESSION_FINISHED"]);
        assert.deepEqual(paramsOf(db.log, "SESSION_FINISHED"), [SESSION, 3]);
        assert.ok(db.client.released);
        assert.deepEqual(paramsOf(db.log, "PHASE_STARTED_AT"), [PHASE]);
        assert.deepEqual(paramsOf(db.log, "LOCK_TEACHER"), [TEACHER]);
        assert.deepEqual(paramsOf(db.log, "PHASE"), [PHASE, SESSION, STARTED_AT, true],
            "the start read before the lock is the one expected under it");
        assert.equal(paramsOf(db.log, "INSERT_RESTART")[3], "Typo");
        assert.equal(result.status, "restarted");

        const context = {
            sessionId:      SESSION, phaseId:        PHASE, startedPhaseId: PHASE, endedPhaseId:   PHASE,
            reason:         "restart",
        };
        assert.deepEqual(restartHookContext(SESSION, PHASE), context);
        assert.deepEqual(effects, [
            ["invalidate", SESSION, { phaseIds: [PHASE] }],
            ["notify", SESSION, { phaseId: PHASE, phaseNumber: 2, reason: "restart" }],
            ["phase-ended", context],
            ["phase-started", context],
        ]);
    });

    it("uses the start the client expects instead of reading it", async () => {
        const db = makeDatabase();
        const { restarter } = makeRestarter(db);

        await restarter.restartPhase({ ...TEACHER_REQUEST, expectedStartedAt: STARTED_AT });

        assert.ok(!db.names().includes("PHASE_STARTED_AT"));
        assert.deepEqual(paramsOf(db.log, "PHASE"), [PHASE, SESSION, STARTED_AT, true]);
    });

    it("does not wait for the hooks, which run in order", async () => {
        const db = makeDatabase();
        let releaseEnded;
        const order = [];
        const { restarter } = makeRestarter(db, {
            dispatchPhaseHook: async (hookName) => {
                order.push(`${hookName}:start`);
                if (hookName === "phase-ended") {
                    await new Promise((resolve) => {
                        releaseEnded = resolve;
                    });
                }
                order.push(`${hookName}:end`);
            },
        });

        const result = await restarter.restartPhase(TEACHER_REQUEST);
        assert.equal(result.status, "restarted");
        assert.deepEqual(order, ["phase-ended:start"], "phase-started waits for phase-ended");

        releaseEnded();
        await result.hooks;
        assert.deepEqual(order,
            ["phase-ended:start", "phase-ended:end", "phase-started:start", "phase-started:end"]);
    });

    it("runs the hook pair of a second restart of the phase after the first one's", async () => {
        const db = makeDatabase();
        const order = [];
        const releases = [];
        const { restarter } = makeRestarter(db, {
            dispatchPhaseHook: async (hookName) => {
                order.push(`${hookName}:start`);
                await new Promise((resolve) => {
                    releases.push(resolve);
                });
                order.push(`${hookName}:end`);
            },
        });

        const first = await restarter.restartPhase(TEACHER_REQUEST);
        const second = await restarter.restartPhase(TEACHER_REQUEST);
        await nextTurn();
        assert.deepEqual(order, ["phase-ended:start"],
            "the second pair waits while the first one's phase-ended runs");

        // Let each hook finish as it starts.
        const drain = async () => {
            while (releases.length > 0) {
                releases.shift()();
                await nextTurn();
            }
        };
        await drain();
        await Promise.all([first.hooks, second.hooks]);
        assert.deepEqual(order, [
            "phase-ended:start", "phase-ended:end", "phase-started:start", "phase-started:end",
            "phase-ended:start", "phase-ended:end", "phase-started:start", "phase-started:end",
        ]);
    });

    it("rolls back a refusal and announces nothing", async () => {
        const db = makeDatabase({ startAsExpected: false });
        const { restarter, effects } = makeRestarter(db);

        const result = await restarter.restartPhase(TEACHER_REQUEST);

        assert.equal(result.status, "changed");
        assert.equal(result.hooks, undefined);
        assert.equal(db.names().at(-1), "ROLLBACK");
        assert.deepEqual(effects, []);
    });

    it("answers an anonymized teacher as an unknown phase", async () => {
        const db = makeDatabase({ teacherActive: false });
        const { restarter } = makeRestarter(db);

        assert.deepEqual(await restarter.restartPhase(TEACHER_REQUEST), { status: "not_found" });
        assert.ok(!db.names().includes("LOCK_SESSION"));
        assert.equal(db.names().at(-1), "ROLLBACK");
    });

    it("rolls back and rethrows a failed statement, and releases the client", async () => {
        const db = makeDatabase({ failOn: "INSERT_RESTART" });
        const { restarter, effects } = makeRestarter(db);

        await assert.rejects(restarter.restartPhase(TEACHER_REQUEST), /Failed: INSERT_RESTART/u);
        assert.equal(db.names().at(-1), "ROLLBACK");
        assert.ok(db.client.released);
        assert.deepEqual(effects, []);
    });

    it("does not dispatch phase-started once the session finished after the restart (#1430)",
        async () => {
            const db = makeDatabase({ finishedAfterCommit: true });
            const warnings = [];
            const { restarter, effects } = makeRestarter(db, {
                logger: { error() {}, warn: (...args) => warnings.push(args) },
            });

            const result = await restarter.restartPhase(TEACHER_REQUEST);
            await result.hooks;

            assert.deepEqual(effects.map(([name]) => name),
                ["invalidate", "notify", "phase-ended"]);
            assert.equal(warnings.length, 1);
            assert.match(warnings[0][0], /phase-started is not dispatched/u);
        });

    it("does not dispatch phase-started when it cannot read whether the session finished",
        async () => {
            const db = makeDatabase();
            const { restarter, effects, errors } = makeRestarter(db, {
                isSessionFinished: async () => {
                    throw new Error("down");
                },
            });

            const result = await restarter.restartPhase(TEACHER_REQUEST);
            await result.hooks;

            assert.deepEqual(effects.map(([name]) => name),
                ["invalidate", "notify", "phase-ended"]);
            assert.equal(errors.length, 1);
            assert.match(errors[0][0], /phase-started is not dispatched/u);
        });

    it("logs failures after the commit and still restarts", async () => {
        const db = makeDatabase();
        const failing = async () => {
            throw new Error("down");
        };
        const { restarter, errors } = makeRestarter(db, {
            invalidateStudentPhaseContent: failing,
            notifyPhaseStarted:            failing,
            dispatchPhaseHook:             failing,
        });

        const result = await restarter.restartPhase(TEACHER_REQUEST);
        await result.hooks;

        assert.equal(result.status, "restarted");
        assert.equal(errors.length, 4);
        assert.match(errors[0][0], /cached student phase content/u);
        assert.match(errors[1][0], /notify/u);
        assert.match(errors[2][0], /phase-ended/u);
        assert.match(errors[3][0], /phase-started/u);
    });
});
