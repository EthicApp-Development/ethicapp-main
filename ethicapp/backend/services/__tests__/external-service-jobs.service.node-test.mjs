import assert from "node:assert/strict";
import test from "node:test";
import {
    ExternalServiceJobsService,
    isTerminalJobStatus,
    JOB_SOURCE_KIND,
    JOB_STATUS,
    normalizeJobSource,
    RESULT_STATUS,
    TERMINAL_JOB_STATUSES,
} from "../external-service-jobs.service.js";

const JOB_UUID    = "a1b2c3d4-0000-4000-8000-000000000001";
const RESULT_UUID = "a1b2c3d4-0000-4000-8000-000000000002";

// Returns a fake dbQuery that serves responses in call order and records calls.
function makeDbQueue(...responses) {
    const calls = [];
    let   index = 0;
    async function db(sql, params) {
        calls.push({ sql, params });
        const r = responses[index++];
        return Array.isArray(r) ? r : [];
    }
    db.calls = calls;
    return db;
}

// ─── createJob ───────────────────────────────────────────────────────────────

test("createJob: inserts with pending status and returns first row", async () => {
    const expected = {
        id:         JOB_UUID,
        service_id: "polyadic-devils-advocate",
        hook_name:  "chat-message-received",
        status:     JOB_STATUS.PENDING,
    };
    const db  = makeDbQueue([expected]);
    const svc = new ExternalServiceJobsService({ dbQuery: db });

    const result = await svc.createJob({
        serviceId: "polyadic-devils-advocate",
        hookName:  "chat-message-received",
        sessionId: 10,
        phaseId:   20,
    });

    assert.equal(result.id, JOB_UUID);
    assert.equal(result.status, JOB_STATUS.PENDING);

    const { sql, params } = db.calls[0];
    assert.ok(sql.includes("INSERT INTO external_service_jobs"));
    assert.equal(params[0], "polyadic-devils-advocate");
    assert.equal(params[1], "chat-message-received");
    assert.equal(params[2], JOB_STATUS.PENDING);
    assert.equal(params[3], 10);
    assert.equal(params[4], 20);
});

test("createJob: inserts the caller's id, or lets the database generate one", async () => {
    const db  = makeDbQueue([{ id: JOB_UUID }], [{ id: RESULT_UUID }]);
    const svc = new ExternalServiceJobsService({ dbQuery: db });

    await svc.createJob({ id: JOB_UUID, serviceId: "svc", hookName: "hook" });
    await svc.createJob({ serviceId: "svc", hookName: "hook" });

    assert.ok(db.calls[0].sql.includes("COALESCE($9::uuid, gen_random_uuid())"));
    assert.equal(db.calls[0].params[8], JOB_UUID);
    assert.equal(db.calls[1].params[8], null);
});

test("createJob: records the response or chat message the job processed (#946)", async () => {
    const db  = makeDbQueue([{ id: JOB_UUID }], [{ id: JOB_UUID }]);
    const svc = new ExternalServiceJobsService({ dbQuery: db });

    await svc.createJob({
        serviceId: "svc",
        hookName:  "student-response-submitted",
        source:    { kind: JOB_SOURCE_KIND.RESPONSE, id: 41 },
    });
    await svc.createJob({
        serviceId: "svc",
        hookName:  "chat-message-received",
        source:    { kind: JOB_SOURCE_KIND.CHAT_MESSAGE, id: "42" },
    });

    assert.doesNotMatch(db.calls[0].sql, /source_kind|source_id/u);
    // item_instance_id, response_id, chat_message_id and chat_room_id (V56,
    // #1376): a source names the response or message.
    assert.deepEqual(db.calls[0].params.slice(9), [null, 41, null, null]);
    assert.deepEqual(db.calls[1].params.slice(9), [null, null, 42, null]);
});

test("createJob: records the item instance, response, message and room of a v2 context (#1376)", async () => {
    const db  = makeDbQueue([{ id: JOB_UUID }], [{ id: JOB_UUID }]);
    const svc = new ExternalServiceJobsService({ dbQuery: db });

    await svc.createJob({
        serviceId:      "svc",
        hookName:       "student-response-submitted",
        sessionId:      10,
        phaseId:        20,
        groupId:        30,
        userId:         40,
        itemInstanceId: 501,
        responseId:     "9001",
        source:         { kind: JOB_SOURCE_KIND.RESPONSE, id: 9001 },
    });
    await svc.createJob({
        serviceId:     "svc",
        hookName:      "chat-message-received",
        chatRoomId:    88,
        chatMessageId: 4242,
        questionId:    7,
    });

    const [response, message] = db.calls;
    assert.match(response.sql, /item_instance_id, response_id, chat_message_id, chat_room_id\)/u);
    assert.doesNotMatch(response.sql, /question_id/u, "question_id is no longer written");
    assert.deepEqual(response.params.slice(3, 7), [10, 20, 30, 40]);
    assert.deepEqual(response.params.slice(9), [501, 9001, null, null]);
    assert.deepEqual(message.params.slice(9), [null, null, 4242, 88]);
    assert.equal(message.params.includes(7), false);
});

test("createJob: records no source for other hooks or an invalid one (#946)", async () => {
    const invalidSources = [
        undefined,
        null,
        { kind: "response" },
        { kind: "response", id: 0 },
        { kind: "response", id: -3 },
        { kind: "response", id: 1.5 },
        { kind: "response", id: "abc" },
        { kind: "case", id: 4 },
        { id: 4 },
    ];
    const db  = makeDbQueue(...invalidSources.map(() => [{ id: JOB_UUID }]));
    const svc = new ExternalServiceJobsService({ dbQuery: db });

    for (const source of invalidSources) {
        await svc.createJob({ serviceId: "svc", hookName: "phase-started", source });
    }

    assert.equal(db.calls.length, invalidSources.length);
    for (const { params } of db.calls) {
        assert.deepEqual(params.slice(9), [null, null, null, null]);
    }
});

test("normalizeJobSource: keeps a known kind with a positive integer id", () => {
    assert.deepEqual(normalizeJobSource({ kind: "response", id: 5 }), { kind: "response", id: 5 });
    assert.deepEqual(normalizeJobSource({ kind: "chat_message", id: "6" }),
        { kind: "chat_message", id: 6 });
    assert.equal(normalizeJobSource({ kind: "chat_message", id: null }), null);
    assert.equal(normalizeJobSource({ kind: "other", id: 6 }), null);
});

test("createJob: returns null when db returns empty rows", async () => {
    const db  = makeDbQueue([]);
    const svc = new ExternalServiceJobsService({ dbQuery: db });

    const result = await svc.createJob({ serviceId: "svc", hookName: "hook" });
    assert.equal(result, null);
});

// ─── updateJobStatus ──────────────────────────────────────────────────────────

test("updateJobStatus: dispatched — includes dispatched_at param", async () => {
    const db  = makeDbQueue([]);
    const svc = new ExternalServiceJobsService({ dbQuery: db });

    const ts = new Date().toISOString();
    await svc.updateJobStatus(JOB_UUID, JOB_STATUS.DISPATCHED, { dispatchedAt: ts });

    const { sql, params } = db.calls[0];
    assert.ok(sql.includes("UPDATE external_service_jobs"));
    assert.ok(sql.includes("dispatched_at"));
    assert.equal(params[0], JOB_UUID);
    assert.equal(params[1], JOB_STATUS.DISPATCHED);
    assert.equal(params[3], ts);
});

test("updateJobStatus: completed — includes completed_at param", async () => {
    const db  = makeDbQueue([]);
    const svc = new ExternalServiceJobsService({ dbQuery: db });

    const ts = new Date().toISOString();
    await svc.updateJobStatus(JOB_UUID, JOB_STATUS.COMPLETED, { completedAt: ts });

    const { sql, params } = db.calls[0];
    assert.ok(sql.includes("completed_at"));
    assert.equal(params[3], ts);
});

test("updateJobStatus: no optional timestamps — sql omits timestamp columns", async () => {
    const db  = makeDbQueue([]);
    const svc = new ExternalServiceJobsService({ dbQuery: db });

    await svc.updateJobStatus(JOB_UUID, JOB_STATUS.FAILED);

    const { sql, params } = db.calls[0];
    assert.ok(!sql.includes("dispatched_at"));
    assert.ok(!sql.includes("completed_at"));
    assert.equal(params.length, 3);
});

test("updateJobStatus: a cancelled job keeps its status (epic #1414)", async () => {
    const db  = makeDbQueue([]);
    const svc = new ExternalServiceJobsService({ dbQuery: db });

    await svc.updateJobStatus(JOB_UUID, JOB_STATUS.COMPLETED, { completedAt: "2026-12-23T10:00:00Z" });

    const { sql, params } = db.calls[0];
    assert.match(sql.replace(/\s+/g, " "), /WHERE id = \$1 AND status <> \$3 RETURNING id/u);
    assert.equal(params[2], JOB_STATUS.CANCELLED);
});

test("updateJobStatus: resolves to whether the job changed, false for a cancelled one (epic #1414)", async () => {
    const svc = new ExternalServiceJobsService({ dbQuery: makeDbQueue([{ id: JOB_UUID }], []) });

    assert.equal(await svc.updateJobStatus(JOB_UUID, JOB_STATUS.COMPLETED), true);
    assert.equal(await svc.updateJobStatus(JOB_UUID, JOB_STATUS.COMPLETED), false);
});

test("JOB_STATUS.CANCELLED is a terminal status (epic #1414)", () => {
    assert.equal(JOB_STATUS.CANCELLED, "cancelled");
    assert.ok(TERMINAL_JOB_STATUSES.includes(JOB_STATUS.CANCELLED));
    assert.equal(isTerminalJobStatus(JOB_STATUS.CANCELLED), true);
    for (const status of [JOB_STATUS.PENDING, JOB_STATUS.DISPATCHED, JOB_STATUS.CALLBACK_RECEIVED,
        JOB_STATUS.OPEN]) {
        assert.equal(isTerminalJobStatus(status), false, status);
    }
});

// ─── recordProviderReference ─────────────────────────────────────────────────

test("recordProviderReference: sets provider_reference on job", async () => {
    const db  = makeDbQueue([]);
    const svc = new ExternalServiceJobsService({ dbQuery: db });

    await svc.recordProviderReference(JOB_UUID, "provider-job-42");

    const { sql, params } = db.calls[0];
    assert.ok(sql.includes("provider_reference"));
    assert.equal(params[0], JOB_UUID);
    assert.equal(params[1], "provider-job-42");
});

// ─── createResult ─────────────────────────────────────────────────────────────

test("createResult: matching correlationId — resolves job, records it pending, no job update", async () => {
    const jobRow    = {
        id:         JOB_UUID,
        session_id: null,
        phase_id:   null,
        group_id:   null,
        user_id:    null,
    };
    const resultRow = {
        id:             RESULT_UUID,
        job_id:         JOB_UUID,
        correlation_id: JOB_UUID,
        status:         RESULT_STATUS.CALLBACK_RECEIVED,
    };
    // call 0: job lookup; call 1: insert result. The job is only advanced
    // when the result is claimed (#815).
    const db  = makeDbQueue([jobRow], [resultRow]);
    const svc = new ExternalServiceJobsService({ dbQuery: db });

    const result = await svc.createResult({
        correlationId: JOB_UUID,
        serviceId:     "polyadic-devils-advocate",
        rawPayload:    { room: "r1", evaluations: [] },
    });

    assert.equal(result.status, RESULT_STATUS.CALLBACK_RECEIVED);
    assert.equal(result.job_id, JOB_UUID);
    assert.equal(db.calls.length, 2);

    // call 0: SELECT includes service_id guard
    assert.ok(db.calls[0].sql.includes("service_id = $2"));
    assert.equal(db.calls[0].params[0], JOB_UUID);
    assert.equal(db.calls[0].params[1], "polyadic-devils-advocate");

    // call 1: INSERT result, unconsumed
    assert.ok(db.calls[1].sql.includes("INSERT INTO external_service_results"));
    assert.equal(db.calls[1].params[4], RESULT_STATUS.PENDING);
});

test("createResult: returns the matched job's context as the trusted destination", async () => {
    const jobRow = {
        id:               JOB_UUID,
        status:           JOB_STATUS.DISPATCHED,
        session_id:       1,
        phase_id:         2,
        group_id:         4,
        user_id:          5,
        item_instance_id: 6,
        response_id:      7,
        chat_message_id:  null,
        chat_room_id:     null,
    };
    const db  = makeDbQueue([jobRow], [{ id: RESULT_UUID, job_id: JOB_UUID }], []);
    const svc = new ExternalServiceJobsService({ dbQuery: db });

    const result = await svc.createResult({
        correlationId: JOB_UUID,
        serviceId:     "polyadic-devils-advocate",
        sessionId:     99,
        rawPayload:    {},
    });

    assert.deepEqual({ ...result.job }, {
        id:                     JOB_UUID,
        sessionId:              1,
        phaseId:                2,
        groupId:                4,
        userId:                 5,
        itemInstanceId:         6,
        responseId:             7,
        chatMessageId:          null,
        chatRoomId:             null,
        kind:                   "hook",
        status:                 JOB_STATUS.DISPATCHED,
        source:                 { kind: JOB_SOURCE_KIND.RESPONSE, id: 7 },
        itemInstanceSuperseded: false,
        chatRoomClosed:         false,
    });
});

test("createResult: the job context says whether a restart replaced its item or room (epic #1414)", async () => {
    const jobRow = {
        id:                       JOB_UUID,
        status:                   JOB_STATUS.CALLBACK_RECEIVED,
        session_id:               1,
        phase_id:                 2,
        item_instance_id:         6,
        chat_room_id:             8,
        item_instance_superseded: true,
        chat_room_closed:         true,
    };
    const db  = makeDbQueue([jobRow], [{ id: RESULT_UUID, job_id: JOB_UUID }]);
    const svc = new ExternalServiceJobsService({ dbQuery: db });

    const result = await svc.createResult({
        correlationId: JOB_UUID,
        serviceId:     "argumentation-tutor-system",
        rawPayload:    {},
    });

    const select = db.calls[0].sql.replace(/\s+/g, " ");
    assert.match(select, /ii\.superseded_at IS NOT NULL\s*\) AS item_instance_superseded/u);
    assert.match(select, /cr\.closed_at IS NOT NULL\s*\) AS chat_room_closed/u);
    assert.equal(result.job.itemInstanceSuperseded, true);
    assert.equal(result.job.chatRoomClosed, true);
});

test("createResult: the job context carries the source the job processed (#946)", async () => {
    const jobRow = {
        id:              JOB_UUID,
        status:          JOB_STATUS.DISPATCHED,
        session_id:      1,
        phase_id:        2,
        group_id:        4,
        user_id:         5,
        chat_message_id: "77",
    };
    const db  = makeDbQueue([jobRow], [{ id: RESULT_UUID, job_id: JOB_UUID }], []);
    const svc = new ExternalServiceJobsService({ dbQuery: db });

    const result = await svc.createResult({
        correlationId: JOB_UUID,
        serviceId:     "polyadic-devils-advocate",
        rawPayload:    {},
    });

    assert.doesNotMatch(db.calls[0].sql, /source_kind|source_id/u);
    assert.deepEqual(result.job.source, { kind: JOB_SOURCE_KIND.CHAT_MESSAGE, id: 77 });
});

test("createResult: no job context without a matching job", async () => {
    const db  = makeDbQueue([], [], [{ id: RESULT_UUID, job_id: null }]);
    const svc = new ExternalServiceJobsService({ dbQuery: db });

    const result = await svc.createResult({
        correlationId: JOB_UUID,
        serviceId:     "polyadic-devils-advocate",
        rawPayload:    {},
    });

    assert.equal(result.job, undefined);
    assert.equal(result.correlates_other_service, undefined);
});

test("createResult: propagates job context to result when caller omits it", async () => {
    const jobRow    = {
        id:               JOB_UUID,
        session_id:       10,
        phase_id:         20,
        group_id:         40,
        user_id:          99,
        item_instance_id: 501,
        response_id:      9001,
        chat_message_id:  null,
        chat_room_id:     88,
    };
    const resultRow = {
        id:     RESULT_UUID,
        job_id: JOB_UUID,
        status: RESULT_STATUS.CALLBACK_RECEIVED,
    };
    const db  = makeDbQueue([jobRow], [resultRow], []);
    const svc = new ExternalServiceJobsService({ dbQuery: db });

    await svc.createResult({
        correlationId: JOB_UUID,
        serviceId:     "polyadic-devils-advocate",
        rawPayload:    {},
    });

    // INSERT params: $6=sessionId, $7=phaseId, $8=groupId, $9=userId, and
    // the references the result reads from its job (#1376): $12 to $15.
    const { sql, params: insertParams } = db.calls[1];
    assert.doesNotMatch(sql, /question_id/u);
    assert.equal(insertParams[5],  10);
    assert.equal(insertParams[6],  20);
    assert.equal(insertParams[7],  40);
    assert.equal(insertParams[8],  99);
    assert.deepEqual(insertParams.slice(11), [501, 9001, null, 88]);
});

test("createResult: caller-provided context takes precedence over job context", async () => {
    const jobRow    = {
        id:         JOB_UUID,
        session_id: 10,
        phase_id:   20,
        group_id:   null,
        user_id:    null,
    };
    const resultRow = {
        id:     RESULT_UUID,
        job_id: JOB_UUID,
        status: RESULT_STATUS.CALLBACK_RECEIVED,
    };
    const db  = makeDbQueue([jobRow], [resultRow], []);
    const svc = new ExternalServiceJobsService({ dbQuery: db });

    await svc.createResult({
        correlationId: JOB_UUID,
        serviceId:     "polyadic-devils-advocate",
        rawPayload:    {},
        sessionId:     99,
    });

    // Caller passed sessionId=99; job has session_id=10. Caller wins.
    assert.equal(db.calls[1].params[5], 99);
    // phaseId not passed by caller; falls back to job's phase_id=20.
    assert.equal(db.calls[1].params[6], 20);
});

test("createResult: cross-service correlationId — unknown-correlation, no job update", async () => {
    // Job lookup returns empty when service_id doesn't match; the second lookup
    // finds the UUID under another service, which the result reports (#815).
    const resultRow = { id: RESULT_UUID, job_id: null, status: RESULT_STATUS.UNKNOWN_CORRELATION };
    const db  = makeDbQueue([], [{ "?column?": 1 }], [resultRow]);
    const svc = new ExternalServiceJobsService({ dbQuery: db });

    const result = await svc.createResult({
        correlationId: JOB_UUID,
        serviceId:     "argumentation-tutor-system",
        rawPayload:    {},
    });

    assert.equal(result.status, RESULT_STATUS.UNKNOWN_CORRELATION);
    assert.equal(result.correlates_other_service, true);
    assert.equal(db.calls.length, 3);
    assert.equal(db.calls[0].params[1], "argumentation-tutor-system");
    assert.deepEqual(db.calls[1].params, [JOB_UUID]);
});

test("createResult: unknown correlationId — unknown-correlation, no job update", async () => {
    const resultRow = {
        id:             RESULT_UUID,
        job_id:         null,
        correlation_id: "unknown-id",
        status:         RESULT_STATUS.UNKNOWN_CORRELATION,
    };
    // call 0: job lookup returns nothing; call 1: no job of any service;
    // call 2: insert result
    const db  = makeDbQueue([], [], [resultRow]);
    const svc = new ExternalServiceJobsService({ dbQuery: db });

    const result = await svc.createResult({
        correlationId: "unknown-id",
        serviceId:     "polyadic-devils-advocate",
        rawPayload:    { data: 1 },
    });

    assert.equal(result.status, RESULT_STATUS.UNKNOWN_CORRELATION);
    assert.equal(result.job_id, null);
    assert.equal(result.correlates_other_service, undefined);
    assert.equal(db.calls.length, 3);
    assert.equal(db.calls[2].params[4], RESULT_STATUS.PENDING);
});

test("createResult: null correlationId — skips job lookup, unknown-correlation", async () => {
    const resultRow = {
        id:     RESULT_UUID,
        job_id: null,
        status: RESULT_STATUS.UNKNOWN_CORRELATION,
    };
    const db  = makeDbQueue([resultRow]);
    const svc = new ExternalServiceJobsService({ dbQuery: db });

    await svc.createResult({
        correlationId: null,
        serviceId:     "argumentation-tutor-system",
        rawPayload:    {},
    });

    // Only the INSERT call; no SELECT because correlationId is null
    assert.equal(db.calls.length, 1);
    assert.ok(db.calls[0].sql.includes("INSERT INTO external_service_results"));
});

test("createResult: terminal job without eventId — is_duplicate true (backward-compat fallback)", async () => {
    const jobRow    = {
        id:         JOB_UUID,
        status:     JOB_STATUS.COMPLETED,
        session_id: null,
        phase_id:   null,
        group_id:   null,
        user_id:    null,
    };
    const resultRow = { id: RESULT_UUID, job_id: JOB_UUID, status: RESULT_STATUS.CALLBACK_RECEIVED };
    // Only 2 calls expected: SELECT + INSERT; no UPDATE because job is terminal.
    const db  = makeDbQueue([jobRow], [resultRow]);
    const svc = new ExternalServiceJobsService({ dbQuery: db });

    const result = await svc.createResult({
        correlationId: JOB_UUID,
        serviceId:     "polyadic-devils-advocate",
        rawPayload:    {},
    });

    assert.equal(db.calls.length, 2, "should not UPDATE when job is already terminal");
    assert.equal(result.is_duplicate,     true, "terminal state triggers duplicate when no eventId");
    assert.equal(result.job_prior_status, JOB_STATUS.COMPLETED);
});

test("createResult: cancelled job without eventId — not a duplicate, so it is stored and discarded (epic #1414)", async () => {
    const jobRow    = { id: JOB_UUID, status: JOB_STATUS.CANCELLED };
    const resultRow = { id: RESULT_UUID, job_id: JOB_UUID, status: RESULT_STATUS.PENDING };
    const db  = makeDbQueue([jobRow], [resultRow]);
    const svc = new ExternalServiceJobsService({ dbQuery: db });

    const result = await svc.createResult({
        correlationId: JOB_UUID,
        serviceId:     "argumentation-tutor-system",
        rawPayload:    {},
    });

    assert.equal(result.is_duplicate, false);
    assert.equal(result.job_prior_status, JOB_STATUS.CANCELLED);
    assert.equal(result.job.status, JOB_STATUS.CANCELLED);
});

test("createResult: non-terminal job without eventId — is_duplicate false, job not advanced on receipt", async () => {
    const jobRow    = {
        id:         JOB_UUID,
        status:     JOB_STATUS.DISPATCHED,
        session_id: null,
        phase_id:   null,
        group_id:   null,
        user_id:    null,
    };
    const resultRow = { id: RESULT_UUID, job_id: JOB_UUID, status: RESULT_STATUS.CALLBACK_RECEIVED };
    const db  = makeDbQueue([jobRow], [resultRow]);
    const svc = new ExternalServiceJobsService({ dbQuery: db });

    const result = await svc.createResult({
        correlationId: JOB_UUID,
        serviceId:     "polyadic-devils-advocate",
        rawPayload:    {},
    });

    assert.equal(db.calls.length, 2, "the job is advanced by claimResult()");
    assert.equal(result.is_duplicate,     false, "non-terminal job: not a duplicate");
    assert.equal(result.job_prior_status, JOB_STATUS.DISPATCHED);
});

test("createResult: with eventId, first delivery — inserts row and is_duplicate not set", async () => {
    const EVENT_UUID = "e1e2e3e4-0000-4000-8000-000000000099";
    const resultRow  = { id: RESULT_UUID, job_id: null, status: RESULT_STATUS.UNKNOWN_CORRELATION };
    // No correlationId → only 1 call: INSERT (no job SELECT, no job UPDATE)
    const db  = makeDbQueue([resultRow]);
    const svc = new ExternalServiceJobsService({ dbQuery: db });

    const result = await svc.createResult({
        correlationId: null,
        serviceId:     "polyadic-devils-advocate",
        rawPayload:    {},
        eventId:       EVENT_UUID,
    });

    assert.equal(db.calls.length, 1);
    assert.ok(db.calls[0].sql.includes("INSERT INTO external_service_results"));
    assert.ok(db.calls[0].sql.includes("ON CONFLICT"), "INSERT must include ON CONFLICT clause");
    assert.equal(db.calls[0].params[10], EVENT_UUID, "event_id passed as $11");
    assert.deepEqual(db.calls[0].params.slice(11), [null, null, null, null],
        "a result without a job references nothing");
    assert.equal(result?.is_duplicate, undefined);
});

test("createResult: with eventId, conflict — a consumed existing row is a duplicate", async () => {
    const EVENT_UUID  = "e1e2e3e4-0000-4000-8000-000000000099";
    const existingRow = { id: RESULT_UUID, job_id: JOB_UUID, status: RESULT_STATUS.CALLBACK_RECEIVED };
    // call 0: INSERT returns [] (ON CONFLICT DO NOTHING hit); call 1: SELECT existing row
    const db  = makeDbQueue([], [existingRow]);
    const svc = new ExternalServiceJobsService({ dbQuery: db });

    const result = await svc.createResult({
        correlationId: null,
        serviceId:     "polyadic-devils-advocate",
        rawPayload:    {},
        eventId:       EVENT_UUID,
    });

    assert.equal(db.calls.length, 2);
    assert.ok(db.calls[1].sql.includes("event_id = $2"), "fallback SELECT must query by event_id");
    assert.equal(db.calls[1].params[0], "polyadic-devils-advocate");
    assert.equal(db.calls[1].params[1], EVENT_UUID);
    assert.equal(result?.is_duplicate, true);
    assert.equal(result?.id, RESULT_UUID);
});

test("createResult: with eventId, conflict — a pending existing row is processed again (#815)", async () => {
    const EVENT_UUID  = "e1e2e3e4-0000-4000-8000-000000000099";
    const existingRow = { id: RESULT_UUID, job_id: null, status: RESULT_STATUS.PENDING };
    // job lookup, other-service lookup, INSERT (conflict), SELECT existing
    const db  = makeDbQueue([], [], [], [existingRow]);
    const svc = new ExternalServiceJobsService({ dbQuery: db });

    const result = await svc.createResult({
        correlationId: JOB_UUID,
        serviceId:     "polyadic-devils-advocate",
        rawPayload:    {},
        eventId:       EVENT_UUID,
    });

    assert.equal(result.is_duplicate, undefined);
    assert.equal(result.is_retry, true);
    assert.equal(result.id, RESULT_UUID);
    assert.equal(result.correlation_id, JOB_UUID, "this attempt's correlation");
    assert.equal(db.calls.length, 4, "no write besides the conflicting INSERT");
});

test("claimResult: one conditional UPDATE, then the job is advanced", async () => {
    const claimedRow = { id: RESULT_UUID, job_id: JOB_UUID, status: RESULT_STATUS.CALLBACK_RECEIVED };
    const db  = makeDbQueue([claimedRow], []);
    const svc = new ExternalServiceJobsService({ dbQuery: db });

    const claimed = await svc.claimResult({
        id: RESULT_UUID, job_id: JOB_UUID, correlation_id: JOB_UUID, job_prior_status: JOB_STATUS.DISPATCHED,
    });

    assert.deepEqual(claimed, claimedRow);
    assert.ok(db.calls[0].sql.includes("WHERE id = $1 AND status = $5"));
    assert.deepEqual(db.calls[0].params, [
        RESULT_UUID, RESULT_STATUS.CALLBACK_RECEIVED, JOB_UUID, JOB_UUID, RESULT_STATUS.PENDING,
    ]);
    assert.ok(db.calls[1].sql.includes("UPDATE external_service_jobs"));
    assert.equal(db.calls[1].params[1], JOB_STATUS.CALLBACK_RECEIVED);
    // A job cancelled since it was read is not advanced (epic #1414).
    assert.ok(db.calls[1].sql.includes("status <> ALL($3::text[])"));
    assert.ok(db.calls[1].params[2].includes(JOB_STATUS.CANCELLED));
});

test("claimResult: null when another attempt consumed it; no job update", async () => {
    const db  = makeDbQueue([]);
    const svc = new ExternalServiceJobsService({ dbQuery: db });

    assert.equal(await svc.claimResult({ id: RESULT_UUID, job_id: null }), null);
    assert.equal(db.calls.length, 1);
    assert.equal(db.calls[0].params[1], RESULT_STATUS.UNKNOWN_CORRELATION);
});

test("claimResult: a terminal job is not advanced", async () => {
    const db  = makeDbQueue([{ id: RESULT_UUID }]);
    const svc = new ExternalServiceJobsService({ dbQuery: db });

    await svc.claimResult({ id: RESULT_UUID, job_id: JOB_UUID, job_prior_status: JOB_STATUS.COMPLETED });
    assert.equal(db.calls.length, 1);
});

test("claimResult: a cancelled job is not advanced (epic #1414)", async () => {
    const db  = makeDbQueue([{ id: RESULT_UUID }]);
    const svc = new ExternalServiceJobsService({ dbQuery: db });

    await svc.claimResult({ id: RESULT_UUID, job_id: JOB_UUID, job_prior_status: JOB_STATUS.CANCELLED });
    assert.equal(db.calls.length, 1);
});

test("discardResult: consumes a pending result with its discard, and never touches the job (epic #1414)", async () => {
    const consumedRow = { id: RESULT_UUID, job_id: JOB_UUID, status: RESULT_STATUS.COMPLETED };
    const db  = makeDbQueue([consumedRow]);
    const svc = new ExternalServiceJobsService({ dbQuery: db });
    const adapterResult = { hook: "callback-received", status: "discarded", discarded: "job-cancelled" };

    const consumed = await svc.discardResult(
        { id: RESULT_UUID, job_id: JOB_UUID, correlation_id: JOB_UUID },
        adapterResult
    );

    assert.deepEqual(consumed, consumedRow);
    assert.equal(db.calls.length, 1);
    const sql = db.calls[0].sql.replace(/\s+/g, " ");
    assert.match(sql, /^UPDATE external_service_results SET status = \$2, job_id = \$3/u);
    assert.match(sql, /adapter_result = \$6::jsonb, processed_at = now\(\)/u);
    assert.match(sql, /WHERE id = \$1 AND status = \$5/u);
    assert.deepEqual(db.calls[0].params, [
        RESULT_UUID, RESULT_STATUS.COMPLETED, JOB_UUID, JOB_UUID, RESULT_STATUS.PENDING,
        JSON.stringify(adapterResult),
    ]);
});

test("discardResult: null when another attempt consumed it", async () => {
    const db  = makeDbQueue([]);
    const svc = new ExternalServiceJobsService({ dbQuery: db });

    assert.equal(await svc.discardResult({ id: RESULT_UUID, job_id: JOB_UUID }, {}), null);
});

test("createResult: null eventId with conflict-returning empty INSERT — not treated as duplicate", async () => {
    // Without eventId the ON CONFLICT clause never fires, but even if INSERT returned []
    // for some other reason, we should not do the fallback SELECT.
    const db  = makeDbQueue([]);
    const svc = new ExternalServiceJobsService({ dbQuery: db });

    const result = await svc.createResult({
        correlationId: null,
        serviceId:     "polyadic-devils-advocate",
        rawPayload:    {},
        eventId:       null,
    });

    assert.equal(db.calls.length, 1, "no fallback SELECT when eventId is null");
    assert.equal(result, null);
});

// ─── updateResult ─────────────────────────────────────────────────────────────

test("updateResult: sets status, sanitizedPayload, and adapterResult", async () => {
    const db  = makeDbQueue([]);
    const svc = new ExternalServiceJobsService({ dbQuery: db });

    const sanitized = { summary: "Good argument." };
    const outcome   = { published: true };
    await svc.updateResult(RESULT_UUID, {
        status:           RESULT_STATUS.COMPLETED,
        sanitizedPayload: sanitized,
        adapterResult:    outcome,
    });

    const { sql, params } = db.calls[0];
    assert.ok(sql.includes("UPDATE external_service_results"));
    assert.ok(sql.includes("sanitized_payload"));
    assert.ok(sql.includes("adapter_result"));
    assert.equal(params[0], RESULT_UUID);
    assert.equal(params[1], RESULT_STATUS.COMPLETED);
    assert.deepEqual(params[2], sanitized);
    assert.deepEqual(params[3], outcome);
});

test("updateResult: omits sanitizedPayload and adapterResult when not provided", async () => {
    const db  = makeDbQueue([]);
    const svc = new ExternalServiceJobsService({ dbQuery: db });

    await svc.updateResult(RESULT_UUID, { status: RESULT_STATUS.FAILED });

    const { sql, params } = db.calls[0];
    assert.ok(!sql.includes("sanitized_payload"));
    assert.ok(!sql.includes("adapter_result"));
    assert.equal(params.length, 2);
});

// ─── recordInstantiationReport (#737) ────────────────────────────────────────

test("recordInstantiationReport: stores the report as jsonb on the job", async () => {
    const db  = makeDbQueue([]);
    const svc = new ExternalServiceJobsService({ dbQuery: db });
    const report = { warnings: [{ field: "model", verdict: "deprecated" }], degraded: false };

    await svc.recordInstantiationReport(JOB_UUID, report);

    assert.equal(db.calls.length, 1);
    assert.match(db.calls[0].sql, /SET instantiation_report = \$2::jsonb/u);
    assert.deepEqual(db.calls[0].params, [JOB_UUID, JSON.stringify(report)]);
});


// ─── readReplacedReferences (#1430) ──────────────────────────────────────────

test("readReplacedReferences: locks the instance and the room FOR SHARE and reads both", async () => {
    const db  = makeDbQueue([{ item_instance_superseded: true, chat_room_closed: false }]);
    const svc = new ExternalServiceJobsService({ dbQuery: db });

    const replaced = await svc.readReplacedReferences({ itemInstanceId: 4, chatRoomId: 3 });

    assert.deepEqual(replaced, { itemInstanceSuperseded: true, chatRoomClosed: false });
    assert.deepEqual(db.calls[0].params, [4, 3]);
    assert.match(db.calls[0].sql, /FROM item_instances\s+WHERE id = \$1::integer\s+FOR SHARE/u);
    assert.match(db.calls[0].sql, /FROM chat_rooms\s+WHERE id = \$2::integer\s+FOR SHARE/u);
});

test("readReplacedReferences: an absent id, or no row, is neither superseded nor closed", async () => {
    const db  = makeDbQueue([]);
    const svc = new ExternalServiceJobsService({ dbQuery: db });

    assert.deepEqual(await svc.readReplacedReferences({ chatRoomId: 3 }),
        { itemInstanceSuperseded: false, chatRoomClosed: false });
    assert.deepEqual(db.calls[0].params, [null, 3]);
});
