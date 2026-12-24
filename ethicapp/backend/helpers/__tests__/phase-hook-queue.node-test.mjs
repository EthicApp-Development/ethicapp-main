// The queue of a session's phase hooks (#1417, epic #1414): a batch runs
// after the session's previous batch settled, batches of different sessions
// run at once, and a batch that fails neither breaks the queue nor rejects.
// It is checked alone, and with a phase start whose hooks wait for a
// restart's pair through the same queue.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { setImmediate as nextTurn } from "node:timers/promises";

import { createPhaseHookQueue } from "../phase-hook-queue.js";
import { createPhaseRestarter } from "../phase-restart-helper.js";
import { createPhaseStarter } from "../phase-start-helper.js";

// A batch that records its start and end, and finishes when released.
function gate(order, name) {
    let release;
    const released = new Promise((resolve) => {
        release = resolve;
    });
    return {
        release,
        run: async () => {
            order.push(`${name}:start`);
            await released;
            order.push(`${name}:end`);
        },
    };
}

describe("phase hook queue", () => {
    it("runs a session's batches one after the other", async () => {
        const queue = createPhaseHookQueue();
        const order = [];
        const first = gate(order, "first");
        const second = gate(order, "second");

        const firstDone = queue.enqueuePhaseHooks(7, first.run);
        const secondDone = queue.enqueuePhaseHooks("7", second.run);
        await nextTurn();
        assert.deepEqual(order, ["first:start"]);

        second.release();
        await nextTurn();
        assert.deepEqual(order, ["first:start"], "the second waits even when it could end");

        first.release();
        await Promise.all([firstDone, secondDone]);
        assert.deepEqual(order, ["first:start", "first:end", "second:start", "second:end"]);
        assert.equal(queue.pendingSessions(), 0, "a settled session leaves the queue");
    });

    it("runs batches of different sessions at once", async () => {
        const queue = createPhaseHookQueue();
        const order = [];
        const one = gate(order, "one");
        const two = gate(order, "two");

        const done = [queue.enqueuePhaseHooks(7, one.run), queue.enqueuePhaseHooks(8, two.run)];
        await nextTurn();
        assert.deepEqual(order, ["one:start", "two:start"]);

        two.release();
        await done[1];
        assert.deepEqual(order, ["one:start", "two:start", "two:end"]);
        one.release();
        await done[0];
    });

    it("goes on after a batch that throws, and never rejects", async () => {
        const queue = createPhaseHookQueue();
        const order = [];

        const failed = queue.enqueuePhaseHooks(7, async () => {
            order.push("failing");
            throw new Error("service down");
        });
        const next = queue.enqueuePhaseHooks(7, async () => {
            order.push("next");
        });

        assert.equal(await failed, undefined);
        assert.equal(await next, undefined);
        assert.deepEqual(order, ["failing", "next"]);
    });
});

// One session at phase 1, for a restart of phase 1 and then a start of
// phase 2. The clients answer only what each transaction needs to succeed.
const SESSION = 10;
const TEACHER = 5;
const PHASE = 200;
const NEXT_PHASE = 201;

const item = key => ({
    key,
    type:             "semantic-differential",
    definitionSchema: "semantic-differential/v1",
    definition:       {
        q_text: "Q", l_pole: "L", r_pole: "R", points: 7, just_required: false,
        justification_minimum_length_required: false, min_just_length: 0,
    },
});
const DESIGN = {
    schemaVersion: "ethicapp-design/v2",
    title:         "Design",
    phases:        [1, 2].map(n => ({
        key:                `00000000-0000-4000-8000-00000000000${n}`,
        mode:               "individual",
        chat:               false,
        anonymous:          false,
        stdntAmount:        1,
        grouping_algorithm: null,
        instructions:       "Answer.",
        prevPhasesResponse: [],
        items:              [item(`00000000-0000-4000-8000-00000000001${n}`)],
    })),
};

function fakeClient() {
    return {
        async query(sql) {
            const text = sql.trim();
            if (/FROM users/u.test(text)) {
                return { rows: [{ id: TEACHER }] };
            }
            if (/FROM sessions/u.test(text) && /FOR UPDATE/u.test(text)) {
                return {
                    rows: [{
                        id: SESSION, creator: TEACHER, status: 2, archived: false,
                        current_stage: PHASE, time_mode: "none",
                    }],
                };
            }
            if (/to_char/u.test(text)) {
                return { rows: [{ started_at: null }] };
            }
            if (/start_as_expected/u.test(text)) {
                return {
                    rows: [{
                        id: PHASE, number: 1, duration_seconds: null, started_at: null,
                        start_as_expected: true,
                    }],
                };
            }
            if (/SELECT number/u.test(text)) {
                return { rows: [{ number: 1 }] };
            }
            if (/AS design/u.test(text)) {
                return { rows: [{ design: DESIGN, case_id: null }] };
            }
            if (/INSERT INTO stages/u.test(text)) {
                return { rows: [{ id: NEXT_PHASE }] };
            }
            if (/UPDATE sessions/u.test(text)) {
                return { rows: [{ id: SESSION }] };
            }
            if (/RETURNING started_at, ends_at/u.test(text)) {
                return { rows: [{ started_at: new Date(), ends_at: null }] };
            }
            if (/INSERT INTO phase_restarts/u.test(text)) {
                return { rows: [{ id: 1, restarted_at: new Date() }] };
            }
            return { rows: [] };
        },
        release() {},
    };
}

describe("phase start and restart share the session's queue (#1417)", () => {
    it("starts the next phase's hooks only after a pending restart pair settled", async () => {
        const queue = createPhaseHookQueue();
        const order = [];
        let releaseRestartEnded;
        const common = {
            connect:            async () => fakeClient(),
            notifyPhaseStarted: async () => {},
            logger:             { warn() {}, error() {} },
            enqueuePhaseHooks:  queue.enqueuePhaseHooks,
        };
        const restarter = createPhaseRestarter({
            ...common,
            invalidateStudentPhaseContent: async () => {},
            dispatchPhaseHook:             async (hookName, context) => {
                order.push(`restart ${hookName} ${context.phaseId}:start`);
                if (hookName === "phase-ended") {
                    await new Promise((resolve) => {
                        releaseRestartEnded = resolve;
                    });
                }
                order.push(`restart ${hookName} ${context.phaseId}:end`);
            },
        });
        const starter = createPhaseStarter({
            ...common,
            invalidateStudentPhaseState: async () => {},
            checkCaseInputs:             async () => ({ missing: [] }),
            dispatchPhaseHook:           async (hookName, context) => {
                order.push(`start ${hookName} ${context.phaseId}`);
            },
        });

        const restarted = await restarter.restartPhase(
            { sessionId: SESSION, phaseId: PHASE, teacherId: TEACHER });
        assert.equal(restarted.status, "restarted");
        const started = await starter.startNextPhase(
            { sessionId: SESSION, teacherId: TEACHER, expectedPhaseNumber: 1 });
        assert.equal(started.status, "started");

        await nextTurn();
        assert.deepEqual(order, [`restart phase-ended ${PHASE}:start`],
            "the start's hooks wait for the restart's pair");

        releaseRestartEnded();
        await Promise.all([restarted.hooks, started.hooks]);
        assert.deepEqual(order, [
            `restart phase-ended ${PHASE}:start`,
            `restart phase-ended ${PHASE}:end`,
            `restart phase-started ${PHASE}:start`,
            `restart phase-started ${PHASE}:end`,
            `start phase-ended ${PHASE}`,
            `start phase-started ${NEXT_PHASE}`,
        ]);
    });
});
