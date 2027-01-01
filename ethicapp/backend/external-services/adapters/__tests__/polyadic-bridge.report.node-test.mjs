// The Polyadic bridge's report-building contribution to the chat transcript
// (epic #620, #949), validated against the real contract.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import test from "node:test";

import {
    AGENT_TRIGGER,
    buildChatTranscriptContribution,
    contributeToReport,
    register,
    REPORT_COLUMNS,
    unpublishedEvaluations,
} from "../polyadic-bridge.adapter.js";
import { validateReportContribution } from "../../../services/external-service-report-contributions.js";

const SERVICE_ID = "polyadic-devils-advocate";
const SESSION_ID = 11;
const ROOM = "ethicapp-r301";

const manifest = JSON.parse(await fs.readFile(new URL("../../manifest.json", import.meta.url), "utf8"));
const COLUMN_PREFIX = manifest.services.find(service => service.id === SERVICE_ID).report.columnPrefix;

// A result as the reader returns it, for a callback the handler completed.
function callbackResult({
    id,
    evaluations,
    publishedMessages,
    source = null,
    hookName = "phase-started",
    phaseId = 22,
    groupId = 301,
    chatRoomId = 88,
    room = ROOM,
    receivedAt = "2026-11-02T10:00:00.000Z",
}) {
    return {
        id,
        jobId:          id + 1000,
        hookName,
        status:         "completed",
        phaseId,
        itemInstanceId: null,
        chatRoomId,
        groupId,
        userId:         null,
        source,
        rawPayload:     { room, evaluations },
        adapterResult:  {
            serviceId: SERVICE_ID,
            hook:      "callback-received",
            status:    "completed",
            payload:   {
                room,
                evaluationsReceived: evaluations.length,
                messagesPublished:   publishedMessages.length,
                publishedMessages,
            },
        },
        receivedAt,
    };
}

function studentRow(messageId, time) {
    return {
        messageId,
        chatRoomId:              88,
        phaseId:                 22,
        itemInstanceId:          null,
        groupId:                 301,
        userId:                  41,
        externalServiceId:       null,
        externalServiceResultId: null,
        time,
    };
}

function agentRow(messageId, resultId, time) {
    return {
        messageId,
        chatRoomId:              88,
        phaseId:                 22,
        itemInstanceId:          null,
        groupId:                 301,
        userId:                  null,
        externalServiceId:       SERVICE_ID,
        externalServiceResultId: resultId,
        time,
    };
}

function contextOf(rows) {
    return { reportType: "chat_transcript", serviceId: SERVICE_ID, sessionId: SESSION_ID, rows };
}

function validate(contribution, rows) {
    return validateReportContribution(contribution, {
        reportType:   "chat_transcript",
        rowKeys:      new Map(rows.map(row => [String(row.messageId), row.messageId])),
        columnPrefix: COLUMN_PREFIX,
    });
}

function valuesByRow(contribution) {
    return new Map(contribution.values.map(entry => [entry.rowKey, entry.values]));
}

test("the manifest subscribes the bridge to report-building with its column prefix", async () => {
    const entry = manifest.services.find(service => service.id === SERVICE_ID);
    assert.ok(entry.hooks.includes("report-building"));
    assert.deepEqual(entry.report, { columnPrefix: "polyadic_" });

    const handlers = new Map();
    await register({
        service:                 { id: SERVICE_ID },
        subscribe:               (hookName, handler) => handlers.set(hookName, handler),
        publishGroupChatMessage: async () => null,
    });
    assert.equal(handlers.get("report-building"), contributeToReport);
});

test("published messages get the agent, the trigger and visible_to_students", () => {
    const rows = [
        studentRow(501, "2026-11-02T09:59:00.000Z"),
        agentRow(601, 90, "2026-11-02T10:00:01.000Z"),
        agentRow(602, 90, "2026-11-02T10:00:02.000Z"),
    ];
    const results = [callbackResult({
        id:          90,
        evaluations: [
            { agente: "ConversationGuide", respuesta: "Welcome." },
            { agente: "Orientador", respuesta: "Think about the stakeholders." },
        ],
        publishedMessages: [
            { messageId: 601, agentName: "ConversationGuide" },
            { messageId: 602, agentName: "Orientador" },
        ],
    })];

    const contribution = buildChatTranscriptContribution(contextOf(rows), results);
    const byRow = valuesByRow(contribution);

    assert.deepEqual(contribution.columns.map(column => column.id), [
        REPORT_COLUMNS.AGENT_NAME,
        REPORT_COLUMNS.TRIGGER,
        REPORT_COLUMNS.IN_REPLY_TO,
        REPORT_COLUMNS.VISIBLE_TO_STUDENTS,
    ]);
    assert.equal(byRow.has(501), false, "student rows get no values");
    assert.deepEqual(byRow.get(601), {
        polyadic_agent_name:                "ConversationGuide",
        polyadic_agent_trigger:             AGENT_TRIGGER.UNKNOWN,
        polyadic_agent_in_reply_to:         null,
        polyadic_agent_visible_to_students: true,
    });
    assert.equal(byRow.get(602).polyadic_agent_name, "Orientador");
    assert.deepEqual(contribution.rows, []);
    assert.equal(validate(contribution, rows).valid, true);
});

test("unpublished evaluations become rows at the result's time, not visible to students", () => {
    const rows = [
        studentRow(501, "2026-11-02T09:59:00.000Z"),
        agentRow(601, 90, "2026-11-02T10:00:01.000Z"),
    ];
    const results = [callbackResult({
        id:          90,
        evaluations: [
            { agente: "Analista", respuesta: "The group agrees too fast.", mensajes_evaluados: ["Ana: ok"] },
            { agente: "ConversationGuide", respuesta: "What would change your mind?" },
            { agente: "Moderador", respuesta: "   " },
        ],
        publishedMessages: [{ messageId: 601, agentName: "ConversationGuide" }],
        source:            { kind: "chat_message", id: 501 },
        hookName:          "chat-message-received",
    })];

    const contribution = buildChatTranscriptContribution(contextOf(rows), results);

    assert.deepEqual(contribution.rows, [{
        phaseId:    22,
        groupId:    301,
        time:       "2026-11-02T10:00:00.000Z",
        message:    "The group agrees too fast.",
        authorName: "Analista",
        values:     {
            polyadic_agent_name:                "Analista",
            polyadic_agent_trigger:             AGENT_TRIGGER.REACTIVE,
            polyadic_agent_in_reply_to:         501,
            polyadic_agent_visible_to_students: false,
        },
    }]);
    assert.doesNotMatch(JSON.stringify(contribution), /Ana: ok/, "mensajes_evaluados is not exported");
    assert.equal(validate(contribution, rows).valid, true);
});

test("a published evaluation is not added again as a row", () => {
    const rows = [agentRow(601, 90, "2026-11-02T10:00:01.000Z"), agentRow(602, 90, "2026-11-02T10:00:02.000Z")];
    const results = [callbackResult({
        id:          90,
        evaluations: [
            { agente: "ConversationGuide", respuesta: "First." },
            { agente: "conversationguide", respuesta: "Second." },
        ],
        publishedMessages: [
            { messageId: 601, agentName: "ConversationGuide" },
            { messageId: 602, agentName: "conversationguide" },
        ],
    })];

    const contribution = buildChatTranscriptContribution(contextOf(rows), results);

    assert.deepEqual(contribution.rows, []);
    assert.equal(contribution.values.length, 2);
    assert.equal(validate(contribution, rows).valid, true);
});

test("a chat agent's evaluation whose publication failed is a row, not visible to students", () => {
    assert.deepEqual(unpublishedEvaluations(
        [
            { agente: "ConversationGuide", respuesta: "Lost." },
            { agente: "Orientador", respuesta: "Shown." },
        ],
        [{ messageId: 602, agentName: "Orientador" }]
    ), [{ index: 0, agentName: "ConversationGuide", content: "Lost." }]);
});

test("legacy messages without a result link, and results without published messages, add nothing", () => {
    const rows = [studentRow(501, "2026-11-02T09:59:00.000Z"), agentRow(601, null, "2026-11-02T10:00:01.000Z")];
    const legacy = callbackResult({
        id:                80,
        evaluations:       [{ agente: "Analista", respuesta: "Before #947." }],
        publishedMessages: [],
    });
    // Before #947 the handler's payload listed no published messages.
    delete legacy.adapterResult.payload.publishedMessages;

    const contribution = buildChatTranscriptContribution(contextOf(rows), [legacy]);

    assert.deepEqual(contribution.values, []);
    assert.deepEqual(contribution.rows, []);
    assert.equal(contribution.columns.length, 4);
    assert.equal(validate(contribution, rows).valid, true);
});

test("a failed callback adds nothing", () => {
    const failed = callbackResult({
        id:                81,
        evaluations:       [{ agente: "Analista", respuesta: "Refused." }],
        publishedMessages: [],
    });
    failed.adapterResult.status = "failed";

    const contribution = buildChatTranscriptContribution(contextOf([]), [failed]);
    assert.deepEqual(contribution.rows, []);
});

test("only a message-correlated result is reactive and names the message it answered", () => {
    const rows = [
        studentRow(501, "2026-11-02T09:59:00.000Z"),
        agentRow(601, 90, "2026-11-02T10:00:01.000Z"),
        agentRow(602, 91, "2026-11-02T10:05:01.000Z"),
        agentRow(603, 92, "2026-11-02T10:06:01.000Z"),
    ];
    const results = [
        // Correlated with the student message's chat-message-received job.
        callbackResult({
            id:                90,
            hookName:          "chat-message-received",
            source:            { kind: "chat_message", id: 501 },
            evaluations:       [{ agente: "ConversationGuide", respuesta: "Reply." }],
            publishedMessages: [{ messageId: 601, agentName: "ConversationGuide" }],
        }),
        // Correlated with the room job: proactive or a window-event reply.
        callbackResult({
            id:                91,
            hookName:          "phase-started",
            evaluations:       [{ agente: "ConversationGuide", respuesta: "Five minutes left." }],
            publishedMessages: [{ messageId: 602, agentName: "ConversationGuide" }],
        }),
        // A room job created when a chat message found no room: its hook is
        // chat-message-received, but it records no source.
        callbackResult({
            id:                92,
            hookName:          "chat-message-received",
            evaluations:       [{ agente: "ConversationGuide", respuesta: "Hello." }],
            publishedMessages: [{ messageId: 603, agentName: "ConversationGuide" }],
        }),
    ];

    const byRow = valuesByRow(buildChatTranscriptContribution(contextOf(rows), results));

    assert.equal(byRow.get(601).polyadic_agent_trigger, AGENT_TRIGGER.REACTIVE);
    assert.equal(byRow.get(601).polyadic_agent_in_reply_to, 501);
    assert.equal(byRow.get(602).polyadic_agent_trigger, AGENT_TRIGGER.UNKNOWN);
    assert.equal(byRow.get(602).polyadic_agent_in_reply_to, null);
    assert.equal(byRow.get(603).polyadic_agent_trigger, AGENT_TRIGGER.UNKNOWN);
    assert.equal(byRow.get(603).polyadic_agent_in_reply_to, null);
});

// A result's placement comes from its job (#1376): the room name is opaque
// and never parsed for a session, phase or group.
test("a result without a phase or group adds no rows, whatever room its payload names", () => {
    const uncorrelated = callbackResult({
        id:                93,
        hookName:          null,
        phaseId:           null,
        groupId:           null,
        chatRoomId:        null,
        evaluations:       [{ agente: "Analista", respuesta: "Quiet room." }],
        publishedMessages: [],
    });
    uncorrelated.jobId = null;
    const placed = callbackResult({
        id:                94,
        hookName:          null,
        phaseId:           22,
        groupId:           302,
        room:              "ethicapp-r999",
        evaluations:       [{ agente: "Analista", respuesta: "From its job." }],
        publishedMessages: [],
    });

    const contribution = buildChatTranscriptContribution(contextOf([]), [uncorrelated, placed]);

    assert.deepEqual(contribution.rows.map(row => [row.phaseId, row.groupId, row.message]), [
        [22, 302, "From its job."],
    ]);
    assert.equal(validate(contribution, []).valid, true);
});

test("an over-long evaluation is cut to the contract's limit", () => {
    const results = [callbackResult({
        id:                95,
        evaluations:       [{ agente: "Analista", respuesta: "x".repeat(12000) }],
        publishedMessages: [],
    })];

    const contribution = buildChatTranscriptContribution(contextOf([]), results);
    assert.equal(contribution.rows[0].message.length, 10000);
    assert.equal(validate(contribution, []).valid, true);
});

test("the handler contributes to the chat transcript only, from the scoped reader", async () => {
    const listed = [];
    const results = {
        list: async filters => {
            listed.push(filters);
            return [callbackResult({
                id:                90,
                evaluations:       [{ agente: "Analista", respuesta: "Hidden." }],
                publishedMessages: [],
            })];
        },
    };

    assert.equal(await contributeToReport({ ...contextOf([]), reportType: "responses" }, { results }), null);
    assert.deepEqual(listed, []);

    const contribution = await contributeToReport(contextOf([]), { results });
    assert.equal(contribution.rows.length, 1);
    assert.deepEqual(listed, [undefined]);
});

// Runs the real callback-received handler with the given publication
// outcomes, and returns the result the reader would list for that callback.
async function handledCallbackResult({ id, requestPayload, publications }) {
    const handlers = new Map();
    const outcomes = [...publications];
    let adapterResult = null;
    await register({
        service:                 { id: SERVICE_ID },
        subscribe:               (hookName, handler) => handlers.set(hookName, handler),
        publishGroupChatMessage: async () => outcomes.shift() ?? null,
        aiAdditionsClient:       { getEndpoints: async () => ({}), requestJson: async () => ({}) },
    });
    // The callback's trusted destination: its room job's (#1376).
    const destination = { sessionId: 11, phaseId: 22, groupId: 301, chatRoomId: 301 };
    await handlers.get("callback-received")({ ...destination, resultId: id, requestPayload }, {
        callback: async result => {
            adapterResult = result;
            return result;
        },
    });
    return {
        ...callbackResult({ id, evaluations: [], publishedMessages: [] }),
        rawPayload: requestPayload,
        adapterResult,
    };
}

const SAME_AGENT_PAYLOAD = Object.freeze({
    room:        ROOM,
    evaluations: [
        { agente: "ConversationGuide", respuesta: "FIRST" },
        { agente: "ConversationGuide", respuesta: "SECOND" },
    ],
});

test("two evaluations of one agent, only the second published: each appears once", async () => {
    const result = await handledCallbackResult({
        id:             90,
        requestPayload: SAME_AGENT_PAYLOAD,
        publications:   [null, { savedMessage: { id: 602 } }],
    });
    assert.deepEqual(result.adapterResult.payload.publishedMessages, [
        { messageId: 602, agentName: "ConversationGuide", displayName: "ConversationGuide", evaluationIndex: 1 },
    ]);

    const rows = [agentRow(602, 90, "2026-11-02T10:00:01.000Z")];
    const contribution = buildChatTranscriptContribution(contextOf(rows), [result]);

    assert.deepEqual(
        contribution.rows.map(row => [row.message, row.values.polyadic_agent_visible_to_students]),
        [["FIRST", false]]
    );
    assert.deepEqual(contribution.values, [{
        rowKey: 602,
        values: {
            polyadic_agent_name:                "ConversationGuide",
            polyadic_agent_trigger:             AGENT_TRIGGER.UNKNOWN,
            polyadic_agent_in_reply_to:         null,
            polyadic_agent_visible_to_students: true,
        },
    }]);
    assert.doesNotMatch(JSON.stringify(contribution.rows), /SECOND/);
    assert.equal(validate(contribution, rows).valid, true);
});

test("old metadata without evaluationIndex adds nothing for an ambiguous agent", () => {
    const rows = [agentRow(602, 90, "2026-11-02T10:00:01.000Z")];
    const results = [callbackResult({
        id:          90,
        evaluations: [
            ...SAME_AGENT_PAYLOAD.evaluations,
            { agente: "Orientador", respuesta: "Not published." },
            { agente: "Analista", respuesta: "Hidden analysis." },
        ],
        publishedMessages: [{ messageId: 602, agentName: "ConversationGuide" }],
    })];

    const contribution = buildChatTranscriptContribution(contextOf(rows), results);

    // ConversationGuide has two evaluations and one published message, and
    // which one was published is unknown, so neither is added. Orientador
    // published nothing; Analista is not a chat agent.
    assert.deepEqual(contribution.rows.map(row => row.message), ["Not published.", "Hidden analysis."]);
    assert.equal(contribution.values.length, 1);
    assert.equal(validate(contribution, rows).valid, true);
});

test("indexed metadata: every evaluation not published is a row exactly once", () => {
    assert.deepEqual(unpublishedEvaluations(
        [
            { agente: "ConversationGuide", respuesta: "A" },
            { agente: "Analista", respuesta: "B" },
            { agente: "ConversationGuide", respuesta: "C" },
            { agente: "ConversationGuide", respuesta: "D" },
        ],
        [
            { messageId: 601, agentName: "ConversationGuide", evaluationIndex: 0 },
            { messageId: 603, agentName: "ConversationGuide", evaluationIndex: 3 },
        ]
    ), [
        { index: 1, agentName: "Analista", content: "B" },
        { index: 2, agentName: "ConversationGuide", content: "C" },
    ]);
});

// ─── Results redacted for an anonymized student (#1155) ────────────────────

// What V31 left of a reactive callback's result once its student was
// forgotten, before V44 kept the agent names and V61 the structural keys
// (#1230): every string is the placeholder, numbers are kept. The result
// keeps the student's user_id and its job's message.
const PLACEHOLDER = "******";

function redacted(result) {
    return {
        ...result,
        userId:        41,
        adapterResult: { ...result.adapterResult, serviceId: PLACEHOLDER, hook: PLACEHOLDER, status: PLACEHOLDER },
    };
}

function redactedResult(id, messageId) {
    return redacted(callbackResult({
        id,
        evaluations:       [{ agente: PLACEHOLDER, respuesta: PLACEHOLDER }],
        publishedMessages: [{ messageId, agentName: PLACEHOLDER, evaluationIndex: 0 }],
        source:            { kind: "chat_message", id: 501 },
        hookName:          "chat-message-received",
    }));
}

function agentRowOf(messageId, resultId, externalAgentName) {
    return { ...agentRow(messageId, resultId, "2026-11-02T10:00:01.000Z"), externalAgentName };
}

test("a published message of a redacted result is named by its row's agent", () => {
    const rows = [agentRowOf(602, 90, "ConversationGuide")];

    const contribution = buildChatTranscriptContribution(contextOf(rows), [redactedResult(90, 602)]);

    assert.equal(contribution.values[0].values.polyadic_agent_name, "ConversationGuide");
    assert.equal(validate(contribution, rows).valid, true);
});

test("the name the callback recorded wins over the row's agent when it is a chat agent's", () => {
    // The agent row keeps the latest name of the service's agents.
    const rows = [agentRowOf(602, 90, "ConversationGuide")];
    const result = callbackResult({
        id:                90,
        evaluations:       [{ agente: "Orientador", respuesta: "Legacy guide" }],
        publishedMessages: [{ messageId: 602, agentName: "Orientador", evaluationIndex: 0 }],
    });

    const contribution = buildChatTranscriptContribution(contextOf(rows), [result]);

    assert.equal(contribution.values[0].values.polyadic_agent_name, "Orientador");
});

test("a redacted name is kept when the row has no agent name", () => {
    for (const externalAgentName of [null, undefined, ""]) {
        const rows = [agentRowOf(602, 90, externalAgentName)];

        const contribution = buildChatTranscriptContribution(contextOf(rows), [redactedResult(90, 602)]);

        assert.equal(contribution.values[0].values.polyadic_agent_name, PLACEHOLDER);
    }
});

// A reactive callback's result once its student is forgotten, from V61 on
// (#1230): the agent names, `hook`, `status` and `trigger.kind` are kept.
function forgottenStudentResult() {
    const result = callbackResult({
        id:          93,
        evaluations: [
            { agente:       "ConversationGuide", respuesta:    PLACEHOLDER, display_name: PLACEHOLDER,
                trigger:      { kind: "mention" }, message_id:   12 },
            { agente:       "Validator", respuesta:    PLACEHOLDER, display_name: PLACEHOLDER,
                trigger:      { kind: "mention" }, message_id:   null },
        ],
        publishedMessages: [{ messageId:       604, agentName:       "ConversationGuide", displayName:     PLACEHOLDER,
            evaluationIndex: 0 }],
        source:   { kind: "chat_message", id: 501 },
        hookName: "chat-message-received",
        room:     PLACEHOLDER,
    });
    return { ...result, userId: 41, adapterResult: { ...result.adapterResult, serviceId: PLACEHOLDER } };
}

test("a forgotten student's reply and unpublished evaluation keep their agent, trigger and visibility", () => {
    const rows = [agentRowOf(604, 93, "ConversationGuide")];

    const contribution = buildChatTranscriptContribution(contextOf(rows), [forgottenStudentResult()]);

    assert.deepEqual(valuesByRow(contribution).get(604), {
        polyadic_agent_name:                "ConversationGuide",
        polyadic_agent_trigger:             "mention",
        polyadic_agent_in_reply_to:         501,
        polyadic_agent_visible_to_students: true,
    });
    assert.equal(contribution.rows.length, 1);
    assert.equal(contribution.rows[0].message, PLACEHOLDER);
    assert.deepEqual(contribution.rows[0].values, {
        polyadic_agent_name:                "Validator",
        polyadic_agent_trigger:             "mention",
        polyadic_agent_in_reply_to:         501,
        polyadic_agent_visible_to_students: false,
    });
    assert.equal(validate(contribution, rows).valid, true);
});

test("a result redacted before V61 is still a handled callback, its replaced trigger unknown", () => {
    const rows = [agentRowOf(604, 93, "ConversationGuide")];
    const result = redacted(forgottenStudentResult());
    result.rawPayload.evaluations.forEach(evaluation => {
        evaluation.trigger = { kind: PLACEHOLDER };
    });

    const contribution = buildChatTranscriptContribution(contextOf(rows), [result]);

    assert.deepEqual(valuesByRow(contribution).get(604), {
        polyadic_agent_name:                "ConversationGuide",
        polyadic_agent_trigger:             AGENT_TRIGGER.UNKNOWN,
        polyadic_agent_in_reply_to:         501,
        polyadic_agent_visible_to_students: true,
    });
    assert.equal(contribution.rows.length, 1);
    assert.equal(contribution.rows[0].values.polyadic_agent_name, "Validator");
    assert.equal(contribution.rows[0].values.polyadic_agent_trigger, AGENT_TRIGGER.UNKNOWN);
    assert.equal(contribution.rows[0].values.polyadic_agent_visible_to_students, false);
    assert.equal(validate(contribution, rows).valid, true);
});

test("a redacted result adds nothing when its row failed, it has no student or it was discarded", () => {
    const rows = [agentRowOf(604, 93, "ConversationGuide")];
    const failed = { ...redacted(forgottenStudentResult()), status: "failed" };
    const withoutStudent = { ...redacted(forgottenStudentResult()), userId: null };
    const unequal = redacted(forgottenStudentResult());
    unequal.adapterResult = { ...unequal.adapterResult, status: "failed" };
    // A discarded callback's record (epic #1414) keeps a handler's outcome
    // under `outcome`, never as its own payload.
    const discarded = redacted(forgottenStudentResult());
    discarded.adapterResult = {
        hook:      PLACEHOLDER,
        status:    PLACEHOLDER,
        discarded: PLACEHOLDER,
        outcome:   forgottenStudentResult().adapterResult,
    };

    for (const result of [failed, withoutStudent, unequal, discarded]) {
        const contribution = buildChatTranscriptContribution(contextOf(rows), [result]);
        assert.deepEqual(contribution.values, []);
        assert.deepEqual(contribution.rows, []);
    }
});
