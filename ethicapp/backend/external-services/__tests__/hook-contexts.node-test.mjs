import assert from "node:assert/strict";
import test from "node:test";
import {
    buildActivityFinishedContext,
    buildChatMessageReceivedContext,
    buildParticipantActivityContext,
    buildPhaseClockChangedContext,
    buildPhaseTransitionContext,
    buildReportBuildingContext,
    buildStudentResponseSubmittedContext,
    DISPATCH_CONTEXT_FIELDS,
    HOOK_CONTEXT_VERSION,
    HOOK_SOURCE_KIND,
    PHASE_TRANSITION_HOOKS,
    PHASE_TRANSITION_REASON,
    resolveContextItemKeys,
} from "../hook-contexts.js";
import { JOB_SOURCE_KIND } from "../../services/external-service-jobs.service.js";

const PHASE_KEY = "6f1c2a4e-8b3d-4c5e-9f70-1a2b3c4d5e6f";
const ITEM_KEY = "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
const OTHER_ITEM_KEY = "1b2c3d4e-5f6a-4b7c-9d8e-0f1a2b3c4d5e";

const session = { id: 11 };
const phase = { id: 22, number: 2, key: PHASE_KEY };

function itemInstanceRow(overrides = {}) {
    return {
        id:                "501",
        session_id:        11,
        phase_id:          22,
        item_key:          ITEM_KEY,
        position:          0,
        item_type:         "semantic-differential",
        definition_schema: "semantic-differential/v1",
        definition:        { q_text: "Should the company disclose?" },
        revision:          1,
        ...overrides,
    };
}

function responseRow(overrides = {}) {
    return {
        id:               "9001",
        item_instance_id: "501",
        user_id:          77,
        group_id:         301,
        response_schema:  "semantic-differential-response/v1",
        body:             { value: 4, justification: "Because it is fair." },
        item_revision:    1,
        iteration:        1,
        submitted_at:     new Date("2026-12-21T10:00:00Z"),
        ...overrides,
    };
}

function roomRow(overrides = {}) {
    return { id: "88", session_id: 11, phase_id: 22, group_id: 301, opened_at: new Date(), closed_at: null, ...overrides };
}

function messageRow(overrides = {}) {
    return {
        id:               "4242",
        chat_room_id:     "88",
        item_instance_id: null,
        user_id:          77,
        parent_id:        null,
        content:          "I disagree with the second point.",
        content_type:     "text/plain",
        created_at:       new Date(),
        ...overrides,
    };
}

// Every v2 context: version 2, none of the v1 fields, none of the fields the
// dispatch adds.
function assertV2(context) {
    assert.equal(context.contextVersion, HOOK_CONTEXT_VERSION);
    assert.equal(HOOK_CONTEXT_VERSION, 2);
    assert.equal(Object.hasOwn(context, "questionId"), false);
    assert.equal(Object.hasOwn(context, "designType"), false);
    for (const field of DISPATCH_CONTEXT_FIELDS) {
        assert.equal(Object.hasOwn(context, field), false, field);
    }
    assert.ok(Object.isFrozen(context));
}

test("HOOK_SOURCE_KIND: the source kinds external service jobs record", () => {
    assert.deepEqual(HOOK_SOURCE_KIND, JOB_SOURCE_KIND);
});

test("DISPATCH_CONTEXT_FIELDS: what the dispatch adds after the builders", () => {
    assert.deepEqual(DISPATCH_CONTEXT_FIELDS, [
        "serviceId", "jobId", "correlationId", "enabledServiceIds", "serviceConfiguration", "locale",
    ]);
});

// ─── student-response-submitted ──────────────────────────────────────────────

test("student-response-submitted: the response, its item instance and the phase", () => {
    const context = buildStudentResponseSubmittedContext({
        session, phase, itemInstance: itemInstanceRow(), response: responseRow(),
    });

    assertV2(context);
    assert.deepEqual(context, {
        contextVersion: 2,
        sessionId:      11,
        phaseId:        22,
        phaseKey:       PHASE_KEY,
        phaseNumber:    2,
        groupId:        301,
        userId:         77,
        responseId:     9001,
        itemInstanceId: 501,
        itemRevision:   1,
        itemKey:        ITEM_KEY,
        itemType:       "semantic-differential",
        responseSchema: "semantic-differential-response/v1",
        body:           { value: 4, justification: "Because it is fair." },
        iteration:      1,
        source:         { kind: "response", id: 9001 },
    });
});

test("student-response-submitted: an individual response has no group; the body is a copy", () => {
    const response = responseRow({ group_id: null, iteration: 3 });
    const context = buildStudentResponseSubmittedContext({
        session, phase, itemInstance: itemInstanceRow(), response,
    });

    assert.equal(context.groupId, null);
    assert.equal(context.iteration, 3);
    response.body.value = 1;
    assert.equal(context.body.value, 4);
});

test("student-response-submitted: carries the revision of the item answered (#1431)", () => {
    const context = buildStudentResponseSubmittedContext({
        session,
        phase,
        itemInstance: itemInstanceRow({ revision: 3 }),
        response:     responseRow({ item_revision: 2, iteration: 4 }),
    });

    // The stored response's revision, not the instance's current one: a
    // response to the previous revision still names it.
    assert.equal(context.itemRevision, 2);
    assert.equal(context.contextVersion, 2, "the field is additive");
});

test("student-response-submitted: refuses rows that do not belong together or are malformed", () => {
    const build = overrides => () => buildStudentResponseSubmittedContext({
        session,
        phase,
        itemInstance: itemInstanceRow(overrides.itemInstance),
        response:     responseRow(overrides.response),
    });

    assert.throws(build({ itemInstance: { phase_id: 23 } }), /another phase/u);
    assert.throws(build({ response: { item_instance_id: 502 } }), /another item instance/u);
    assert.throws(build({ response: { id: 0 } }), /responseId/u);
    assert.throws(build({ response: { user_id: null } }), /userId/u);
    assert.throws(build({ response: { iteration: -1 } }), /iteration/u);
    assert.throws(build({ response: { iteration: 0 } }), /iteration/u);
    assert.throws(build({ response: { iteration: 1.5 } }), /iteration/u);
    assert.throws(build({ response: { item_revision: undefined } }), /itemRevision/u);
    assert.throws(build({ response: { item_revision: 0 } }), /itemRevision/u);
    assert.throws(build({ response: { item_revision: "2" } }), /itemRevision/u);
    assert.throws(build({ response: { item_revision: 1.5 } }), /itemRevision/u);
    assert.throws(build({ response: { body: "4" } }), /body/u);
    assert.throws(build({ response: { response_schema: "semantic-differential/v1" } }), /responseSchema/u);
    assert.throws(build({ itemInstance: { item_key: ITEM_KEY.toUpperCase() } }), /itemKey/u);
    assert.throws(build({ itemInstance: { item_type: "semantic_differential" } }), /itemType/u);
    assert.throws(() => buildStudentResponseSubmittedContext({
        session, phase: { id: 22, number: 2 }, itemInstance: itemInstanceRow(), response: responseRow(),
    }), /phaseKey/u);
    assert.throws(() => buildStudentResponseSubmittedContext({
        session, phase: { ...phase, number: 0 }, itemInstance: itemInstanceRow(), response: responseRow(),
    }), /phaseNumber/u);
});

// ─── chat-message-received ───────────────────────────────────────────────────

test("chat-message-received: the message, its room and the phase's context items", () => {
    const context = buildChatMessageReceivedContext({
        session, phase, room: roomRow(), message: messageRow(), contextItemKeys: [ITEM_KEY],
    });

    assertV2(context);
    assert.deepEqual(context, {
        contextVersion:  2,
        sessionId:       11,
        phaseId:         22,
        phaseKey:        PHASE_KEY,
        phaseNumber:     2,
        groupId:         301,
        chatRoomId:      88,
        chatMessageId:   4242,
        userId:          77,
        parentId:        null,
        itemInstanceId:  null,
        content:         "I disagree with the second point.",
        contextItemKeys: [ITEM_KEY],
        source:          { kind: "chat_message", id: 4242 },
    });
});

test("chat-message-received: a reply about an item names its parent and item instance", () => {
    const context = buildChatMessageReceivedContext({
        session,
        phase,
        room:            roomRow(),
        message:         messageRow({ parent_id: "4241", item_instance_id: 501 }),
        contextItemKeys: [ITEM_KEY, OTHER_ITEM_KEY],
    });

    assert.equal(context.parentId, 4241);
    assert.equal(context.itemInstanceId, 501);
    assert.deepEqual(context.contextItemKeys, [ITEM_KEY, OTHER_ITEM_KEY]);
});

test("chat-message-received: refuses a room or message of elsewhere and malformed fields", () => {
    const build = ({ room = {}, message = {}, contextItemKeys = [ITEM_KEY] } = {}) => () =>
        buildChatMessageReceivedContext({
            session, phase, room: roomRow(room), message: messageRow(message), contextItemKeys,
        });

    assert.throws(build({ room: { session_id: 12 } }), /another session/u);
    assert.throws(build({ room: { phase_id: 23 } }), /another phase/u);
    assert.throws(build({ message: { chat_room_id: 89 } }), /another room/u);
    assert.throws(build({ message: { id: null } }), /chatMessageId/u);
    assert.throws(build({ message: { content: null } }), /content/u);
    assert.throws(build({ contextItemKeys: null }), /contextItemKeys/u);
    assert.throws(build({ contextItemKeys: ["item-1"] }), /contextItemKeys/u);
    assert.throws(build({ contextItemKeys: [ITEM_KEY, ITEM_KEY] }), /more than once/u);
});

// ─── participant-activity ────────────────────────────────────────────────────

test("participant-activity: the room replaces the question, with no text", () => {
    const context = buildParticipantActivityContext({
        session,
        room:       roomRow(),
        userId:     77,
        kind:       "composing",
        receivedAt: Date.UTC(2026, 11, 21, 10, 0, 0),
    });

    assertV2(context);
    assert.deepEqual(context, {
        contextVersion: 2,
        kind:           "composing",
        sessionId:      11,
        phaseId:        22,
        groupId:        301,
        chatRoomId:     88,
        userId:         77,
        receivedAt:     "2026-12-21T10:00:00.000Z",
        ttlSeconds:     30,
    });
});

test("participant-activity: refuses invalid kinds, times, ttl and rooms of another session", () => {
    const build = overrides => () => buildParticipantActivityContext({
        session,
        room:       roomRow(),
        userId:     77,
        kind:       "stopped",
        receivedAt: "2026-12-21T10:00:00Z",
        ...overrides,
    });

    assert.equal(build({ ttlSeconds: 120 })().ttlSeconds, 120);
    assert.throws(build({ kind: "typing" }), /kind/u);
    assert.throws(build({ receivedAt: "yesterday" }), /received/u);
    assert.throws(build({ receivedAt: undefined }), /received/u);
    assert.throws(build({ ttlSeconds: 0 }), /ttlSeconds/u);
    assert.throws(build({ ttlSeconds: 121 }), /ttlSeconds/u);
    assert.throws(build({ userId: undefined }), /userId/u);
    assert.throws(build({ room: roomRow({ session_id: 12 }) }), /another session/u);
});

// ─── report-building ─────────────────────────────────────────────────────────

test("report-building: the responses report names its item type", () => {
    const rows = [{ responseId: 9001 }];
    const context = buildReportBuildingContext({
        session, reportType: "responses", itemType: "semantic-differential", rows,
    });

    assertV2(context);
    assert.deepEqual(context, {
        contextVersion: 2,
        reportType:     "responses",
        sessionId:      11,
        itemType:       "semantic-differential",
        rows:           [{ responseId: 9001 }],
    });
    assert.notEqual(context.rows, rows);
});

test("report-building: the chat transcript names no item type", () => {
    const context = buildReportBuildingContext({
        session, reportType: "chat_transcript", rows: [{ messageId: 4242 }],
    });

    assertV2(context);
    assert.equal(context.itemType, null);
    assert.throws(() => buildReportBuildingContext({
        session, reportType: "chat_transcript", itemType: "semantic-differential", rows: [],
    }), /names no itemType/u);
    assert.throws(() => buildReportBuildingContext({
        session, reportType: "responses", rows: [],
    }), /itemType/u);
    assert.throws(() => buildReportBuildingContext({
        session, reportType: "responses", itemType: "semantic-differential",
    }), /rows/u);
    assert.throws(() => buildReportBuildingContext({ session, reportType: "", rows: [] }), /reportType/u);
});

// ─── Phase hooks ─────────────────────────────────────────────────────────────

test("phase transitions: phase-started, activity-started and phase-ended", () => {
    const previous = { id: 21, number: 1, key: "2c3d4e5f-6a7b-4c8d-ae9f-0a1b2c3d4e5f" };

    const started = buildPhaseTransitionContext("phase-started", {
        session, phase, startedPhase: phase, endedPhase: previous, contextItemKeys: [ITEM_KEY],
    });
    assertV2(started);
    assert.deepEqual(started, {
        contextVersion:  2,
        sessionId:       11,
        phaseId:         22,
        phaseKey:        PHASE_KEY,
        phaseNumber:     2,
        startedPhaseId:  22,
        endedPhaseId:    21,
        reason:          "start",
        contextItemKeys: [ITEM_KEY],
    });

    const activityStarted = buildPhaseTransitionContext("activity-started", {
        session, phase, startedPhase: phase, contextItemKeys: [ITEM_KEY],
    });
    assertV2(activityStarted);
    assert.equal(activityStarted.endedPhaseId, null);
    assert.equal(activityStarted.reason, "start");

    const ended = buildPhaseTransitionContext("phase-ended", {
        session, phase: previous, startedPhase: phase, endedPhase: previous, contextItemKeys: [],
    });
    assertV2(ended);
    assert.deepEqual(
        [ended.phaseId, ended.phaseNumber, ended.startedPhaseId, ended.endedPhaseId, ended.reason],
        [21, 1, 22, 21, "start"]
    );
    assert.deepEqual(PHASE_TRANSITION_HOOKS, ["phase-started", "phase-ended", "activity-started"]);
});

test("phase transitions: refuses another hook or a phase the hook is not about", () => {
    assert.throws(() => buildPhaseTransitionContext("phase-clock-changed", {
        session, phase, startedPhase: phase, contextItemKeys: [],
    }), /not a phase transition hook/u);
    assert.throws(() => buildPhaseTransitionContext("phase-started", {
        session, phase, startedPhase: { id: 23 }, contextItemKeys: [],
    }), /not the phase it is about/u);
    assert.throws(() => buildPhaseTransitionContext("phase-ended", {
        session, phase, startedPhase: phase, contextItemKeys: [],
    }), /not the phase it is about/u);
});

test("phase transitions: a restart ends and starts the same phase (epic #1414)", () => {
    const restart = { session, phase, startedPhase:    phase, endedPhase:      phase,
        contextItemKeys: [ITEM_KEY], reason:          "restart" };

    const ended = buildPhaseTransitionContext("phase-ended", restart);
    const started = buildPhaseTransitionContext("phase-started", restart);

    for (const context of [ended, started]) {
        assertV2(context);
        assert.deepEqual(context, {
            contextVersion:  2,
            sessionId:       11,
            phaseId:         22,
            phaseKey:        PHASE_KEY,
            phaseNumber:     2,
            startedPhaseId:  22,
            endedPhaseId:    22,
            reason:          "restart",
            contextItemKeys: [ITEM_KEY],
        });
    }
    assert.deepEqual(PHASE_TRANSITION_REASON, { START: "start", RESTART: "restart" });
});

test("phase transitions: refuses an unknown reason, and a restart of two phases or of the activity", () => {
    const previous = { id: 21, number: 1, key: "2c3d4e5f-6a7b-4c8d-ae9f-0a1b2c3d4e5f" };

    for (const reason of ["resume", "", null, 1]) {
        assert.throws(() => buildPhaseTransitionContext("phase-started", {
            session, phase, startedPhase: phase, contextItemKeys: [], reason,
        }), /needs a reason among start, restart/u, String(reason));
    }
    assert.throws(() => buildPhaseTransitionContext("phase-started", {
        session, phase, startedPhase:    phase, endedPhase:      previous, contextItemKeys: [],
        reason:          "restart",
    }), /ends and starts the same phase/u);
    assert.throws(() => buildPhaseTransitionContext("phase-ended", {
        session, phase, startedPhase:    null, endedPhase:      phase, contextItemKeys: [],
        reason:          "restart",
    }), /ends and starts the same phase/u);
    assert.throws(() => buildPhaseTransitionContext("activity-started", {
        session, phase, startedPhase:    phase, endedPhase:      phase, contextItemKeys: [],
        reason:          "restart",
    }), /never a restart/u);
});

test("phase-clock-changed: the phase whose deadline moved", () => {
    const context = buildPhaseClockChangedContext({ session, phase });

    assertV2(context);
    assert.deepEqual(context, {
        contextVersion: 2, sessionId: 11, phaseId: 22, phaseKey: PHASE_KEY, phaseNumber: 2,
    });
});

test("activity-finished: the last active phase, or none", () => {
    const finished = buildActivityFinishedContext({ session, endedPhase: phase });
    assertV2(finished);
    assert.deepEqual(finished, {
        contextVersion: 2,
        sessionId:      11,
        phaseId:        22,
        phaseKey:       PHASE_KEY,
        phaseNumber:    2,
        startedPhaseId: null,
        endedPhaseId:   22,
    });

    const early = buildActivityFinishedContext({ session });
    assertV2(early);
    assert.deepEqual(early, {
        contextVersion: 2,
        sessionId:      11,
        phaseId:        null,
        phaseKey:       null,
        phaseNumber:    null,
        startedPhaseId: null,
        endedPhaseId:   null,
    });
    assert.throws(() => buildActivityFinishedContext({ session: { id: "x" } }), /sessionId/u);
});

// ─── contextItemKeys ─────────────────────────────────────────────────────────

test("resolveContextItemKeys: the chosen items, or every item of the phase", () => {
    const items = [{ key: ITEM_KEY }, { key: OTHER_ITEM_KEY }];

    assert.deepEqual(resolveContextItemKeys({
        items, externalServices: { contextItemKeys: [OTHER_ITEM_KEY] },
    }), [OTHER_ITEM_KEY]);
    assert.deepEqual(resolveContextItemKeys({ items, externalServices: { contextItemKeys: [] } }),
        [ITEM_KEY, OTHER_ITEM_KEY]);
    assert.deepEqual(resolveContextItemKeys({ items }), [ITEM_KEY, OTHER_ITEM_KEY]);
    assert.deepEqual(resolveContextItemKeys({ items: [] }), []);
    assert.throws(() => resolveContextItemKeys(null), /designPhase/u);
});
