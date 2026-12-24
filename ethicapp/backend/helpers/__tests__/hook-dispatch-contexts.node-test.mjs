// The v2 hook contexts the running code dispatches (#1376): the phase's key
// and context items come from the activity's design snapshot, by
// `stages.number` (snapshot.phases[number - 1]).
import assert from "node:assert/strict";
import test from "node:test";

import {
    activityFinishedContext,
    chatMessageHookContext,
    loadHookPhase,
    phaseHookContext,
    PHASE_HOOKS,
    studentResponseHookContext,
} from "../hook-dispatch-contexts.js";
import { designV2, itemKey, phaseKey } from "./design-v2-analysis-fixtures.mjs";

const DESIGN = Object.freeze(designV2([
    { questions: ["Warm-up."] },
    { questions: ["First?", "Second?"] },
]));

// getActivityDesignByPhaseId(): phase 22 is the second phase of session 11.
function locatePhase(design = DESIGN) {
    const calls = [];
    const locate = async phaseId => {
        calls.push(phaseId);
        return phaseId === 22 ? { sessionId: 11, number: 2, design } : null;
    };
    return { calls, locate };
}

test("loadHookPhase: the phase's session, number and snapshot key", async () => {
    const { locate, calls } = locatePhase();

    const loaded = await loadHookPhase(22, { locatePhase: locate });

    assert.deepEqual(calls, [22]);
    assert.deepEqual(loaded.session, { id: 11 });
    assert.deepEqual(loaded.phase, { id: 22, number: 2, key: phaseKey(2) });
    assert.equal(loaded.designPhase, DESIGN.phases[1]);
    await assert.rejects(loadHookPhase(23, { locatePhase: locate }), TypeError);
    await assert.rejects(loadHookPhase(22, {
        locatePhase: async () => ({ sessionId: 11, number: 5, design: DESIGN }),
    }), TypeError, "a number the snapshot has no phase for");
});

test("phaseHookContext: transitions carry the phase key and its context items", async () => {
    const { locate } = locatePhase();

    const started = await phaseHookContext("phase-started",
        { sessionId: 11, phaseId: 22, startedPhaseId: 22, endedPhaseId: 21 },
        { locatePhase: locate });
    const ended = await phaseHookContext("phase-ended",
        { phaseId: 22, startedPhaseId: null, endedPhaseId: 22 }, { locatePhase: locate });
    const clock = await phaseHookContext("phase-clock-changed", { phaseId: 22 },
        { locatePhase: locate });

    assert.deepEqual({ ...started }, {
        contextVersion:  2,
        sessionId:       11,
        phaseId:         22,
        phaseKey:        phaseKey(2),
        phaseNumber:     2,
        startedPhaseId:  22,
        endedPhaseId:    21,
        reason:          "start",
        contextItemKeys: [itemKey(2, 1), itemKey(2, 2)],
    });
    assert.equal(ended.endedPhaseId, 22);
    assert.equal(ended.startedPhaseId, null);
    assert.equal(ended.reason, "start");
    assert.deepEqual({ ...clock }, {
        contextVersion: 2, sessionId: 11, phaseId: 22, phaseKey: phaseKey(2), phaseNumber: 2,
    });
    assert.deepEqual(PHASE_HOOKS,
        ["phase-started", "phase-ended", "activity-started", "phase-clock-changed"]);
    await assert.rejects(phaseHookContext("chat-message-received", { phaseId: 22 },
        { locatePhase: locate }), TypeError);
});

test("phaseHookContext: a restart's phase-ended and phase-started name the same phase (epic #1414)", async () => {
    const { locate } = locatePhase();
    const ids = { sessionId: 11, phaseId: 22, startedPhaseId: 22, endedPhaseId: 22, reason: "restart" };

    const ended = await phaseHookContext("phase-ended", ids, { locatePhase: locate });
    const started = await phaseHookContext("phase-started", ids, { locatePhase: locate });

    for (const context of [ended, started]) {
        assert.equal(context.contextVersion, 2);
        assert.deepEqual(
            [context.phaseId, context.startedPhaseId, context.endedPhaseId, context.reason],
            [22, 22, 22, "restart"]
        );
    }
    // A null reason is an ordinary start; an unknown one is refused.
    const nullReason = await phaseHookContext("phase-started",
        { phaseId: 22, startedPhaseId: 22, reason: null }, { locatePhase: locate });
    assert.equal(nullReason.reason, "start");
    await assert.rejects(phaseHookContext("phase-started",
        { phaseId: 22, startedPhaseId: 22, reason: "resume" }, { locatePhase: locate }), TypeError);
    // phase-clock-changed carries no reason.
    const clock = await phaseHookContext("phase-clock-changed", { phaseId: 22, reason: "restart" },
        { locatePhase: locate });
    assert.equal(Object.hasOwn(clock, "reason"), false);
});

test("phaseHookContext: a phase's contextItemKeys choose its context items", async () => {
    const design = designV2([{ questions: ["Warm-up."] }, { questions: ["First?", "Second?"] }]);
    design.phases[1].externalServices = { contextItemKeys: [itemKey(2, 2)] };
    const { locate } = locatePhase(design);

    const context = await phaseHookContext("phase-started",
        { phaseId: 22, startedPhaseId: 22, endedPhaseId: null }, { locatePhase: locate });

    assert.deepEqual(context.contextItemKeys, [itemKey(2, 2)]);
});

test("phaseHookContext: a snapshot without phase keys (a v1 live design) builds no context", async () => {
    const legacy = { type: "semantic_differential", phases: [{}, { questions: [] }] };
    const { locate } = locatePhase(legacy);

    await assert.rejects(phaseHookContext("phase-ended",
        { phaseId: 22, endedPhaseId: 22 }, { locatePhase: locate }), /phaseKey/u);
});

test("activityFinishedContext: the last active phase, or none", async () => {
    const { locate } = locatePhase();

    const ended = await activityFinishedContext({ sessionId: 11, endedPhaseId: 22 },
        { locatePhase: locate });
    const none = await activityFinishedContext({ sessionId: 11, endedPhaseId: null });

    assert.deepEqual([ended.phaseId, ended.phaseKey, ended.endedPhaseId, ended.startedPhaseId],
        [22, phaseKey(2), 22, null]);
    assert.deepEqual([none.sessionId, none.phaseId, none.phaseKey], [11, null, null]);
    await assert.rejects(activityFinishedContext({ sessionId: 12, endedPhaseId: 22 },
        { locatePhase: locate }), TypeError, "a phase of another session");
});

test("studentResponseHookContext: the stored response and its item instance", async () => {
    const { locate } = locatePhase();

    const context = await studentResponseHookContext({
        phaseId:      22,
        itemInstance: {
            id: 501, phaseId: 22, itemKey: itemKey(2, 1), itemType: "semantic-differential",
        },
        response: {
            id:             9001,
            itemInstanceId: 501,
            userId:         77,
            groupId:        null,
            responseSchema: "semantic-differential-response/v1",
            body:           { value: 4, justification: "Because." },
            itemRevision:   2,
            iteration:      2,
        },
    }, { locatePhase: locate });

    assert.deepEqual({ ...context }, {
        contextVersion: 2,
        sessionId:      11,
        phaseId:        22,
        phaseKey:       phaseKey(2),
        phaseNumber:    2,
        groupId:        null,
        userId:         77,
        responseId:     9001,
        itemInstanceId: 501,
        // The stored response's revision (#1431).
        itemRevision:   2,
        itemKey:        itemKey(2, 1),
        itemType:       "semantic-differential",
        responseSchema: "semantic-differential-response/v1",
        body:           { value: 4, justification: "Because." },
        iteration:      2,
        source:         { kind: "response", id: 9001 },
    });
    assert.equal(Object.hasOwn(context, "questionId"), false);
    assert.equal(Object.hasOwn(context, "designType"), false);
});

test("chatMessageHookContext: the saved message, its room and the phase's context items", async () => {
    const { locate } = locatePhase();
    const room = { chatRoomId: 88, sessionId: 11, phaseId: 22, groupId: 301 };
    const message = {
        id:               4242,
        chat_room_id:     88,
        user_id:          77,
        parent_id:        null,
        item_instance_id: null,
        content:          "I disagree.",
        content_type:     "text/plain",
    };

    const context = await chatMessageHookContext({ room, message }, { locatePhase: locate });

    assert.deepEqual({ ...context }, {
        contextVersion:  2,
        sessionId:       11,
        phaseId:         22,
        phaseKey:        phaseKey(2),
        phaseNumber:     2,
        groupId:         301,
        chatRoomId:      88,
        chatMessageId:   4242,
        userId:          77,
        parentId:        null,
        itemInstanceId:  null,
        content:         "I disagree.",
        contextItemKeys: [itemKey(2, 1), itemKey(2, 2)],
        source:          { kind: "chat_message", id: 4242 },
    });
    // An agent's message has no user: it dispatches no hook.
    await assert.rejects(chatMessageHookContext({
        room, message: { ...message, user_id: null, external_agent_id: 3 },
    }, { locatePhase: locate }), /userId/u);
    await assert.rejects(chatMessageHookContext({
        room: { ...room, sessionId: 12 }, message,
    }, { locatePhase: locate }), /another session/u);
});
