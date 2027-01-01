// The report-building hook (epic #620, #944): its collecting dispatch, with
// the context v2 and the filter of responses reports by supported item types
// (#1375, epic #1364), the scoped results reader and the contribution
// contract.
import assert from "node:assert/strict";
import test from "node:test";

import { ExternalServicesRegistry } from "../external-services.service.js";
import {
    CONTRIBUTION_STATUS,
    MAX_CONTRIBUTION_STRING_LENGTH,
    REPORT_BUILDING_HOOK,
    REPORT_CONTRIBUTION_TIMEOUT_MS,
    validateReportContribution,
} from "../external-service-report-contributions.js";
import {
    createReportResultsReader,
    ExternalServiceReportResultsService,
} from "../external-service-report-results.service.js";
import { captureWarnings } from "./capture-warnings.mjs";

const SESSION_ID = 12;
const ITEM_TYPE = "semantic-differential";

// Student text that may appear in an adapter's error or data, and must never
// reach a log.
const PRIVATE_MARKER = "private student justification 620";

// Runs fn and returns its result with every console line it wrote, on any
// channel, as "<channel> <text>".
async function captureConsole(fn) {
    const channels = ["log", "info", "warn", "error", "debug"];
    const originals = Object.fromEntries(channels.map(channel => [channel, console[channel]]));
    const output = [];
    for (const channel of channels) {
        console[channel] = (...args) => { output.push(`${channel} ${args.join(" ")}`); };
    }
    try {
        return { result: await fn(), output };
    } finally {
        Object.assign(console, originals);
    }
}

const RESPONSE_ROWS = [
    { responseId: 101, itemInstanceId: 7, phaseId: 1, userId: 31, groupId: null, iteration: 1 },
    { responseId: 102, itemInstanceId: 7, phaseId: 1, userId: 32, groupId: null, iteration: 1 },
];

const CHAT_ROWS = [{
    messageId:         501,
    chatRoomId:        9,
    phaseId:           2,
    groupId:           4,
    userId:            31,
    itemInstanceId:    null,
    externalServiceId: null,
    time:              "2026-10-01T10:00:00.000Z",
}];

// A responses report's context v2, as buildReportBuildingContext() builds it.
function responsesContext(rows = RESPONSE_ROWS, fields = {}) {
    return { contextVersion: 2, reportType: "responses", sessionId: SESSION_ID, itemType: ITEM_TYPE, rows, ...fields };
}

// Any job or result write fails the test: the collecting dispatch creates none.
const forbiddenJobsService = new Proxy({}, {
    get: (target, name) => async () => assert.fail(`the collecting dispatch must not call jobsService.${String(name)}`),
});

// Any policy read fails the test: the policy does not decide who is asked.
const forbiddenPolicy = {
    getCurrentPolicyVersion:   async () => assert.fail("the policy must not be read"),
    getPolicyVersion:          async () => assert.fail("the policy must not be read"),
    getSessionPolicyVersionId: async () => assert.fail("the policy must not be read"),
};

function fakeResultsStore({ sessionServiceIds = [], results = [] } = {}) {
    const calls = [];
    return {
        calls,
        async listSessionServiceIds(sessionId) {
            calls.push({ name: "listSessionServiceIds", sessionId });
            return sessionServiceIds;
        },
        async listResults(args) {
            calls.push({ name: "listResults", ...args });
            return results;
        },
    };
}

function serviceEntry(id, {
    prefix = `${id.replace(/[^a-z0-9]/gu, "")}_`,
    hooks = [REPORT_BUILDING_HOOK],
    supportedItemTypes = [ITEM_TYPE],
} = {}) {
    return {
        id,
        development: false,
        requires:    ["argumentation-tutor"],
        hooks,
        globalHooks: [],
        scopes:      ["response"],
        report:      prefix ? { columnPrefix: prefix } : null,
        supportedItemTypes,
    };
}

function makeRegistry({ services = [], resultsStore = fakeResultsStore(), timeoutMs } = {}) {
    const registry = new ExternalServicesRegistry({
        jobsService:                 forbiddenJobsService,
        roomJobsService:             { closeRoomJobs: async () => 0 },
        aiServicePolicy:             forbiddenPolicy,
        isAiAdditionsConfigured:     async () => assert.fail("the connection must not be read"),
        reportResultsStore:          resultsStore,
        reportContributionTimeoutMs: timeoutMs,
    });
    registry.initialized = true;
    for (const service of services) {
        registry.services.set(service.id, service);
    }
    return registry;
}

// ─── subscribe ──────────────────────────────────────────────────────────────

test("subscribe accepts a report-building handler only from a service that declares the hook and its prefix", async () => {
    const registry = makeRegistry({
        services: [
            serviceEntry("tutor"),
            serviceEntry("undeclared", { hooks: ["phase-ended"] }),
            serviceEntry("unprefixed", { prefix: null }),
        ],
    });

    const { warnings } = await captureWarnings(() => {
        registry.subscribe("tutor", REPORT_BUILDING_HOOK, async () => null);
        registry.subscribe("tutor", REPORT_BUILDING_HOOK, async () => null);
        registry.subscribe("undeclared", REPORT_BUILDING_HOOK, async () => null);
        registry.subscribe("unprefixed", REPORT_BUILDING_HOOK, async () => null);
        registry.subscribe("unknown", REPORT_BUILDING_HOOK, async () => null);
    });

    assert.deepEqual(registry.hookSubscribers.get(REPORT_BUILDING_HOOK).map(({ serviceId }) => serviceId), ["tutor"]);
    assert.equal(warnings.length, 4);
    assert.ok(warnings[0].includes("second report-building handler of tutor"));
});

test("dispatchHook ignores report-building, so it creates no job", async () => {
    const registry = makeRegistry({ services: [serviceEntry("tutor")] });
    let called = false;
    registry.subscribe("tutor", REPORT_BUILDING_HOOK, async () => { called = true; });

    const { result, warnings } = await captureWarnings(() => registry.dispatchHook(
        REPORT_BUILDING_HOOK, { sessionId: SESSION_ID }, { enabledServiceIds: ["tutor"] }
    ));

    assert.deepEqual(result, []);
    assert.equal(called, false);
    assert.ok(warnings[0].includes("is not dispatched through dispatchHook()"));
});

// ─── Selection ──────────────────────────────────────────────────────────────

test("only registered subscribers with a job in the session are asked, whatever the policy", async () => {
    const resultsStore = fakeResultsStore({ sessionServiceIds: ["tutor", "polyadic", "silent"] });
    const registry = makeRegistry({
        services: [serviceEntry("tutor"), serviceEntry("polyadic"), serviceEntry("idle"), serviceEntry("silent")],
        resultsStore,
    });
    const asked = [];
    for (const serviceId of ["tutor", "polyadic", "idle"]) {
        registry.subscribe(serviceId, REPORT_BUILDING_HOOK, async context => {
            asked.push(context.serviceId);
            return null;
        });
    }
    // A subscriber whose service is no longer registered.
    registry.hookSubscribers.get(REPORT_BUILDING_HOOK).push({
        serviceId: "gone",
        handler:   async () => assert.fail("an unregistered service is not asked"),
    });

    const outcomes = await registry.collectReportContributions("responses", responsesContext());

    assert.deepEqual(asked.sort(), ["polyadic", "tutor"]);
    assert.deepEqual(outcomes.map(({ serviceId, status }) => [serviceId, status]), [
        ["tutor", CONTRIBUTION_STATUS.COMPLETED],
        ["polyadic", CONTRIBUTION_STATUS.COMPLETED],
    ]);
    assert.deepEqual(resultsStore.calls, [{ name: "listSessionServiceIds", sessionId: SESSION_ID }]);
});

test("no subscriber means no database read", async () => {
    const resultsStore = fakeResultsStore();
    const registry = makeRegistry({ services: [serviceEntry("tutor")], resultsStore });

    assert.deepEqual(await registry.collectReportContributions("responses", responsesContext([])), []);
    assert.deepEqual(resultsStore.calls, []);
});

test("collectReportContributions rejects an unknown report type, a missing session or rows, and a responses report without its item type", async () => {
    const registry = makeRegistry();

    await assert.rejects(() => registry.collectReportContributions("ranking", { sessionId: 1, rows: [] }), TypeError);
    await assert.rejects(() => registry.collectReportContributions("responses", { itemType: ITEM_TYPE, rows: [] }),
        TypeError);
    await assert.rejects(() => registry.collectReportContributions("responses", { sessionId: 1, itemType: ITEM_TYPE }),
        TypeError);
    for (const itemType of [undefined, null, ""]) {
        await assert.rejects(() => registry.collectReportContributions("responses", { sessionId: 1, itemType, rows: [] }),
            /needs its itemType/u);
    }
});

// ─── Supported item types (#1375) ───────────────────────────────────────────

test("a responses report asks only the services that declare its item type; the chat transcript asks all", async () => {
    const resultsStore = fakeResultsStore({ sessionServiceIds: ["tutor", "lists", "room", "both"] });
    const registry = makeRegistry({
        services: [
            serviceEntry("tutor"),
            serviceEntry("lists", { supportedItemTypes: ["rankable-list"] }),
            // A room service declares none (registerService keeps []).
            serviceEntry("room", { supportedItemTypes: [] }),
            serviceEntry("both", { supportedItemTypes: ["rankable-list", ITEM_TYPE] }),
        ],
        resultsStore,
    });
    const asked = [];
    for (const serviceId of ["tutor", "lists", "room", "both"]) {
        registry.subscribe(serviceId, REPORT_BUILDING_HOOK, async context => {
            asked.push(`${context.reportType}:${context.serviceId}:${context.itemType}`);
            return null;
        });
    }

    const responses = await registry.collectReportContributions("responses", responsesContext());
    const lists = await registry.collectReportContributions("responses",
        responsesContext(RESPONSE_ROWS, { itemType: "rankable-list" }));
    const unknown = await registry.collectReportContributions("responses",
        responsesContext(RESPONSE_ROWS, { itemType: "essay" }));
    const chat = await registry.collectReportContributions("chat_transcript", {
        contextVersion: 2, reportType: "chat_transcript", sessionId: SESSION_ID, itemType: null, rows: CHAT_ROWS,
    });

    assert.deepEqual(responses.map(({ serviceId }) => serviceId), ["tutor", "both"]);
    assert.deepEqual(lists.map(({ serviceId }) => serviceId), ["lists", "both"]);
    assert.deepEqual(unknown, []);
    assert.deepEqual(chat.map(({ serviceId }) => serviceId), ["tutor", "lists", "room", "both"]);
    assert.deepEqual(asked.sort(), [
        "chat_transcript:both:null", "chat_transcript:lists:null", "chat_transcript:room:null",
        "chat_transcript:tutor:null", "responses:both:rankable-list", "responses:both:semantic-differential",
        "responses:lists:rankable-list", "responses:tutor:semantic-differential",
    ]);
    // A report no service may contribute to reads nothing.
    assert.equal(resultsStore.calls.length, 3);
});

// ─── Handlers ───────────────────────────────────────────────────────────────

test("a handler receives a frozen context, a results reader and a signal, and no callback", async () => {
    const registry = makeRegistry({
        services:     [serviceEntry("tutor")],
        resultsStore: fakeResultsStore({ sessionServiceIds: ["tutor"] }),
    });
    let received;
    registry.subscribe("tutor", REPORT_BUILDING_HOOK, async (context, tools) => {
        received = { context, tools };
        return null;
    });

    await registry.collectReportContributions("chat_transcript", {
        contextVersion: 2,
        reportType:     "chat_transcript",
        sessionId:      SESSION_ID,
        itemType:       null,
        rows:           CHAT_ROWS,
        designType:     "semantic_differential",
        extra:          "dropped",
    });

    const { context, tools } = received;
    assert.deepEqual(Object.keys(tools).sort(), ["results", "signal"]);
    assert.equal(typeof tools.results.list, "function");
    assert.equal(tools.signal.aborted, false);
    assert.deepEqual(context, {
        contextVersion: 2,
        reportType:     "chat_transcript",
        serviceId:      "tutor",
        sessionId:      SESSION_ID,
        itemType:       null,
        rows:           CHAT_ROWS,
    });
    assert.ok(Object.isFrozen(context) && Object.isFrozen(context.rows) && Object.isFrozen(context.rows[0]));
    assert.notEqual(context.rows[0], CHAT_ROWS[0], "the rows are copies");
});

test("a failing, slow or invalid handler yields its own outcome and the others are still returned", async () => {
    const registry = makeRegistry({
        services:     ["valid", "throws", "slow", "invalid"].map(id => serviceEntry(id)),
        resultsStore: fakeResultsStore({ sessionServiceIds: ["valid", "throws", "slow", "invalid"] }),
        timeoutMs:    20,
    });
    let slowSignal;
    registry.subscribe("valid", REPORT_BUILDING_HOOK, async () => ({
        columns: [{ id: "valid_score", label: "Score" }],
        values:  [{ rowKey: 101, values: { valid_score: 3 } }],
    }));
    registry.subscribe("throws", REPORT_BUILDING_HOOK, () => {
        throw Object.assign(new TypeError(`Cannot parse ${PRIVATE_MARKER}`), { code: "ERR_PARSE" });
    });
    registry.subscribe("slow", REPORT_BUILDING_HOOK, (context, { signal }) => {
        slowSignal = signal;
        // It rejects after its timeout, once aborted, quoting student text.
        return new Promise((resolve, reject) => signal.addEventListener("abort", () => setTimeout(
            () => reject(new Error(`Aborted while reading ${PRIVATE_MARKER}`)), 5
        )));
    });
    registry.subscribe("invalid", REPORT_BUILDING_HOOK, async () => ({
        columns: [{ id: "invalid_note" }],
        values:  [{ rowKey: 999, values: { invalid_note: PRIVATE_MARKER } }],
    }));

    const { result: outcomes, output } = await captureConsole(async () => {
        const collected = await registry.collectReportContributions(
            "responses", responsesContext()
        );
        // Let the timed-out handler settle while the console is captured.
        await new Promise(resolve => setTimeout(resolve, 30));
        return collected;
    });

    assert.deepEqual(outcomes, [
        {
            serviceId:    "valid",
            status:       CONTRIBUTION_STATUS.COMPLETED,
            contribution: {
                columns: [{ id: "valid_score", label: "Score" }],
                values:  [{ rowKey: 101, values: { valid_score: 3 } }],
                rows:    [],
            },
        },
        { serviceId: "throws", status: CONTRIBUTION_STATUS.FAILED, reason: "the handler failed" },
        { serviceId: "slow", status: CONTRIBUTION_STATUS.TIMED_OUT, reason: "timed out after 20 ms" },
        {
            serviceId: "invalid",
            status:    CONTRIBUTION_STATUS.INVALID,
            reason:    "the contribution is invalid",
            problems:  ["values[0].rowKey is not a row of the report"],
        },
    ]);
    assert.equal(slowSignal.aborted, true, "a timed-out handler's signal is aborted");

    const leftOut = "[external-services] Left out a report contribution.";
    assert.deepEqual(output, [
        `warn ${leftOut} {"serviceId":"throws","reportType":"responses","sessionId":12,`
            + "\"status\":\"failed\",\"errorName\":\"TypeError\",\"errorCode\":\"ERR_PARSE\"}",
        `warn ${leftOut} {"serviceId":"invalid","reportType":"responses","sessionId":12,`
            + "\"status\":\"invalid\",\"problems\":[\"values[0].rowKey is not a row of the report\"]}",
        `warn ${leftOut} {"serviceId":"slow","reportType":"responses","sessionId":12,`
            + "\"status\":\"timed_out\",\"timeoutMs\":20}",
    ]);
    assert.ok(output.every(line => !line.includes(PRIVATE_MARKER)),
        "no log line carries text from a handler, its error or its contribution");
});

test("an error's name and code are logged only when they look like identifiers", async () => {
    const registry = makeRegistry({
        services:     [serviceEntry("tutor")],
        resultsStore: fakeResultsStore({ sessionServiceIds: ["tutor"] }),
    });
    registry.subscribe("tutor", REPORT_BUILDING_HOOK, () => {
        // Not an Error, with a name and code that quote student text.
        throw { name: `Bad ${PRIVATE_MARKER}`, code: PRIVATE_MARKER, message: PRIVATE_MARKER };
    });

    const { result, output } = await captureConsole(() => registry.collectReportContributions(
        "responses", responsesContext()
    ));

    assert.equal(result[0].status, CONTRIBUTION_STATUS.FAILED);
    assert.deepEqual(output, [
        "warn [external-services] Left out a report contribution. {\"serviceId\":\"tutor\","
            + "\"reportType\":\"responses\",\"sessionId\":12,\"status\":\"failed\","
            + "\"errorName\":null,\"errorCode\":null}",
    ]);
});

test("the default timeout is five seconds", () => {
    assert.equal(REPORT_CONTRIBUTION_TIMEOUT_MS, 5000);
});

test("a service registered without a prefix is invalid, not asked", async () => {
    const registry = makeRegistry({
        services:     [serviceEntry("tutor")],
        resultsStore: fakeResultsStore({ sessionServiceIds: ["tutor"] }),
    });
    registry.subscribe("tutor", REPORT_BUILDING_HOOK, async () => assert.fail("not asked"));
    registry.services.get("tutor").report = null;

    const { result } = await captureWarnings(() => registry.collectReportContributions(
        "responses", responsesContext([])
    ));

    assert.equal(result[0].status, CONTRIBUTION_STATUS.INVALID);
});

test("reserved report columns cannot be reused", async () => {
    const registry = makeRegistry({
        services:     [serviceEntry("ats", { prefix: "ats_" })],
        resultsStore: fakeResultsStore({ sessionServiceIds: ["ats"] }),
    });
    registry.subscribe("ats", REPORT_BUILDING_HOOK, async () => ({ columns: [{ id: "ats_user" }] }));

    const { result } = await captureWarnings(() => registry.collectReportContributions(
        "responses", responsesContext(), { reservedColumnIds: ["ats_user"] }
    ));

    assert.deepEqual(result[0].problems, ["columns[0].id ats_user is a report column"]);
});

// ─── Results reader ─────────────────────────────────────────────────────────

test("the reader handed to a handler is bound to its service and the report's session", async () => {
    const resultsStore = fakeResultsStore({
        sessionServiceIds: ["tutor"],
        results:           [
            {
                id:               "r1",
                job_id:           "j1",
                service_id:       "tutor",
                session_id:       SESSION_ID,
                status:           "completed",
                phase_id:         1,
                item_instance_id: 7,
                group_id:         null,
                user_id:          31,
                raw_payload:      { summary: "ok" },
                adapter_result:   { status: "completed" },
                received_at:      new Date("2026-10-01T10:00:00.000Z"),
                job_hook_name:    "student-response-submitted",
            },
            // A store that ignored the scope: these never reach the adapter.
            { id: "r2", service_id: "polyadic", session_id: SESSION_ID, status: "completed" },
            { id: "r3", service_id: "tutor", session_id: 99, status: "completed" },
        ],
    });
    const registry = makeRegistry({ services: [serviceEntry("tutor")], resultsStore });
    let listed;
    registry.subscribe("tutor", REPORT_BUILDING_HOOK, async (context, { results }) => {
        listed = await results.list({ hookName: "student-response-submitted", itemInstanceId: 7 });
        return null;
    });

    await registry.collectReportContributions("responses", responsesContext());

    assert.deepEqual(resultsStore.calls[1], {
        name:      "listResults",
        serviceId: "tutor",
        sessionId: SESSION_ID,
        filters:   { hookName: "student-response-submitted", itemInstanceId: 7 },
    });
    assert.deepEqual(listed, [{
        id:             "r1",
        jobId:          "j1",
        hookName:       "student-response-submitted",
        status:         "completed",
        phaseId:        1,
        itemInstanceId: 7,
        chatRoomId:     null,
        groupId:        null,
        userId:         31,
        source:         null,
        rawPayload:     { summary: "ok" },
        adapterResult:  { status: "completed" },
        receivedAt:     "2026-10-01T10:00:00.000Z",
    }]);
});

test("the reader returns the response or chat message each result answers, from the V56 foreign keys (#946, #1375)", async () => {
    const row = { service_id: "tutor", session_id: SESSION_ID, status: "completed" };
    const reader = createReportResultsReader(fakeResultsStore({
        results: [
            // pg returns integers as numbers and bigint as strings.
            { ...row, id: "r1", job_id: "j1", source_response_id: 41, source_chat_message_id: null },
            { ...row, id: "r2", job_id: "j2", source_response_id: null, source_chat_message_id: "52" },
            // A job of another hook, which processed no response or message.
            { ...row, id: "r3", job_id: "j3", source_response_id: null, source_chat_message_id: null },
            // A result with no job: the LEFT JOIN leaves the job columns null.
            { ...row, id: "r4", job_id: null },
        ],
    }), { serviceId: "tutor", sessionId: SESSION_ID });

    const [response, message, other, jobless] = await reader.list();

    assert.deepEqual(response.source, { kind: "response", id: 41 });
    assert.ok(Object.isFrozen(response.source));
    assert.deepEqual(message.source, { kind: "chat_message", id: 52 });
    assert.equal(other.source, null);
    assert.equal(jobless.source, null);
});

test("the reader rejects unknown or malformed filters, including attempts to change its scope", async () => {
    const reader = createReportResultsReader(fakeResultsStore(), { serviceId: "tutor", sessionId: SESSION_ID });

    await assert.rejects(() => reader.list({ serviceId: "polyadic" }), /Unknown result filters: serviceId/u);
    await assert.rejects(() => reader.list({ sessionId: 99 }), /Unknown result filters: sessionId/u);
    await assert.rejects(() => reader.list({ phaseId: "1" }), /phaseId must be a positive integer/u);
    await assert.rejects(() => reader.list({ hookName: "" }), /hookName must be a hook name/u);
    await assert.rejects(() => reader.list([]), TypeError);
    assert.deepEqual(await reader.list(), []);
    assert.deepEqual(await reader.list({ userId: undefined }), []);
});

test("listResults binds the service, the session and the filters, and leaves out pending results", async () => {
    const queries = [];
    const store = new ExternalServiceReportResultsService({
        dbQuery: async (sql, params) => { queries.push({ sql, params }); return []; },
    });

    await store.listResults({
        serviceId: "tutor", sessionId: SESSION_ID, filters: { hookName: "phase-ended", userId: 31 },
    });
    await store.listSessionServiceIds(SESSION_ID);

    const [{ sql, params }, sessionQuery] = queries;
    assert.match(sql, /WHERE r\.service_id = \$1 AND r\.session_id = \$2 AND r\.status <> \$3 AND j\.hook_name = \$4 AND r\.user_id = \$5/u);
    assert.match(sql, /ORDER BY r\.received_at ASC, r\.id ASC/u);
    assert.match(sql, /COALESCE\(r\.response_id, j\.response_id\) AS source_response_id/u);
    assert.match(sql, /COALESCE\(r\.chat_message_id, j\.chat_message_id\) AS source_chat_message_id/u);
    assert.doesNotMatch(sql, /source_kind|source_id\b/u);
    assert.deepEqual(params, ["tutor", SESSION_ID, "pending", "phase-ended", 31]);
    assert.match(sessionQuery.sql, /SELECT DISTINCT service_id\s+FROM external_service_jobs\s+WHERE session_id = \$1/u);
    assert.deepEqual(sessionQuery.params, [SESSION_ID]);
    assert.ok(queries.every(({ sql: text }) => !/INSERT|UPDATE|DELETE/u.test(text)), "the store only reads");
});

// ─── Contribution contract ──────────────────────────────────────────────────

function validate(contribution, { reportType = "responses", rows = RESPONSE_ROWS, reserved = [] } = {}) {
    const keyName = reportType === "responses" ? "responseId" : "messageId";
    return validateReportContribution(contribution, {
        reportType,
        rowKeys:           new Map(rows.map(row => [String(row[keyName]), row[keyName]])),
        columnPrefix:      "ats_",
        reservedColumnIds: new Set(reserved),
    });
}

test("an empty or absent contribution is valid", () => {
    for (const contribution of [undefined, null, {}]) {
        assert.deepEqual(validate(contribution), {
            valid: true, contribution: { columns: [], values: [], rows: [] }, problems: [],
        });
    }
});

test("values accept scalars on declared columns, keyed by the report's rows", () => {
    const { valid, contribution } = validate({
        columns: [{ id: "ats_title", label: "Title" }, { id: "ats_score" }, { id: "ats_ok" }],
        values:  [
            { rowKey: "101", values: { ats_title: "A", ats_score: 2.5, ats_ok: true } },
            { rowKey: 102, values: { ats_title: null } },
        ],
    });

    assert.equal(valid, true);
    assert.deepEqual(contribution.columns, [
        { id: "ats_title", label: "Title" }, { id: "ats_score", label: null }, { id: "ats_ok", label: null },
    ]);
    assert.deepEqual(contribution.values.map(entry => entry.rowKey), [101, 102], "row keys keep the report's type");
});

test("the contract rejects what the generator could not merge", () => {
    const cases = [
        [{ extra: 1 }, "the contribution has unknown keys"],
        ["text", "the contribution must be an object"],
        [{ columns: [{ id: "other_title" }] }, "columns[0].id must be a snake_case id that starts with ats_"],
        [{ columns: [{ id: "ats_" }] }, "columns[0].id must be a snake_case id that starts with ats_"],
        [{ columns: [{ id: "ats_a" }, { id: "ats_a" }] }, "columns[1].id ats_a is repeated"],
        [{ columns: [{ id: "ats_a", label: 3 }] }, "columns[0].label must be a string"],
        [{ values: [{ rowKey: 999, values: {} }] }, "values[0].rowKey is not a row of the report"],
        [{ values: [{ rowKey: 101, values: {} }, { rowKey: "101", values: {} }] },
            "values[1].rowKey repeats an earlier entry"],
        [{ values: [{ rowKey: 101, values: { ats_unknown: 1 } }] }, "names undeclared column ats_unknown"],
        [{ columns: [{ id: "ats_a" }], values: [{ rowKey: 101, values: { ats_a: { nested: true } } }] },
            "values[0].values.ats_a must be a string"],
        [{ columns: [{ id: "ats_a" }], values: [{ rowKey: 101, values: { ats_a: [1] } }] },
            "values[0].values.ats_a must be a string"],
        [{ columns: [{ id: "ats_a" }], values: [{ rowKey: 101, values: { ats_a: Number.NaN } }] },
            "values[0].values.ats_a must be a string"],
        [{ columns: [{ id: "ats_a" }],
            values:  [{ rowKey: 101, values: { ats_a: "x".repeat(MAX_CONTRIBUTION_STRING_LENGTH + 1) } }] },
        "values[0].values.ats_a must be a string"],
        [{ rows: [] }, "rows are not accepted by the responses report"],
    ];

    for (const [contribution, fragment] of cases) {
        const { valid, contribution: normalized, problems } = validate(contribution);
        assert.equal(valid, false, fragment);
        assert.equal(normalized, null);
        assert.ok(problems.some(problem => problem.includes(fragment)),
            `expected "${fragment}", got ${JSON.stringify(problems)}`);
    }
});

test("the chat transcript accepts contributed rows and normalizes them", () => {
    const { valid, contribution, problems } = validate({
        columns: [{ id: "ats_visible" }],
        values:  [{ rowKey: 501, values: { ats_visible: true } }],
        rows:    [{
            phaseId:        2,
            itemInstanceId: 7,
            groupId:        4,
            time:           "2026-10-01T10:05:00Z",
            message:        "Evaluation",
            values:         { ats_visible: false },
        }, {
            phaseId: 2,
            time:    "2026-10-01T10:06:00Z",
        }],
    }, { reportType: "chat_transcript", rows: CHAT_ROWS });

    assert.deepEqual(problems, []);
    assert.equal(valid, true);
    assert.deepEqual(contribution.rows, [{
        phaseId:        2,
        itemInstanceId: 7,
        groupId:        4,
        time:           "2026-10-01T10:05:00.000Z",
        message:        "Evaluation",
        values:         { ats_visible: false },
    }, {
        phaseId:        2,
        itemInstanceId: null,
        groupId:        null,
        time:           "2026-10-01T10:06:00.000Z",
        message:        null,
        values:         {},
    }]);
});

test("a contributed row's itemInstanceId and groupId are positive integers or null", () => {
    const row = { phaseId: 2, time: "2026-10-01T10:05:00Z" };
    const { problems } = validate({
        rows: [{ ...row, itemInstanceId: 0, groupId: "4" }],
    }, { reportType: "chat_transcript", rows: CHAT_ROWS });

    assert.deepEqual(problems, [
        "rows[0].itemInstanceId must be a positive integer or null",
        "rows[0].groupId must be a positive integer or null",
    ]);
});

test("a contributed row with a v1 questionId is invalid (#1380)", () => {
    const { valid, problems } = validate({
        rows: [{ phaseId: 2, questionId: 7, time: "2026-10-01T10:05:00Z" }],
    }, { reportType: "chat_transcript", rows: CHAT_ROWS });

    assert.equal(valid, false);
    assert.deepEqual(problems, ["rows[0] has unknown keys"]);
});

test("contributed chat rows need a phase and a time, and carry only declared scalars", () => {
    const { valid, problems } = validate({
        rows: [
            { phaseId: 0, time: "not a date", message: 5, values: { ats_x: 1 }, userId: 31 },
        ],
    }, { reportType: "chat_transcript", rows: CHAT_ROWS });

    assert.equal(valid, false);
    assert.deepEqual(problems, [
        "rows[0] has unknown keys",
        "rows[0].phaseId must be a positive integer",
        "rows[0].time must be a date",
        `rows[0].message must be a string of at most ${MAX_CONTRIBUTION_STRING_LENGTH} characters or null`,
        "rows[0].values names undeclared column ats_x",
    ]);
});

test("a contributed row's authorName is a string or null, and absent stays absent (#1228)", () => {
    const row = { phaseId: 2, time: "2026-10-01T10:05:00Z" };
    const { valid, contribution, problems } = validate({
        rows: [
            { ...row, authorName: "Validator" },
            { ...row, authorName: null },
            { ...row, authorName: undefined },
            row,
        ],
    }, { reportType: "chat_transcript", rows: CHAT_ROWS });

    assert.deepEqual(problems, []);
    assert.equal(valid, true);
    assert.deepEqual(contribution.rows.map(normalized => [
        Object.hasOwn(normalized, "authorName"), normalized.authorName,
    ]), [[true, "Validator"], [true, null], [false, undefined], [false, undefined]]);

    for (const authorName of [0, false, {}, ["Validator"], "x".repeat(MAX_CONTRIBUTION_STRING_LENGTH + 1)]) {
        const invalid = validate({ rows: [{ ...row, authorName }] }, { reportType: "chat_transcript", rows: CHAT_ROWS });
        assert.equal(invalid.valid, false);
        assert.deepEqual(invalid.problems, [
            `rows[0].authorName must be a string of at most ${MAX_CONTRIBUTION_STRING_LENGTH} characters or null`,
        ]);
    }
});
