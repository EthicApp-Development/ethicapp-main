import assert from "node:assert/strict";
import test from "node:test";
import { processCallback } from "../../controllers/external-services.js";
import {
    CALLBACK_DISCARD_REASON,
    callbackDiscardReason,
    discardedAdapterResult,
    isDiscardedAdapterResult,
} from "../external-service-callback-discards.js";
import { ExternalServicesRegistry } from "../external-services.service.js";
import { JOB_STATUS } from "../external-service-jobs.service.js";

// What a phase restart leaves behind for the AI services (epic #1414,
// #1419): callbacks of cancelled jobs, superseded item instances and closed
// rooms are stored without running their handlers, a job cancelled before
// its dispatch is not dispatched, nor is a job created after the restart for
// an item instance it superseded or a room it closed (#1430), and the
// restart's phase-ended closes only the room jobs of the rooms it closed.

const JOB_ID = "c1c2c3c4-0000-4000-8000-000000000001";
const RESULT_ID = "c1c2c3c4-0000-4000-8000-000000000002";

function quietly(run) {
    return async () => {
        const { info } = console;
        console.info = () => {};
        try {
            await run();
        } finally {
            console.info = info;
        }
    };
}

function makeRegistry({ job, jobsService = {}, roomJobsService = {} } = {}) {
    const calls = { discarded: [], claimed: 0, handled: 0, updated: [], references: [] };
    const registry = new ExternalServicesRegistry({
        jobsService: {
            createJob:              async () => ({ id: JOB_ID }),
            updateJobStatus:        async (id, status) => { calls.updated.push(status); return true; },
            readReplacedReferences: async (references) => {
                calls.references.push(references);
                return { itemInstanceSuperseded: false, chatRoomClosed: false };
            },
            createResult: async () => ({
                id: RESULT_ID, job_id: job ? JOB_ID : null, service_id: "svc-a", job,
            }),
            claimResult:   async (result) => { calls.claimed += 1; return result; },
            discardResult: async (result, adapterResult) => {
                calls.discarded.push(adapterResult);
                return { id: result.id };
            },
            updateResult: async () => {},
            ...jobsService,
        },
        roomJobsService: {
            closeRoomJobs:       async () => 0,
            hasOpenBoundRoomJob: async () => false,
            ...roomJobsService,
        },
        developmentAdapters:        true,
        importAdapter:              async () => ({ register: async () => {} }),
        aiServicePolicy:            { getCurrentPolicyVersion: async () => ({ id: 1, allowedServiceIds: [] }) },
        isAiAdditionsConfigured:    async () => false,
        callbackDestinationLookups: {
            loadPhaseState: async () => assert.fail("a discarded callback reads no phase state"),
        },
    });
    registry.initialized = true;
    registry.services.set("svc-a", { id: "svc-a", development: true, callbackAuth: null });
    registry.hookSubscribers.set("callback-received", [{
        serviceId: "svc-a",
        handler:   async () => { calls.handled += 1; },
    }]);
    registry.hookSubscribers.set("chat-message-received", [{
        serviceId: "svc-a",
        handler:   async () => { calls.handled += 1; return "ran"; },
    }]);
    return { registry, calls };
}

const hookJob = overrides => ({
    id:                     JOB_ID, kind:                   "hook", status:                 JOB_STATUS.DISPATCHED, sessionId:              1, phaseId:                2,
    itemInstanceSuperseded: false, chatRoomClosed:         false, ...overrides,
});

test("callbackDiscardReason: a cancelled job, a superseded item, a closed room, or none", () => {
    assert.equal(callbackDiscardReason(null), null);
    assert.equal(callbackDiscardReason(hookJob()), null);
    assert.equal(callbackDiscardReason(hookJob({ status:                 JOB_STATUS.CANCELLED,
        itemInstanceSuperseded: true })), "job-cancelled");
    assert.equal(callbackDiscardReason(hookJob({ itemInstanceSuperseded: true, chatRoomClosed: true })),
        "item-superseded");
    assert.equal(callbackDiscardReason(hookJob({ chatRoomClosed: true })), "room-closed");
    // A fresh read of the room the payload names counts too.
    assert.equal(callbackDiscardReason(hookJob(), { chatRoomClosed: true }), "room-closed");
    // A closed room job whose room is open is not discarded: it is refused.
    assert.equal(callbackDiscardReason(hookJob({ kind: "room", status: JOB_STATUS.CLOSED })), null);
    assert.deepEqual(Object.values(CALLBACK_DISCARD_REASON),
        ["job-cancelled", "item-superseded", "room-closed"]);
});

test("discardedAdapterResult and isDiscardedAdapterResult", () => {
    const discarded = discardedAdapterResult("callback-received", "room-closed");
    assert.deepEqual(discarded, { hook: "callback-received", status: "discarded", discarded: "room-closed" });
    assert.equal(isDiscardedAdapterResult(discarded), true);
    assert.deepEqual(discardedAdapterResult("callback-received", "job-cancelled", { status: "completed" })
        .outcome, { status: "completed" });
    for (const other of [null, undefined, { status: "completed" }, { status: "discarded" }]) {
        assert.equal(isDiscardedAdapterResult(other), false);
    }
});

test("a discarded callback is answered 202 like any accepted callback, and no handler runs", quietly(async () => {
    const { registry, calls } = makeRegistry({
        job: hookJob({ status: JOB_STATUS.CANCELLED }),
    });

    const { status, body } = await processCallback({
        serviceId:     "svc-a",
        eventType:     "result",
        correlationId: JOB_ID,
        eventId:       null,
        payload:       { feedback: "late" },
        auth:          null,
        registry,
    });

    assert.equal(status, 202);
    assert.deepEqual(body, {
        status: "accepted",
        result: {
            serviceId:         "svc-a",
            eventType:         "result",
            correlationId:     JOB_ID,
            eventId:           null,
            correlationStatus: "matched",
            resultId:          RESULT_ID,
            isDuplicate:       false,
            dispatched:        0,
        },
    });
    assert.equal(calls.handled, 0);
    assert.equal(calls.claimed, 0, "the result is consumed by the discard, not the claim");
    assert.deepEqual(calls.discarded,
        [{ hook: "callback-received", status: "discarded", discarded: "job-cancelled" }]);
    assert.deepEqual(calls.updated, [], "the job keeps its status");
}));

test("a discard that loses the consumption is a duplicate; a failed one answers 503", quietly(async () => {
    const lost = makeRegistry({
        job:         hookJob({ itemInstanceSuperseded: true }),
        jobsService: { discardResult: async () => null },
    });
    const duplicate = await lost.registry.dispatchServiceHook("callback-received", "svc-a",
        { correlationId: JOB_ID });
    assert.equal(duplicate.resultRecord.is_duplicate, true);

    const failing = makeRegistry({
        job:         hookJob({ itemInstanceSuperseded: true }),
        jobsService: { discardResult: async () => { throw new Error("down"); } },
    });
    const { error } = console;
    console.error = () => {};
    try {
        await assert.rejects(failing.registry.dispatchServiceHook("callback-received", "svc-a",
            { correlationId: JOB_ID }), { statusCode: 503 });
    } finally {
        console.error = error;
    }
}));

test("a hook job a restart cancelled before its dispatch is not dispatched", quietly(async () => {
    const { registry, calls } = makeRegistry({
        jobsService: { updateJobStatus: async () => false },
    });

    const [outcome] = await registry.dispatchHook("chat-message-received",
        { sessionId: 1, phaseId: 2, chatRoomId: 3 },
        { enabledServiceIds: ["svc-a"] });

    assert.equal(outcome.status, "fulfilled");
    assert.deepEqual(outcome.value, { discarded: "job-cancelled", jobId: JOB_ID });
    assert.equal(calls.handled, 0);
}));

test("a job created after a restart for a superseded item instance or a closed room is "
    + "cancelled and not dispatched (#1430)", quietly(async () => {
    for (const [replaced, reason] of [
        [{ itemInstanceSuperseded: true, chatRoomClosed: false }, "item-superseded"],
        [{ itemInstanceSuperseded: false, chatRoomClosed: true }, "room-closed"],
        [{ itemInstanceSuperseded: true, chatRoomClosed: true }, "item-superseded"],
    ]) {
        const { registry, calls } = makeRegistry({
            jobsService: {
                readReplacedReferences: async (references) => {
                    calls.references.push(references);
                    return replaced;
                },
            },
        });

        const [outcome] = await registry.dispatchHook("chat-message-received",
            { sessionId: 1, phaseId: 2, chatRoomId: 3, itemInstanceId: 4 },
            { enabledServiceIds: ["svc-a"] });

        assert.equal(outcome.status, "fulfilled");
        assert.deepEqual(outcome.value, { discarded: reason, jobId: JOB_ID }, reason);
        assert.deepEqual(calls.references, [{ itemInstanceId: 4, chatRoomId: 3 }]);
        assert.deepEqual(calls.updated, [JOB_STATUS.CANCELLED], "never marked dispatched");
        assert.equal(calls.handled, 0);
    }
}));

test("a job whose item instance and room are current is dispatched; one that names neither "
    + "reads nothing", quietly(async () => {
    const current = makeRegistry();
    const [outcome] = await current.registry.dispatchHook("chat-message-received",
        { sessionId: 1, phaseId: 2, chatRoomId: 3 }, { enabledServiceIds: ["svc-a"] });
    assert.equal(outcome.value, "ran");
    assert.deepEqual(current.calls.references, [{ itemInstanceId: null, chatRoomId: 3 }]);
    assert.deepEqual(current.calls.updated, [JOB_STATUS.DISPATCHED]);

    const none = makeRegistry();
    const [plain] = await none.registry.dispatchHook("chat-message-received",
        { sessionId: 1, phaseId: 2 }, { enabledServiceIds: ["svc-a"] });
    assert.equal(plain.value, "ran");
    assert.deepEqual(none.calls.references, []);
}));

test("a job is dispatched when its references cannot be read", quietly(async () => {
    const { error } = console;
    const logged = [];
    console.error = (...args) => logged.push(args);
    try {
        const { registry, calls } = makeRegistry({
            jobsService: {
                readReplacedReferences: async () => {
                    throw new Error("connection lost");
                },
            },
        });
        const [outcome] = await registry.dispatchHook("chat-message-received",
            { sessionId: 1, phaseId: 2, chatRoomId: 3 }, { enabledServiceIds: ["svc-a"] });
        assert.equal(outcome.value, "ran");
        assert.equal(calls.handled, 1);
        assert.equal(logged.length, 1);
    } finally {
        console.error = error;
    }
}));

test("the phase-ended of a restart closes only the room jobs of closed rooms", async () => {
    const closings = [];
    const { registry } = makeRegistry({
        roomJobsService: { closeRoomJobs: async options => { closings.push(options); return 0; } },
    });

    await registry.closeRoomJobsForHook("phase-ended", { sessionId: 1, phaseId: 2, reason: "restart" });
    await registry.closeRoomJobsForHook("phase-ended", { sessionId: 1, phaseId: 2, reason: "start" });
    await registry.closeRoomJobsForHook("phase-ended", { sessionId: 1, phaseId: 2 });
    await registry.closeRoomJobsForHook("activity-finished", { sessionId: 1, reason: "restart" });

    assert.deepEqual(closings, [
        { sessionId: 1, phaseId: 2, closedRoomsOnly: true },
        { sessionId: 1, phaseId: 2, closedRoomsOnly: false },
        { sessionId: 1, phaseId: 2, closedRoomsOnly: false },
        { sessionId: 1, phaseId: null, closedRoomsOnly: false },
    ]);
});
