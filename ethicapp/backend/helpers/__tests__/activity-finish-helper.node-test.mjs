import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { setImmediate as nextTurn } from "node:timers/promises";

import {
    COMPLETE_FINALIZATION_SQL,
    FINISH_SESSION_SQL,
    OPEN_SESSIONS_OF_CREATOR_SQL,
    PENDING_FINALIZATION_SQL,
    SESSION_EXISTS_SQL,
    createActivityFinisher,
} from "../activity-finish-helper.js";
import { createPhaseHookQueue } from "../phase-hook-queue.js";

const FINISHED = 3;
const FINISHED_AT = new Date("2026-12-24T10:30:00.000Z");

// A fake database holding sessions as { status, current_stage, creator,
// finished_at } and pending finalizations as { ended_phase_id }. It answers the helper's
// statements and records every effect, database writes included, in one
// ordered log.
function fakeWorld(sessions = {}, { failOn = {}, pending: pendingRows = {} } = {}) {
    const effects = [];
    const rows = new Map(Object.entries(sessions).map(([id, row]) => [Number(id), { ...row }]));
    const pending = new Map(Object.entries(pendingRows).map(([id, row]) => [Number(id), { ...row }]));

    async function query(sql, params) {
        if (sql === FINISH_SESSION_SQL) {
            const [status, sessionId, onlyIfOpen] = params;
            const id = Number(sessionId);
            const row = rows.get(id);
            if (!row || (onlyIfOpen && row.status === status)) {
                return { rows: [], rowCount: 0 };
            }
            if (!pending.has(id)) {
                pending.set(id, { ended_phase_id: row.current_stage });
            }
            row.finished_at ??= row.status === status ? null : FINISHED_AT;
            row.status = status;
            row.current_stage = null;
            effects.push(["update", id, onlyIfOpen ? "only-if-open" : "always"]);
            return { rows: [], rowCount: 1 };
        }
        if (sql === PENDING_FINALIZATION_SQL) {
            const id = Number(params[0]);
            const row = pending.get(id);
            const finishedAt = rows.get(id)?.finished_at ?? null;
            return {
                rows:     row ? [{ ...row, finished_at: finishedAt }] : [],
                rowCount: row ? 1 : 0,
            };
        }
        if (sql === SESSION_EXISTS_SQL) {
            const found = rows.has(Number(params[0]));
            return { rows: found ? [{ "?column?": 1 }] : [], rowCount: found ? 1 : 0 };
        }
        if (sql === COMPLETE_FINALIZATION_SQL) {
            const id = Number(params[0]);
            pending.delete(id);
            effects.push(["complete", id]);
            return { rows: [], rowCount: 1 };
        }
        if (sql === OPEN_SESSIONS_OF_CREATOR_SQL) {
            const [creator, finished] = params;
            const ids = [...rows.entries()]
                .filter(([id, row]) => row.creator === creator && (row.status !== finished || pending.has(id)))
                .map(([id]) => ({ id: String(id) }))
                .sort((left, right) => Number(left.id) - Number(right.id));
            return { rows: ids, rowCount: ids.length };
        }
        throw new Error(`unexpected SQL: ${sql}`);
    }

    function failIfAsked(step, sessionId) {
        if (failOn[step]?.includes(Number(sessionId))) {
            throw new Error(`${step} failed for ${sessionId}`);
        }
    }

    const errors = [];
    const dependencies = {
        query,
        invalidateStudentDescriptor: async (sessionId) => {
            failIfAsked("invalidate", sessionId);
            effects.push(["invalidate", sessionId]);
        },
        dispatchPhaseHook: async (hookName, context) => {
            failIfAsked("phaseHook", context.sessionId);
            effects.push(["phase-hook", hookName, context]);
        },
        notifyStudentsEnded: (sessionId) => {
            effects.push(["notify", sessionId]);
        },
        notifyTeachersFinished: (sessionId, notice) => {
            effects.push(["notify-teachers", sessionId, notice]);
        },
        readEnabledServiceIds: async (sessionId) => {
            failIfAsked("readServices", sessionId);
            return [`service-of-${sessionId}`, "shared-service"];
        },
        dispatchRegistryHook: async (hookName, context, options) => {
            failIfAsked("registryHook", context.sessionId);
            effects.push(["registry-hook", hookName, context, options]);
        },
        // The v2 context (helpers/hook-dispatch-contexts.js, #1376).
        buildActivityFinishedContext: async ({ sessionId, endedPhaseId }) => {
            failIfAsked("buildContext", sessionId);
            return {
                contextVersion: 2, sessionId, phaseId: endedPhaseId, startedPhaseId: null, endedPhaseId,
            };
        },
        logger: { error: (...args) => errors.push(args) },
    };

    return { rows, pending, effects, errors, dependencies };
}

// The fake world above answers FINISH_SESSION_SQL by its meaning, so the end
// time's rule (V41, #1047) is checked on the statement's text here, and
// against PostgreSQL in activity-finish.integration-test.mjs.
describe("FINISH_SESSION_SQL", () => {
    const sql = FINISH_SESSION_SQL
        .replace(/\s+/g, " ")
        .replace(/\( /g, "(")
        .replace(/ \)/g, ")");
    const update = sql.match(/UPDATE sessions s SET (.*?) FROM previous/);

    it("sets the end time in the update that finishes the session", () => {
        assert.ok(update, "the statement updates sessions");
        // COALESCE keeps the first finish's time on a repeated or resumed
        // finish. The CASE gives no time to a session that was already
        // finished, such as one finished before V41 that the teacher's
        // unguarded route finishes again.
        assert.deepEqual(update[1].split(/, (?=\w+ = )/), [
            "status = $1",
            "current_stage = NULL",
            "finished_at = COALESCE(s.finished_at, "
                + "CASE WHEN s.status IS DISTINCT FROM $1 THEN now() END)",
        ]);
    });

    it("writes the end time only in that update", () => {
        assert.equal(sql.match(/finished_at =/g).length, 1);
        assert.doesNotMatch(sql.slice(sql.indexOf("INSERT INTO")), /finished_at/);
    });
});

describe("finishActivity", () => {
    it("finishes the session, then invalidates, ends the phase, notifies and broadcasts, in that order", async () => {
        const world = fakeWorld({ 7: { status: 2, current_stage: 21, creator: 5 } });
        const finisher = createActivityFinisher(world.dependencies);

        const result = await finisher.finishActivity("7");

        assert.deepEqual(result, { status: "finished", sessionId: 7, previousPhaseId: 21 });
        assert.deepEqual(world.rows.get(7),
            { status: FINISHED, current_stage: null, creator: 5, finished_at: FINISHED_AT });
        assert.deepEqual(world.effects, [
            ["update", 7, "always"],
            ["invalidate", "7"],
            ["phase-hook", "phase-ended", {
                sessionId: 7, phaseId: 21, startedPhaseId: null, endedPhaseId: 21,
            }],
            ["notify", "7"],
            ["notify-teachers", 7, { sessionId: 7, finishedAt: "2026-12-24T10:30:00.000Z" }],
            ["registry-hook", "activity-finished", {
                contextVersion: 2, sessionId: 7, phaseId: 21, startedPhaseId: null, endedPhaseId: 21,
            }, { enabledServiceIds: ["service-of-7", "shared-service"] }],
            ["complete", 7],
        ]);
        assert.equal(world.pending.size, 0);
        assert.deepEqual(world.errors, []);
    });

    it("skips phase-ended but still broadcasts activity-finished when there is no current phase", async () => {
        const world = fakeWorld({ 8: { status: 1, current_stage: null, creator: 5 } });
        const finisher = createActivityFinisher(world.dependencies);

        const result = await finisher.finishActivity(8);

        assert.deepEqual(result, { status: "finished", sessionId: 8, previousPhaseId: null });
        assert.deepEqual(world.effects.map(effect => effect[0]), [
            "update", "invalidate", "notify", "notify-teachers", "registry-hook", "complete",
        ]);
        assert.deepEqual(world.effects.at(-2)[2], {
            contextVersion: 2, sessionId: 8, phaseId: null, startedPhaseId: null, endedPhaseId: null,
        });
    });

    it("broadcasts activity-finished to no service when its context cannot be built (#1376)", async () => {
        const world = fakeWorld({ 7: { status: 2, current_stage: 21, creator: 5 } }, {
            failOn: { buildContext: [7] },
        });
        const finisher = createActivityFinisher(world.dependencies);

        const result = await finisher.finishActivity(7);

        assert.equal(result.status, "finished");
        assert.deepEqual(world.effects.at(-2).slice(1), [
            "activity-finished", { sessionId: 7, phaseId: 21 }, { enabledServiceIds: [] },
        ], "the registry still closes the activity's room jobs");
        assert.equal(world.errors.length, 1);
    });

    it("finishes an already finished session again, as the teacher's route always did", async () => {
        const world = fakeWorld({ 9: { status: FINISHED, current_stage: null, creator: 5 } });
        const finisher = createActivityFinisher(world.dependencies);

        const result = await finisher.finishActivity(9);

        assert.equal(result.status, "finished");
        assert.equal(world.effects.filter(effect => effect[0] === "registry-hook").length, 1);
    });

    it("leaves a finished session alone with onlyIfOpen", async () => {
        const world = fakeWorld({ 9: { status: FINISHED, current_stage: null, creator: 5 } });
        const finisher = createActivityFinisher(world.dependencies);

        const result = await finisher.finishActivity(9, { onlyIfOpen: true });

        assert.deepEqual(result, { status: "not_updated", sessionId: 9 });
        assert.deepEqual(world.effects, []);
    });

    it("reports a missing session without any effect", async () => {
        const world = fakeWorld({});
        const finisher = createActivityFinisher(world.dependencies);

        assert.deepEqual(await finisher.finishActivity(404), { status: "not_found", sessionId: 404 });
        assert.deepEqual(world.effects, []);
    });

    it("still broadcasts activity-finished, with no services, when the design cannot be read", async () => {
        const world = fakeWorld({ 7: { status: 2, current_stage: 21, creator: 5 } }, {
            failOn: { readServices: [7] },
        });
        const finisher = createActivityFinisher(world.dependencies);

        const result = await finisher.finishActivity(7);

        assert.equal(result.status, "finished");
        assert.deepEqual(world.effects.at(-2)[3], { enabledServiceIds: [] });
        assert.equal(world.errors.length, 1);
    });

    it("never throws when the activity-finished dispatch fails", async () => {
        const world = fakeWorld({ 7: { status: 2, current_stage: 21, creator: 5 } }, {
            failOn: { registryHook: [7] },
        });
        const finisher = createActivityFinisher(world.dependencies);

        const result = await finisher.finishActivity(7);

        assert.equal(result.status, "finished");
        assert.equal(world.errors.length, 1);
        assert.match(String(world.errors[0][0]), /activity-finished/);
    });

    it("propagates a phase-ended failure after the session is finished, and keeps its finishing pending", async () => {
        const world = fakeWorld({ 7: { status: 2, current_stage: 21, creator: 5 } }, {
            failOn: { phaseHook: [7] },
        });
        const finisher = createActivityFinisher(world.dependencies);

        await assert.rejects(finisher.finishActivity(7), /phaseHook failed/);
        assert.deepEqual(world.effects.map(effect => effect[0]), ["update", "invalidate"]);
        assert.deepEqual(world.pending.get(7), { ended_phase_id: 21 });
    });

    it("runs after the session's pending hooks and events, a restart's among them (#1430)",
        async () => {
            const world = fakeWorld({ 7: { status: 2, current_stage: 21, creator: 5 } });
            const queue = createPhaseHookQueue();
            const finisher = createActivityFinisher({
                ...world.dependencies,
                enqueuePhaseHooks:   queue.enqueuePhaseHooks,
                enqueuePhaseNotices: queue.enqueuePhaseNotices,
            });
            // A restart's hook pair and its events, enqueued at its commit,
            // still running when the finish commits.
            let releaseHooks;
            let releaseNotice;
            queue.enqueuePhaseHooks(7, async () => {
                world.effects.push(["restart-hooks:start"]);
                await new Promise((resolve) => {
                    releaseHooks = resolve;
                });
                world.effects.push(["restart-hooks:end"]);
            });
            queue.enqueuePhaseNotices(7, async () => {
                await new Promise((resolve) => {
                    releaseNotice = resolve;
                });
                world.effects.push(["restart-notice"]);
            });

            const finishing = finisher.finishActivity(7);
            for (let turn = 0; turn < 5; turn += 1) {
                await nextTurn();
            }
            assert.deepEqual(world.effects.map(effect => effect[0]).sort(),
                ["restart-hooks:start", "update"], "only the session's update ran");

            releaseHooks();
            for (let turn = 0; turn < 5; turn += 1) {
                await nextTurn();
            }
            assert.deepEqual(world.effects.map(effect => effect[0]),
                ["update", "restart-hooks:start", "restart-hooks:end", "invalidate", "phase-hook"],
                "students are told after the restart's events");

            releaseNotice();
            const result = await finishing;
            assert.equal(result.status, "finished");
            assert.deepEqual(world.effects.map(effect => effect[0]), [
                "update", "restart-hooks:start", "restart-hooks:end", "invalidate", "phase-hook",
                "restart-notice", "notify", "notify-teachers", "registry-hook", "complete",
            ]);
            assert.equal(queue.pendingSessions(), 0);
        });

    it("tells the teacher room once, after an earlier phase event, with the end time (#1440)",
        async () => {
            const world = fakeWorld({ 7: { status: 2, current_stage: 21, creator: 5 } });
            const queue = createPhaseHookQueue();
            const finisher = createActivityFinisher({
                ...world.dependencies,
                enqueuePhaseHooks:   queue.enqueuePhaseHooks,
                enqueuePhaseNotices: queue.enqueuePhaseNotices,
            });
            // A phase start's events, enqueued at its commit, still waiting
            // when the finish commits.
            let releaseTransition;
            queue.enqueuePhaseNotices(7, async () => {
                await new Promise((resolve) => {
                    releaseTransition = resolve;
                });
                world.effects.push(["phase-transition-notice"]);
            });

            const finishing = finisher.finishActivity(7);
            for (let turn = 0; turn < 5; turn += 1) {
                await nextTurn();
            }
            assert.equal(world.effects.some(effect => effect[0] === "notify-teachers"), false,
                "the teachers wait for the phase event");

            releaseTransition();
            await finishing;
            const notices = world.effects.filter(effect => effect[0] === "notify-teachers");
            assert.deepEqual(notices, [
                ["notify-teachers", 7, { sessionId: 7, finishedAt: "2026-12-24T10:30:00.000Z" }],
            ]);
            const order = world.effects.map(effect => effect[0]);
            assert.ok(order.indexOf("phase-transition-notice") < order.indexOf("notify-teachers"));
        });

    it("sends a null end time for a session finished again without one", async () => {
        const world = fakeWorld({ 9: { status: FINISHED, current_stage: null, creator: 5 } });
        const finisher = createActivityFinisher(world.dependencies);

        await finisher.finishActivity(9);

        assert.deepEqual(world.effects.find(effect => effect[0] === "notify-teachers"),
            ["notify-teachers", 9, { sessionId: 9, finishedAt: null }]);
    });

    it("logs a failure of the teachers' notice and still completes the finish", async () => {
        const world = fakeWorld({ 7: { status: 2, current_stage: 21, creator: 5 } });
        const finisher = createActivityFinisher({
            ...world.dependencies,
            notifyTeachersFinished: () => {
                throw new Error("socket down");
            },
        });

        const result = await finisher.finishActivity(7);

        assert.equal(result.status, "finished");
        assert.equal(world.pending.size, 0);
        assert.equal(world.errors.length, 1);
        assert.match(String(world.errors[0][0]), /onActivityFinished/u);
    });

    it("propagates a failure of the students' notice in the queue, and keeps the finishing "
        + "pending", async () => {
        const world = fakeWorld({ 7: { status: 2, current_stage: 21, creator: 5 } });
        const finisher = createActivityFinisher({
            ...world.dependencies,
            notifyStudentsEnded: () => {
                throw new Error("socket down");
            },
        });

        await assert.rejects(finisher.finishActivity(7), /socket down/u);
        assert.deepEqual(world.pending.get(7), { ended_phase_id: 21 });
    });

    it("resumes a pending finishing with onlyIfOpen, ending the phase it recorded", async () => {
        const world = fakeWorld({ 7: { status: FINISHED, current_stage: null, creator: 5 } }, {
            pending: { 7: { ended_phase_id: 21 } },
        });
        const finisher = createActivityFinisher(world.dependencies);

        const result = await finisher.finishActivity(7, { onlyIfOpen: true });

        assert.deepEqual(result, { status: "finished", sessionId: 7, previousPhaseId: 21 });
        assert.deepEqual(world.effects.map(effect => effect[0]), [
            "invalidate", "phase-hook", "notify", "notify-teachers", "registry-hook", "complete",
        ]);
        assert.equal(world.effects[1][2].endedPhaseId, 21);
        assert.equal(world.pending.size, 0);
    });

    it("keeps the recorded phase when the teacher finishes a pending session again", async () => {
        const world = fakeWorld({ 7: { status: FINISHED, current_stage: null, creator: 5 } }, {
            pending: { 7: { ended_phase_id: 21 } },
        });
        const finisher = createActivityFinisher(world.dependencies);

        const result = await finisher.finishActivity("7");

        assert.deepEqual(result, { status: "finished", sessionId: 7, previousPhaseId: 21 });
        assert.equal(world.effects.find(effect => effect[0] === "phase-hook")[2].endedPhaseId, 21);
    });
});

describe("listOpenActivityIds", () => {
    it("lists the creator's sessions that are not finished, initiated ones included, and pending ones", async () => {
        const world = fakeWorld({
            3: { status: 2, current_stage: 1, creator: 5 },
            1: { status: 1, current_stage: null, creator: 5 },
            2: { status: FINISHED, current_stage: null, creator: 5 },
            4: { status: null, current_stage: null, creator: 5 },
            5: { status: FINISHED, current_stage: null, creator: 5 },
            6: { status: 2, current_stage: 1, creator: 99 },
        }, { pending: { 5: { ended_phase_id: null } } });
        const finisher = createActivityFinisher(world.dependencies);

        assert.deepEqual(await finisher.listOpenActivityIds(5), [1, 3, 4, 5]);
    });
});

describe("finishOpenActivitiesOf", () => {
    it("finishes every open session, one at a time, with all their effects", async () => {
        const world = fakeWorld({
            11: { status: 2, current_stage: 31, creator: 5 },
            12: { status: 1, current_stage: null, creator: 5 },
            13: { status: FINISHED, current_stage: null, creator: 5 },
            14: { status: 2, current_stage: 34, creator: 6 },
        });
        const finisher = createActivityFinisher(world.dependencies);

        const result = await finisher.finishOpenActivitiesOf(5);

        assert.deepEqual(result, { finished: [11, 12], skipped: [], failed: [] });
        assert.deepEqual(world.effects.map(effect => [effect[0], effect[1]]), [
            ["update", 11], ["invalidate", 11], ["phase-hook", "phase-ended"], ["notify", 11],
            ["notify-teachers", 11], ["registry-hook", "activity-finished"], ["complete", 11],
            ["update", 12], ["invalidate", 12], ["notify", 12], ["notify-teachers", 12],
            ["registry-hook", "activity-finished"], ["complete", 12],
        ]);
        assert.ok(world.effects
            .filter(effect => effect[0] === "update")
            .every(effect => effect[2] === "only-if-open"));
        assert.equal(world.rows.get(14).status, 2);
    });

    it("keeps going when one session fails, and reports it", async () => {
        const world = fakeWorld({
            11: { status: 2, current_stage: 31, creator: 5 },
            12: { status: 2, current_stage: 32, creator: 5 },
            13: { status: 1, current_stage: null, creator: 5 },
        }, { failOn: { invalidate: [12] } });
        const finisher = createActivityFinisher(world.dependencies);

        const result = await finisher.finishOpenActivitiesOf(5);

        assert.deepEqual(result, {
            finished: [11, 13],
            skipped:  [],
            failed:   [{ sessionId: 12, error: "finish_failed" }],
        });
        assert.deepEqual(world.effects.filter(effect => effect[0] === "notify"), [["notify", 11], ["notify", 13]]);
        assert.equal(world.errors.length, 1);
        assert.match(world.errors[0][0], /session 12 of user 5/);
    });

    it("finishes on a retry a session that failed after its update, with the phase it was on", async () => {
        const world = fakeWorld({
            11: { status: 2, current_stage: 31, creator: 5 },
            12: { status: 2, current_stage: 32, creator: 5 },
        }, { failOn: { invalidate: [12] } });
        const finisher = createActivityFinisher(world.dependencies);

        const first = await finisher.finishOpenActivitiesOf(5);
        assert.deepEqual(first.failed, [{ sessionId: 12, error: "finish_failed" }]);
        assert.equal(world.rows.get(12).status, FINISHED);
        assert.deepEqual(await finisher.listOpenActivityIds(5), [12]);

        // The cache is back.
        world.dependencies.invalidateStudentDescriptor = async (sessionId) => {
            world.effects.push(["invalidate", sessionId]);
        };
        const effectsBeforeRetry = world.effects.length;
        const retry = await createActivityFinisher(world.dependencies).finishOpenActivitiesOf(5);

        assert.deepEqual(retry, { finished: [12], skipped: [], failed: [] });
        assert.deepEqual(world.effects.slice(effectsBeforeRetry).map(effect => [effect[0], effect[1]]), [
            ["invalidate", 12], ["phase-hook", "phase-ended"], ["notify", 12],
            ["notify-teachers", 12], ["registry-hook", "activity-finished"], ["complete", 12],
        ]);
        assert.equal(world.effects.at(-5)[2].endedPhaseId, 32);
        assert.deepEqual(await finisher.finishOpenActivitiesOf(5), { finished: [], skipped: [], failed: [] });
    });

    it("skips a session finished between the listing and its update", async () => {
        const world = fakeWorld({
            11: { status: 2, current_stage: 31, creator: 5 },
            12: { status: 2, current_stage: 32, creator: 5 },
        });
        const finisher = createActivityFinisher({
            ...world.dependencies,
            // The teacher finishes 12 while 11 is being finished.
            notifyStudentsEnded: (sessionId) => {
                world.effects.push(["notify", sessionId]);
                if (sessionId === 11) {
                    world.rows.get(12).status = FINISHED;
                }
            },
        });

        const result = await finisher.finishOpenActivitiesOf(5);

        assert.deepEqual(result, { finished: [11], skipped: [12], failed: [] });
        assert.deepEqual(world.effects.filter(effect => effect[0] === "notify"), [["notify", 11]]);
    });

    it("is idempotent: a second call finds nothing to finish", async () => {
        const world = fakeWorld({
            11: { status: 2, current_stage: 31, creator: 5 },
            12: { status: 1, current_stage: null, creator: 5 },
        });
        const finisher = createActivityFinisher(world.dependencies);

        await finisher.finishOpenActivitiesOf(5);
        const effectsAfterFirstCall = world.effects.length;
        const second = await finisher.finishOpenActivitiesOf(5);

        assert.deepEqual(second, { finished: [], skipped: [], failed: [] });
        assert.equal(world.effects.length, effectsAfterFirstCall);
    });

    it("lets a failure of the listing itself propagate", async () => {
        const finisher = createActivityFinisher({
            query: async () => {
                throw new Error("database down");
            },
        });

        await assert.rejects(finisher.finishOpenActivitiesOf(5), /database down/);
    });
});
