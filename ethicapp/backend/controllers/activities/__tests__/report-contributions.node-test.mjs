// Merging service contributions into the activity reports (epic #620, #945):
// the responses report of one item type and the chat transcript by room
// (#1375, epic #1364), with the real collector over fake services and stores.
import assert from "node:assert/strict";
import test from "node:test";

import { buildCsv } from "../csv-builder.js";
import { CHAT_TRANSCRIPT_COLUMNS } from "../report-query-builders.js";
import {
    buildReportWithContributions,
    buildSessionChatScope,
    chatTranscriptRowKeys,
    responsesRowKeys,
} from "../report-contributions.js";
import { responsesReportColumns } from "../report-rows.js";
import { collectReportContributions } from "../../../services/external-service-report-contributions.js";

const BOM = "\uFEFF";
const SESSION_ID = 12;
const ITEM_TYPE = "semantic-differential";
const KEY_A = "0b8f3c52-4a1e-4c6b-9d2a-7e5f1a3b9c0d";
const KEY_B = "5d2e8a71-3c4f-4b9e-8a1d-2f6c7b0e9d13";

const RESPONSE_COLUMNS = responsesReportColumns(ITEM_TYPE);
const CHAT_COLUMNS = [...CHAT_TRANSCRIPT_COLUMNS];

// Student text that may reach a contribution, and must never reach the audit
// or a log.
const PRIVATE_MARKER = "private student justification 945";

// A row of the responses report as responsesReportRows() builds it: the CSV's
// columns and the SQL row's keys.
function responseRow(id, overrides = {}) {
    return {
        id,
        user_id:          30 + id,
        team_id:          4,
        name:             `Student ${id}`,
        gender:           "F",
        phase_number:     1,
        item_key:         KEY_A,
        position:         1,
        item_text:        "Should Ana report it?",
        iteration:        1,
        item_revision:    1,
        time:             new Date("2026-10-01T10:00:00.000Z"),
        left_pole:        "No",
        right_pole:       "Yes",
        max_scale_range:  7,
        selected_value:   3,
        comment:          "A \"quoted\"\njustification",
        phase_id:         71,
        item_instance_id: 81,
        ...overrides,
    };
}

function chatRow(id, time, overrides = {}) {
    return {
        id,
        chat_room_id:               91,
        phase_number:               1,
        team_id:                    4,
        user_id:                    31,
        external_agent_id:          null,
        author_role:                "A",
        author_name:                "Student 1",
        gender:                     "F",
        external_service_id:        null,
        message:                    `Message ${id}`,
        reply_to:                   null,
        item_key:                   null,
        time:                       new Date(time),
        phase_id:                   71,
        item_instance_id:           null,
        external_service_result_id: null,
        ...overrides,
    };
}

const RESPONSE_ROWS = [responseRow(1), responseRow(2), responseRow(3, { iteration: 2 })];

const CHAT_ROWS = [
    chatRow(501, "2026-10-01T10:00:00.000Z"),
    chatRow(502, "2026-10-01T10:02:00.000Z", { item_key: KEY_A, item_instance_id: 81, reply_to: 501 }),
    chatRow(503, "2026-10-01T10:01:00.000Z", { team_id: 5, chat_room_id: 92 }),
    chatRow(504, "2026-10-01T09:00:00.000Z", {
        phase_number: 2,
        phase_id:     72,
        team_id:      6,
        chat_room_id: 93,
    }),
];

const SESSION_SCOPE = buildSessionChatScope([
    { phase_id: 71, phase_number: 1, item_instance_id: 81, item_key: KEY_A },
    { phase_id: 72, phase_number: 2, item_instance_id: 82, item_key: KEY_B },
], [
    { team_id: 4, phase_id: 71 },
    { team_id: 5, phase_id: 71 },
    { team_id: 6, phase_id: 72 },
], [
    { chat_room_id: 91, phase_id: 71, team_id: 4 },
    { chat_room_id: 92, phase_id: 71, team_id: 5 },
    { chat_room_id: 93, phase_id: 72, team_id: 6 },
]);

const AGENTS = [{ external_agent_id: 9, service_id: "chat-service", display_name: "Chat agent" }];

const PREFIXES = {
    "review-service": "review_",
    "tutor-service":  "tutor_",
    "chat-service":   "chat_",
};

// The registry's collectReportContributions, over fake services: `handlers`
// maps service id to handler, in subscription order. Every service declares
// the report's item type unless `supportedItemTypes` says otherwise.
function collectorFor(handlers, { timeoutMs = 200, supportedItemTypes = {} } = {}) {
    const services = new Map(Object.keys(handlers).map(id => [id, {
        id,
        report:             { columnPrefix: PREFIXES[id] },
        supportedItemTypes: supportedItemTypes[id] ?? [ITEM_TYPE],
    }]));
    const resultsStore = {
        listSessionServiceIds: async () => Object.keys(handlers),
        listResults:           async () => [],
    };
    return (reportType, context, { reservedColumnIds }) => collectReportContributions({
        reportType,
        context,
        services,
        subscribers: Object.entries(handlers).map(([serviceId, handler]) => ({ serviceId, handler })),
        resultsStore,
        timeoutMs,
        reservedColumnIds,
    });
}

async function captureWarnings(fn) {
    const warnings = [];
    const originalWarn = console.warn;
    console.warn = (...args) => { warnings.push(args.join(" ")); };
    try {
        return { result: await fn(), warnings };
    } finally {
        console.warn = originalWarn;
    }
}

function buildResponses(handlers, options = {}) {
    return buildReportWithContributions({
        reportType: "responses",
        sessionId:  SESSION_ID,
        itemType:   ITEM_TYPE,
        columns:    RESPONSE_COLUMNS,
        rows:       options.rows ?? RESPONSE_ROWS,
        collect:    options.collect ?? collectorFor(handlers, options),
    });
}

function buildChat(handlers, options = {}) {
    return buildReportWithContributions({
        reportType:        "chat_transcript",
        sessionId:         SESSION_ID,
        columns:           CHAT_COLUMNS,
        rows:              options.rows ?? CHAT_ROWS,
        collect:           options.collect ?? collectorFor(handlers, options),
        loadSessionScope:  options.loadSessionScope ?? (async () => SESSION_SCOPE),
        loadServiceAgents: async () => AGENTS,
    });
}

function csvOf(report) {
    return buildCsv(report.columns, report.rows);
}

// The report's own CSV, without contributions.
function ownCsv(columns, rows) {
    return buildCsv(columns, rows);
}

function parseCsvLine(line) {
    return [...line.matchAll(/"((?:[^"]|"")*)"/gu)].map(match => match[1].replaceAll("\"\"", "\""));
}

// ─── Row keys ────────────────────────────────────────────────────────────────

test("handlers receive the documented row keys of each report, keyed by response or message id", () => {
    assert.deepEqual(responsesRowKeys([RESPONSE_ROWS[2]]), [{
        responseId: 3, itemInstanceId: 81, itemKey: KEY_A, phaseId: 71, userId: 33, groupId: 4, iteration: 2,
    }]);
    assert.deepEqual(chatTranscriptRowKeys([chatRow(501, "2026-10-01T10:00:00.000Z", {
        external_service_id:        "chat-service", external_service_result_id: "f1a2b3c4-0000-4000-8000-000000000001",
        external_agent_name:        "ConversationGuide", item_instance_id:           81,
    })]), [{
        messageId:               501,
        chatRoomId:              91,
        phaseId:                 71,
        groupId:                 4,
        userId:                  31,
        itemInstanceId:          81,
        externalServiceId:       "chat-service",
        externalServiceResultId: "f1a2b3c4-0000-4000-8000-000000000001",
        externalAgentName:       "ConversationGuide",
        time:                    "2026-10-01T10:00:00.000Z",
    }]);
    for (const keys of [...responsesRowKeys(RESPONSE_ROWS), ...chatTranscriptRowKeys(CHAT_ROWS)]) {
        assert.ok(!Object.hasOwn(keys, "questionId"), "no v1 question id");
    }
    // A participant's message has no agent row (#1155).
    assert.equal(chatTranscriptRowKeys([chatRow(502, "2026-10-01T10:01:00.000Z")])[0].externalAgentName, null);
});

// ─── No contributors ────────────────────────────────────────────────────────

test("the context v2 names the responses report's item type, and none for the chat transcript", async () => {
    const contexts = [];
    const collect = async (reportType, context) => {
        contexts.push(context);
        return [];
    };
    await buildResponses({}, { collect });
    await buildChat({}, { collect });

    assert.deepEqual(contexts.map(({ contextVersion, reportType, sessionId, itemType }) => ({
        contextVersion, reportType, sessionId, itemType,
    })), [
        { contextVersion: 2, reportType: "responses", sessionId: SESSION_ID, itemType: ITEM_TYPE },
        { contextVersion: 2, reportType: "chat_transcript", sessionId: SESSION_ID, itemType: null },
    ]);
    assert.ok(contexts.every(context => !Object.hasOwn(context, "designType")));
    assert.deepEqual(contexts[0].rows.map(row => row.responseId), [1, 2, 3]);
    assert.deepEqual(contexts[1].rows.map(row => row.messageId), [501, 502, 503, 504]);
});

test("a responses report reaches only the services that declare its item type", async () => {
    const asked = [];
    const handler = serviceId => async context => {
        asked.push(context.serviceId);
        return { columns: [{ id: `${PREFIXES[serviceId]}note` }] };
    };
    const report = await buildResponses({
        "review-service": handler("review-service"),
        "tutor-service":  handler("tutor-service"),
        "chat-service":   handler("chat-service"),
    }, { supportedItemTypes: { "tutor-service": ["rankable-list"], "chat-service": [] } });

    assert.deepEqual(asked, ["review-service"]);
    assert.deepEqual(report.columns, [...RESPONSE_COLUMNS, "review_note"]);
    assert.deepEqual(report.contributions.map(({ serviceId }) => serviceId), ["review-service"]);

    // The chat transcript is by room: every service that worked in the session.
    asked.length = 0;
    await buildChat({
        "tutor-service": handler("tutor-service"),
        "chat-service":  handler("chat-service"),
    }, { supportedItemTypes: { "tutor-service": ["rankable-list"], "chat-service": [] } });
    assert.deepEqual(asked, ["tutor-service", "chat-service"]);
});

test("without contributors both reports are byte-identical to the report's own CSV", async () => {
    const responses = await buildResponses({});
    const chat = await buildChat({});

    assert.equal(csvOf(responses), ownCsv(RESPONSE_COLUMNS, RESPONSE_ROWS));
    assert.equal(csvOf(chat), ownCsv(CHAT_COLUMNS, CHAT_ROWS));
    assert.deepEqual(responses.contributions, []);
    assert.deepEqual(chat.contributions, []);
    assert.equal(responses.collectionFailed, false);
});

test("a contribution with nothing to add leaves the CSV byte-identical", async () => {
    const responses = await buildResponses({ "review-service": async () => null });
    const chat = await buildChat({ "chat-service": async () => ({ columns: [], values: [], rows: [] }) });

    assert.equal(csvOf(responses), ownCsv(RESPONSE_COLUMNS, RESPONSE_ROWS));
    assert.equal(csvOf(chat), ownCsv(CHAT_COLUMNS, CHAT_ROWS));
    assert.deepEqual(responses.contributions, [
        { serviceId: "review-service", status: "completed", columns: 0, values: 0, rows: 0 },
    ]);
});

test("a failed collection still delivers the report's own CSV and is recorded", async () => {
    const { result, warnings } = await captureWarnings(() => buildResponses({}, {
        collect: async () => { throw new Error(PRIVATE_MARKER); },
    }));

    assert.equal(csvOf(result), ownCsv(RESPONSE_COLUMNS, RESPONSE_ROWS));
    assert.equal(result.collectionFailed, true);
    assert.deepEqual(result.contributions, []);
    assert.equal(warnings.length, 1);
    assert.doesNotMatch(warnings[0], new RegExp(PRIVATE_MARKER, "u"));
});

// ─── Columns ─────────────────────────────────────────────────────────────────

test("completed contributions add their columns after the report's, in service order", async () => {
    const report = await buildResponses({
        "tutor-service": async () => ({
            columns: [{ id: "tutor_title", label: "Title" }, { id: "tutor_score" }],
            values:  [
                { rowKey: 1, values: { tutor_title: "Clear \"claim\"\nwith a newline", tutor_score: 0.5 } },
                { rowKey: "3", values: { tutor_score: 1 } },
            ],
        }),
        "review-service": async () => ({
            columns: [{ id: "review_note" }],
            values:  [{ rowKey: 2, values: { review_note: true } }],
        }),
    });

    assert.deepEqual(report.columns, [
        ...RESPONSE_COLUMNS, "tutor_title", "tutor_score", "review_note",
    ]);

    const csv = csvOf(report);
    assert.equal(csv.codePointAt(0), 0xFEFF);
    assert.ok(csv.startsWith(`${BOM}"id","user_id",`));
    assert.ok(csv.split("\n")[0].endsWith("\"comment\",\"tutor_title\",\"tutor_score\",\"review_note\""));
    // Every field quoted; quotes doubled (#611).
    assert.ok(csv.includes("\"Clear \"\"claim\"\"\nwith a newline\",\"0.5\",\"\"\n"));

    // One row per report row (#610), with an empty field where nothing was contributed.
    assert.equal(report.rows.length, RESPONSE_ROWS.length);
    assert.deepEqual(report.rows.map(row => [row.id, row.tutor_score, row.review_note]), [
        [1, 0.5, null], [2, null, true], [3, 1, null],
    ]);
    // The report's own fields are unchanged.
    assert.equal(report.rows[0].item_text, "Should Ana report it?");
    assert.equal(report.rows[2].iteration, 2);

    assert.deepEqual(report.contributions, [
        { serviceId: "tutor-service", status: "completed", columns: 2, values: 2, rows: 0 },
        { serviceId: "review-service", status: "completed", columns: 1, values: 1, rows: 0 },
    ]);
});

test("the report's own CSV prefix is unchanged by contributed columns", async () => {
    const report = await buildResponses({
        "review-service": async () => ({ columns: [{ id: "review_note" }], values: [] }),
    });
    const legacyLines = ownCsv(RESPONSE_COLUMNS, RESPONSE_ROWS).split("\n");
    const lines = csvOf(report).split("\n");

    assert.equal(lines.length, legacyLines.length);
    lines.forEach((line, index) => {
        if (legacyLines[index] === "") {
            assert.equal(line, "");
        } else {
            assert.ok(line.startsWith(legacyLines[index]));
        }
    });
});

test("a contributed column cannot reuse a report column", async () => {
    const saved = { ...PREFIXES };
    PREFIXES["review-service"] = "item_";
    try {
        const { result } = await captureWarnings(() => buildResponses({
            "review-service": async () => ({ columns: [{ id: "item_note" }, { id: "item_text" }] }),
        }));
        assert.deepEqual(result.columns, RESPONSE_COLUMNS);
        assert.deepEqual(result.contributions[0].problems, ["columns[1].id item_text is a report column"]);
    } finally {
        Object.assign(PREFIXES, saved);
    }
});

test("the responses report accepts columns only: a contribution with rows is left out", async () => {
    const { result } = await captureWarnings(() => buildResponses({
        "review-service": async () => ({
            columns: [{ id: "review_note" }],
            rows:    [{ phaseId: 71, time: "2026-10-01T10:00:00.000Z", message: "x" }],
        }),
    }));

    assert.equal(csvOf(result), ownCsv(RESPONSE_COLUMNS, RESPONSE_ROWS));
    assert.equal(result.contributions[0].status, "invalid");
    assert.deepEqual(result.contributions[0].problems, ["rows are not accepted by the responses report"]);
});

// ─── Unknown row keys and an empty report ───────────────────────────────────

test("values for a row the report does not have make the contribution invalid", async () => {
    const { result, warnings } = await captureWarnings(() => buildResponses({
        "review-service": async () => ({
            columns: [{ id: "review_note" }],
            values:  [
                { rowKey: 1, values: { review_note: PRIVATE_MARKER } },
                { rowKey: 999, values: { review_note: PRIVATE_MARKER } },
            ],
        }),
        "tutor-service": async () => ({
            columns: [{ id: "tutor_score" }],
            values:  [{ rowKey: 2, values: { tutor_score: 4 } }],
        }),
    }));

    assert.deepEqual(result.columns, [...RESPONSE_COLUMNS, "tutor_score"]);
    assert.deepEqual(result.contributions, [
        {
            serviceId: "review-service",
            status:    "invalid",
            columns:   0,
            values:    0,
            rows:      0,
            reason:    "the contribution is invalid",
            problems:  ["values[1].rowKey is not a row of the report"],
        },
        { serviceId: "tutor-service", status: "completed", columns: 1, values: 1, rows: 0 },
    ]);
    assert.doesNotMatch(JSON.stringify(result.contributions), new RegExp(PRIVATE_MARKER, "u"));
    assert.doesNotMatch(warnings.join("\n"), new RegExp(PRIVATE_MARKER, "u"));
    assert.doesNotMatch(csvOf(result), new RegExp(PRIVATE_MARKER, "u"));
});

test("an empty report keeps its header, with the contributed columns", async () => {
    const report = await buildResponses({
        "review-service": async context => ({
            columns: [{ id: "review_note" }],
            values:  context.rows.map(row => ({ rowKey: row.responseId, values: { review_note: "x" } })),
        }),
    }, { rows: [] });

    assert.equal(csvOf(report),
        `${ownCsv(RESPONSE_COLUMNS, []).slice(0, -1)},"review_note"\n`);
    assert.equal(report.rows.length, 0);

    const emptyChat = await buildChat({}, { rows: [] });
    assert.equal(csvOf(emptyChat), ownCsv(CHAT_COLUMNS, []));
});

// ─── Outcomes left out ──────────────────────────────────────────────────────

test("a contribution that fails, times out or is invalid is left out and audited", async () => {
    const { result, warnings } = await captureWarnings(() => buildChat({
        "review-service": async () => { throw new Error(PRIVATE_MARKER); },
        "tutor-service":  () => new Promise(() => {}),
        "chat-service":   async () => ({
            columns: [{ id: "chat_note" }],
            values:  [{ rowKey: 501, values: { chat_note: { text: PRIVATE_MARKER } } }],
        }),
    }, { timeoutMs: 20 }));

    assert.equal(csvOf(result), ownCsv(CHAT_COLUMNS, CHAT_ROWS));
    assert.deepEqual(result.contributions.map(({ serviceId, status, columns, rows }) => ({
        serviceId, status, columns, rows,
    })), [
        { serviceId: "review-service", status: "failed", columns: 0, rows: 0 },
        { serviceId: "tutor-service", status: "timed_out", columns: 0, rows: 0 },
        { serviceId: "chat-service", status: "invalid", columns: 0, rows: 0 },
    ]);
    assert.equal(result.contributions[0].reason, "the handler failed");
    assert.equal(result.contributions[1].reason, "timed out after 20 ms");
    assert.equal(result.contributions[0].problems, undefined);
    assert.equal(result.contributions[2].problems.length, 1);
    assert.match(result.contributions[2].problems[0], /^values\[0\]\.values\.chat_note must be/u);

    assert.equal(warnings.length, 3);
    for (const text of [JSON.stringify(result.contributions), warnings.join("\n")]) {
        assert.doesNotMatch(text, new RegExp(PRIVATE_MARKER, "u"));
    }
});

// ─── Chat rows ──────────────────────────────────────────────────────────────

test("contributed chat rows are attributed to their service and ordered by time", async () => {
    const report = await buildChat({
        "chat-service": async () => ({
            columns: [{ id: "chat_shown" }],
            values:  [{ rowKey: 502, values: { chat_shown: true } }],
            rows:    [
                // After 502 in phase 1, group 4's room.
                { phaseId:        71, itemInstanceId: 81, groupId:        4, time:           "2026-10-01T10:03:00.000Z",
                    message:        "After", values:         { chat_shown: false } },
                // Between 501 and 502.
                { phaseId: 71, groupId: 4, time: "2026-10-01T10:01:00.000Z", message: "Between" },
                // Ties 504's time: after the report's own row.
                { phaseId:        72, itemInstanceId: 82, groupId:        6, time:           "2026-10-01T09:00:00.000Z",
                    message:        "Tie" },
                // Group 4 sorts before group 5 in the same phase, whatever the time.
                { phaseId: 71, groupId: 4, time: "2026-10-01T11:00:00.000Z", message: "Late group 4" },
            ],
        }),
    });

    assert.deepEqual(report.rows.map(row => row.id ?? row.message), [
        501, "Between", 502, "After", "Late group 4", 503, 504, "Tie",
    ]);
    assert.equal(report.rows.length, CHAT_ROWS.length + 4);

    const between = report.rows[1];
    assert.deepEqual(Object.fromEntries([...CHAT_COLUMNS, "chat_shown"].map(column => [column, between[column]])), {
        id:                  null,
        chat_room_id:        91,
        phase_number:        1,
        team_id:             4,
        user_id:             null,
        external_agent_id:   9,
        author_role:         "external_service",
        author_name:         "Chat agent",
        gender:              null,
        external_service_id: "chat-service",
        message:             "Between",
        reply_to:            null,
        item_key:            null,
        time:                "2026-10-01T10:01:00.000Z",
        chat_shown:          null,
    });
    // A contributed row that names an item instance shows its key.
    assert.equal(report.rows[3].item_key, KEY_A);
    assert.equal(report.rows[7].item_key, KEY_B);
    assert.equal(report.rows[7].chat_room_id, 93);
    assert.equal(report.rows[2].chat_shown, true);
    assert.equal(report.rows[3].chat_shown, false);

    const lines = csvOf(report).split("\n");
    assert.equal(lines.length, CHAT_ROWS.length + 4 + 2);
    const header = parseCsvLine(lines[0]);
    const fields = parseCsvLine(lines[2]);
    assert.deepEqual(header, [...CHAT_COLUMNS, "chat_shown"]);
    assert.equal(fields[header.indexOf("id")], "");
    assert.equal(header.includes("rut"), false);
    assert.equal(fields[header.indexOf("time")], "2026-10-01T10:01:00.000Z");

    assert.deepEqual(report.contributions, [
        { serviceId: "chat-service", status: "completed", columns: 1, values: 1, rows: 4 },
    ]);
});

test("a service without an agent row names its contributed rows by its id", async () => {
    const report = await buildReportWithContributions({
        reportType: "chat_transcript",
        sessionId:  SESSION_ID,
        columns:    CHAT_COLUMNS,
        rows:       [],
        collect:    collectorFor({
            "chat-service": async () => ({ rows: [{ phaseId: 71, time: "2026-10-01T10:00:00.000Z" }] }),
        }),
        loadSessionScope: async () => SESSION_SCOPE,
    });

    assert.equal(report.rows.length, 1);
    assert.equal(report.rows[0].author_name, "chat-service");
    assert.equal(report.rows[0].external_agent_id, null);
    assert.equal(report.rows[0].item_key, null);
    assert.equal(report.rows[0].chat_room_id, null);
    assert.equal(report.rows[0].message, null);
});

test("contributed rows outside the session's phases, item instances or groups are left out", async () => {
    const { result, warnings } = await captureWarnings(() => buildChat({
        "chat-service": async () => ({
            rows: [
                { phaseId: 99, time: "2026-10-01T10:00:00.000Z", message: PRIVATE_MARKER },
                { phaseId: 71, itemInstanceId: 82, time: "2026-10-01T10:00:00.000Z" },
                { phaseId: 71, itemInstanceId: 81, groupId: 6, time: "2026-10-01T10:00:00.000Z" },
            ],
        }),
        "tutor-service": async () => ({
            columns: [{ id: "tutor_note" }],
            rows:    [{ phaseId: 72, groupId: 6, time: "2026-10-01T09:30:00.000Z" }],
        }),
    }));

    assert.deepEqual(result.contributions, [
        {
            serviceId: "chat-service",
            status:    "invalid",
            columns:   0,
            values:    0,
            rows:      0,
            reason:    "the contribution is invalid",
            problems:  [
                "rows[0].phaseId is not a phase of the session",
                "rows[1].itemInstanceId is not an item instance of its phase",
                "rows[2].groupId is not a group of its phase",
            ],
        },
        { serviceId: "tutor-service", status: "completed", columns: 1, values: 0, rows: 1 },
    ]);
    assert.equal(result.rows.length, CHAT_ROWS.length + 1);
    assert.equal(result.rows.at(-1).external_service_id, "tutor-service");
    assert.deepEqual(result.columns, [...CHAT_COLUMNS, "tutor_note"]);
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /"serviceId":"chat-service".*"status":"invalid"/u);
    assert.doesNotMatch(warnings[0], new RegExp(PRIVATE_MARKER, "u"));
});

test("when the session cannot be read, contributions with rows are left out as failed", async () => {
    const { result } = await captureWarnings(() => buildChat({
        "chat-service":  async () => ({ rows: [{ phaseId: 71, time: "2026-10-01T10:00:00.000Z" }] }),
        "tutor-service": async () => ({
            columns: [{ id: "tutor_note" }],
            values:  [{ rowKey: 501, values: { tutor_note: "ok" } }],
        }),
    }, { loadSessionScope: async () => { throw new Error("database down"); } }));

    assert.deepEqual(result.contributions.map(({ serviceId, status }) => [serviceId, status]), [
        ["chat-service", "failed"], ["tutor-service", "completed"],
    ]);
    assert.equal(result.rows.length, CHAT_ROWS.length);
    assert.equal(result.rows[0].tutor_note, "ok");
});

// ─── Contributed rows' authors (#1228) ──────────────────────────────────────

// Two services' contributions without `authorName`: one with an agent row,
// one without.
function unattributedHandlers() {
    return {
        "chat-service": async () => ({
            columns: [{ id: "chat_shown" }],
            values:  [{ rowKey: 502, values: { chat_shown: true } }],
            rows:    [
                { phaseId:        71, itemInstanceId: 81, groupId:        4, time:           "2026-10-01T10:01:00.000Z",
                    message:        "Between, \"quoted\"", values:         { chat_shown: false } },
                { phaseId: 72, itemInstanceId: null, groupId: null, time: "2026-10-01T09:30:00.000Z" },
            ],
        }),
        "tutor-service": async () => ({
            rows: [{ phaseId: 71, groupId: 5, time: "2026-10-01T10:01:30.000Z", message: "Tutor" }],
        }),
    };
}

test("rows without authorName are their service's, in the transcript's columns and rooms", async () => {
    const report = await buildChat(unattributedHandlers());

    const q = values => values.map(value => `"${value.replaceAll("\"", "\"\"")}"`).join(",");
    assert.equal(csvOf(report), `${BOM}${[
        q([...CHAT_COLUMNS, "chat_shown"]),
        q(["501", "91", "1", "4", "31", "", "A", "Student 1", "F", "", "Message 501", "", "",
            "2026-10-01T10:00:00.000Z", ""]),
        q(["", "91", "1", "4", "", "9", "external_service", "Chat agent", "", "chat-service",
            "Between, \"quoted\"", "", KEY_A, "2026-10-01T10:01:00.000Z", "false"]),
        q(["502", "91", "1", "4", "31", "", "A", "Student 1", "F", "", "Message 502", "501", KEY_A,
            "2026-10-01T10:02:00.000Z", "true"]),
        q(["503", "92", "1", "5", "31", "", "A", "Student 1", "F", "", "Message 503", "", "",
            "2026-10-01T10:01:00.000Z", ""]),
        q(["", "92", "1", "5", "", "", "external_service", "tutor-service", "", "tutor-service", "Tutor",
            "", "", "2026-10-01T10:01:30.000Z", ""]),
        q(["504", "93", "2", "6", "31", "", "A", "Student 1", "F", "", "Message 504", "", "",
            "2026-10-01T09:00:00.000Z", ""]),
        q(["", "", "2", "", "", "9", "external_service", "Chat agent", "", "chat-service", "", "", "",
            "2026-10-01T09:30:00.000Z", ""]),
    ].join("\n")}\n`);
});

test("authorName names a contributed row's author, or no agent", async () => {
    const at = minute => `2026-10-01T10:${String(minute).padStart(2, "0")}:00.000Z`;
    const report = await buildChat({
        "chat-service": async () => ({
            rows: [
                { phaseId: 71, time: at(10), message: "Named", authorName: "Validator" },
                { phaseId: 71, time: at(11), message: "Trimmed and cut", authorName: `  ${"é".repeat(90)}  ` },
                { phaseId: 71, time: at(12), message: "Nobody", authorName: null },
                { phaseId: 71, time: at(13), message: "Blank", authorName: "   " },
                { phaseId: 71, time: at(14), message: "Absent" },
            ],
        }),
        "tutor-service": async () => ({
            rows: [
                { phaseId: 71, time: at(15), message: "Named, no agent row", authorName: "Tutor" },
                { phaseId: 71, time: at(16), message: "Nobody, no agent row", authorName: null },
            ],
        }),
    }, { rows: [] });

    assert.deepEqual(report.rows.map(row => [row.message, row.author_name, row.external_agent_id, row.author_role]), [
        ["Named", "Validator", 9, "external_service"],
        // As the author names of published agent messages: 80 characters.
        ["Trimmed and cut", "é".repeat(80), 9, "external_service"],
        ["Nobody", null, null, "external_service"],
        ["Blank", "Chat agent", 9, "external_service"],
        ["Absent", "Chat agent", 9, "external_service"],
        ["Named, no agent row", "Tutor", null, "external_service"],
        ["Nobody, no agent row", null, null, "external_service"],
    ]);
    assert.ok(report.rows.every(row => !Object.hasOwn(row, "authorName")), "authorName is not a column");
    assert.deepEqual(report.columns, CHAT_COLUMNS);
});

test("an authorName that is neither a string nor null makes the contribution invalid", async () => {
    for (const authorName of [7, true, {}, ["Validator"], "x".repeat(10001)]) {
        const { result, warnings } = await captureWarnings(() => buildChat({
            "chat-service": async () => ({
                rows: [
                    { phaseId: 71, time: "2026-10-01T10:00:00.000Z", message: "Fine", authorName: "Validator" },
                    { phaseId: 71, time: "2026-10-01T10:01:00.000Z", message: PRIVATE_MARKER, authorName },
                ],
            }),
        }));

        assert.deepEqual(result.contributions, [{
            serviceId: "chat-service",
            status:    "invalid",
            columns:   0,
            values:    0,
            rows:      0,
            reason:    "the contribution is invalid",
            problems:  ["rows[1].authorName must be a string of at most 10000 characters or null"],
        }]);
        assert.equal(result.rows.length, CHAT_ROWS.length);
        assert.doesNotMatch(warnings.join("\n"), new RegExp(PRIVATE_MARKER, "u"));
    }
});

test("a contributed row takes its room's room_closed_at, which only the transcript with closed rooms writes (#1421)", async () => {
    const closedAt = new Date("2026-10-01T09:45:00.000Z");
    const scope = buildSessionChatScope([
        { phase_id: 71, phase_number: 1, item_instance_id: 81, item_key: KEY_A },
    ], [
        { team_id: 4, phase_id: 71 },
        { team_id: 5, phase_id: 71 },
    ], [
        // Each group's preferred room first: group 4's open room, then the
        // room a restart closed; group 5 has only a closed room.
        { chat_room_id: 95, phase_id: 71, team_id: 4, closed_at: null },
        { chat_room_id: 91, phase_id: 71, team_id: 4, closed_at: closedAt },
        { chat_room_id: 92, phase_id: 71, team_id: 5, closed_at: closedAt },
    ]);
    const report = await buildChat({
        "chat-service": async () => ({
            rows: [
                { phaseId: 71, groupId: 4, time: "2026-10-01T10:00:00.000Z", message: "Open room" },
                { phaseId: 71, groupId: 5, time: "2026-10-01T10:00:00.000Z", message: "Closed room" },
                { phaseId: 71, time: "2026-10-01T10:00:00.000Z", message: "No room" },
            ],
        }),
    }, { rows: [], loadSessionScope: async () => scope });

    assert.deepEqual(report.rows.map(row => [row.message, row.chat_room_id, row.room_closed_at]), [
        ["Open room", 95, null],
        ["Closed room", 92, closedAt],
        ["No room", null, null],
    ]);
    assert.deepEqual(report.columns, CHAT_COLUMNS, "room_closed_at is not a column of its own");
});
