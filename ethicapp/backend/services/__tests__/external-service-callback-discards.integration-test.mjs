// Integration tests for what a phase restart leaves to the AI services
// (epic #1414, #1419), against a real PostgreSQL database with migrations V1
// to V59 applied: the `cancelled` job status (V59), the job context's reads
// of `item_instances.superseded_at` and `chat_rooms.closed_at` (V56), the
// conditional job updates and the discard of late callbacks cannot be
// checked with fakes.
//
// The restart itself (sub-issue #1417) is simulated by its writes: the
// phase's item instance superseded and a new one materialized, its chat room
// closed and a new one opened, and the pending and dispatched hook jobs of
// the old instance and room cancelled.
//
// Run with `npm run test:integration`, setting ETHICAPP_INTEGRATION_DATABASE_URL
// to a disposable database.

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import pg from "pg";

import {
    ExternalServiceJobsService,
    JOB_STATUS,
    RESULT_STATUS,
} from "../external-service-jobs.service.js";
import { ExternalServiceRoomJobsService } from "../external-service-room-jobs.service.js";
import { ExternalServicesRegistry } from "../external-services.service.js";
import { getCallbackTarget } from "../../external-services/adapters/polyadic-bridge.adapter.js";
import { createCallbackReferenceLoader } from "../../helpers/callback-destination.js";
import { listSessionTutorModes } from "../../helpers/tutor-mode-records.js";
import { createFixtures } from "../../controllers/activities/__tests__/item-response-fixtures.mjs";

const DATABASE_URL = process.env.ETHICAPP_INTEGRATION_DATABASE_URL;
const SKIP_REASON = DATABASE_URL
    ? false
    : "ETHICAPP_INTEGRATION_DATABASE_URL is not set; integration tests skipped.";

let pool = null;

function getPool() {
    pool ??= new pg.Pool({ connectionString: DATABASE_URL, max: 10 });
    return pool;
}

const dbQuery = async (sql, params = []) => (await getPool().query(sql, params)).rows;

test.after(async () => {
    await pool?.end();
});

const fixtures = createFixtures(dbQuery);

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

// A team phase of a new activity with one group, its open chat room, its
// item instance and a participant's response to it.
async function createRunningPhase() {
    const teacher = await fixtures.createUser("P");
    const students = [await fixtures.createUser("A"), await fixtures.createUser("A")];
    const activity = await fixtures.createActivity(teacher, students, [{ mode: "team" }]);
    const phase = await fixtures.startPhase(activity, "teacher", { groupMembers: students });
    const [room] = await dbQuery(`
        INSERT INTO chat_rooms (session_id, phase_id, group_id)
        VALUES ($1, $2, $3) RETURNING id;
    `, [activity.sessionId, phase.id, phase.groupId]);
    const [response] = await dbQuery(`
        INSERT INTO responses (item_instance_id, user_id, group_id, response_schema, body,
                               item_revision, iteration)
        VALUES ($1, $2, $3, 'semantic-differential-response/v1',
                '{"value": 3, "justification": "Old run."}', 1, 1)
        RETURNING id;
    `, [phase.itemInstanceId, students[0].uid, phase.groupId]);
    return {
        activity,
        sessionId:      activity.sessionId,
        phaseId:        phase.id,
        groupId:        phase.groupId,
        userId:         students[0].uid,
        itemInstanceId: phase.itemInstanceId,
        chatRoomId:     Number(room.id),
        responseId:     Number(response.id),
    };
}

// What a restart's transaction writes for the AI services (contract 2 of
// the epic's wave 2): returns the new instance and room, and how many jobs
// it cancelled.
async function restart(run) {
    await dbQuery("UPDATE item_instances SET superseded_at = now() WHERE id = $1;",
        [run.itemInstanceId]);
    const newItemInstanceId = await fixtures.addItemInstance(run.activity, run.phaseId, 1);
    await dbQuery("UPDATE chat_rooms SET closed_at = now() WHERE id = $1;", [run.chatRoomId]);
    const [room] = await dbQuery(`
        INSERT INTO chat_rooms (session_id, phase_id, group_id)
        VALUES ($1, $2, $3) RETURNING id;
    `, [run.sessionId, run.phaseId, run.groupId]);
    const cancelled = await dbQuery(`
        UPDATE external_service_jobs
        SET status = 'cancelled', updated_at = now()
        WHERE status IN ('pending', 'dispatched')
          AND kind = 'hook'
          AND (item_instance_id = $1 OR chat_room_id = $2)
        RETURNING id;
    `, [run.itemInstanceId, run.chatRoomId]);
    return { newItemInstanceId, newChatRoomId: Number(room.id), cancelledJobs: cancelled.length };
}

async function jobStatus(id) {
    return (await dbQuery("SELECT status FROM external_service_jobs WHERE id = $1;", [id]))[0].status;
}

async function resultRow(id) {
    return (await dbQuery(`
        SELECT status, job_id, item_instance_id, chat_room_id, raw_payload, adapter_result,
               processed_at
        FROM external_service_results
        WHERE id = $1;
    `, [id]))[0];
}

// The registry with a spy handler for `serviceId`, over the real tables.
function makeRegistry(serviceId, run) {
    const jobs = new ExternalServiceJobsService({ dbQuery });
    const roomJobs = new ExternalServiceRoomJobsService({ dbQuery });
    const registry = new ExternalServicesRegistry({
        jobsService:                jobs,
        roomJobsService:            roomJobs,
        developmentAdapters:        false,
        callbackDestinationLookups: {
            // The restarted phase is still the session's active phase.
            loadPhaseState: async () => ({ launched: true, status: 2, current_stage: run.phaseId }),
            loadReferences: createCallbackReferenceLoader({ getDb: async () => getPool() }),
        },
    });
    registry.initialized = true;
    registry.services.set(serviceId, {
        id:           serviceId,
        development:  false,
        requires:     ["polyadic-agent"],
        hooks:        ["callback-received"],
        globalHooks:  [],
        scopes:       ["chat", "response"],
        callbackAuth: null,
    });
    registry.callbackTargetResolvers.set(serviceId, getCallbackTarget);
    const delivered = [];
    registry.subscribe(serviceId, "callback-received", async (context, { callback }) => {
        delivered.push(context.jobId);
        return callback({ status: "completed", payload: { delivered: true } });
    });
    const send = (correlationId, payload = {}, eventId = randomUUID()) => registry
        .dispatchServiceHook("callback-received", serviceId, {
            correlationId, eventId, requestPayload: payload,
        });
    return { registry, jobs, roomJobs, delivered, send };
}

test("restart: callbacks of cancelled and superseded hook jobs are stored and discarded", { skip: SKIP_REASON }, quietly(async () => {
    const serviceId = `svc-discard-${randomUUID()}`;
    const run = await createRunningPhase();
    const { jobs, delivered, send } = makeRegistry(serviceId, run);
    const responseJob = context => jobs.createJob({
        serviceId,
        hookName:       "student-response-submitted",
        sessionId:      run.sessionId,
        phaseId:        run.phaseId,
        groupId:        run.groupId,
        userId:         run.userId,
        itemInstanceId: run.itemInstanceId,
        source:         { kind: "response", id: run.responseId },
        ...context,
    });
    // Dispatched, so the restart cancels it; and one already answered once,
    // which the restart leaves as it is.
    const dispatched = await responseJob();
    await jobs.updateJobStatus(dispatched.id, JOB_STATUS.DISPATCHED);
    const answered = await responseJob();
    await jobs.updateJobStatus(answered.id, JOB_STATUS.CALLBACK_RECEIVED);

    const { cancelledJobs } = await restart(run);
    assert.equal(cancelledJobs, 1);
    assert.equal(await jobStatus(dispatched.id), JOB_STATUS.CANCELLED);

    // A late callback for each, one without an eventId.
    const late = await send(dispatched.id, { feedback: "late" }, null);
    const superseded = await send(answered.id, { feedback: "late too" });

    assert.deepEqual(delivered, [], "no handler ran");
    assert.equal(late.resultRecord.discarded, "job-cancelled");
    assert.equal(superseded.resultRecord.discarded, "item-superseded");
    const lateRow = await resultRow(late.resultRecord.id);
    assert.equal(lateRow.status, RESULT_STATUS.COMPLETED);
    assert.deepEqual(lateRow.adapter_result,
        { hook: "callback-received", status: "discarded", discarded: "job-cancelled" });
    assert.deepEqual(lateRow.raw_payload, { feedback: "late" });
    assert.equal(Number(lateRow.item_instance_id), run.itemInstanceId);
    assert.ok(lateRow.processed_at);
    assert.equal((await resultRow(superseded.resultRecord.id)).adapter_result.discarded,
        "item-superseded");
    // The jobs keep their status.
    assert.equal(await jobStatus(dispatched.id), JOB_STATUS.CANCELLED);
    assert.equal(await jobStatus(answered.id), JOB_STATUS.CALLBACK_RECEIVED);

    // A second callback without an eventId for the cancelled job is stored too.
    const again = await send(dispatched.id, { feedback: "later" }, null);
    assert.equal(again.resultRecord.discarded, "job-cancelled");
    assert.notEqual(again.resultRecord.id, late.resultRecord.id);
}));

test("restart: a cancelled job stays cancelled through updates and claims", { skip: SKIP_REASON }, async () => {
    const serviceId = `svc-discard-${randomUUID()}`;
    const run = await createRunningPhase();
    const jobs = new ExternalServiceJobsService({ dbQuery });
    const job = await jobs.createJob({
        serviceId, hookName:       "student-response-submitted", sessionId:      run.sessionId,
        phaseId:        run.phaseId, itemInstanceId: run.itemInstanceId,
    });
    assert.equal(await jobs.updateJobStatus(job.id, JOB_STATUS.DISPATCHED), true);
    // A callback read the job as dispatched; then the restart cancelled it.
    const received = await jobs.createResult({
        correlationId: job.id, serviceId, rawPayload: {}, eventId: randomUUID(),
    });
    await restart(run);

    // A handler in flight records its outcome: nothing changes.
    for (const status of [JOB_STATUS.DISPATCHED, JOB_STATUS.COMPLETED, JOB_STATUS.FAILED]) {
        assert.equal(await jobs.updateJobStatus(job.id, status, { completedAt: new Date() }), false);
        assert.equal(await jobStatus(job.id), JOB_STATUS.CANCELLED);
    }
    // The claim of the earlier read does not advance it.
    assert.ok(await jobs.claimResult(received));
    assert.equal(await jobStatus(job.id), JOB_STATUS.CANCELLED);
});

test("restart: room jobs of the closed room close, the new room's stay open, and a late message is stored", { skip: SKIP_REASON }, quietly(async () => {
    const serviceId = `svc-discard-${randomUUID()}`;
    const run = await createRunningPhase();
    const { registry, roomJobs, delivered, send } = makeRegistry(serviceId, run);
    const oldRoomJob = await roomJobs.createRoomJob({
        serviceId, hookName:   "phase-started", sessionId:  run.sessionId, phaseId:    run.phaseId,
        groupId:    run.groupId, chatRoomId: run.chatRoomId, room:       `ethicapp-r${run.chatRoomId}`,
    });
    await roomJobs.openRoomJob(oldRoomJob.id, { bound: true });

    const { newChatRoomId } = await restart(run);
    // A message opened the new room before the restart's hooks ran.
    const newRoomJob = await roomJobs.createRoomJob({
        serviceId, hookName:   "chat-message-received", sessionId:  run.sessionId,
        phaseId:    run.phaseId, groupId:    run.groupId, chatRoomId: newChatRoomId,
        room:       `ethicapp-r${newChatRoomId}`,
    });

    // The restart's phase-ended.
    assert.equal(await registry.closeRoomJobsForHook("phase-ended", {
        sessionId: run.sessionId, phaseId: run.phaseId, reason: "restart",
    }), 1);
    assert.equal(await jobStatus(oldRoomJob.id), JOB_STATUS.CLOSED);
    assert.equal(await jobStatus(newRoomJob.id), JOB_STATUS.PENDING);

    const messagesBefore = await dbQuery(
        "SELECT count(*)::integer AS count FROM chat_messages WHERE chat_room_id = $1;",
        [run.chatRoomId]
    );
    const late = await send(oldRoomJob.id, {
        room: `ethicapp-r${run.chatRoomId}`, evaluations: [{ agente: "Guide", respuesta: "Hi" }],
    });
    assert.equal(late.resultRecord.discarded, "room-closed");
    assert.deepEqual(delivered, []);
    const stored = await resultRow(late.resultRecord.id);
    assert.equal(stored.status, RESULT_STATUS.COMPLETED);
    assert.equal(Number(stored.chat_room_id), run.chatRoomId);
    assert.equal(stored.adapter_result.discarded, "room-closed");
    assert.deepEqual(await dbQuery(
        "SELECT count(*)::integer AS count FROM chat_messages WHERE chat_room_id = $1;",
        [run.chatRoomId]
    ), messagesBefore);

    // The new room's callbacks are delivered.
    await send(newRoomJob.id, { room: `ethicapp-r${newChatRoomId}`, evaluations: [] });
    assert.deepEqual(delivered, [newRoomJob.id]);

    // A message naming the closed room through the new room's job is refused.
    await assert.rejects(send(newRoomJob.id, { room: `ethicapp-r${run.chatRoomId}`, evaluations: [] }),
        { statusCode: 409 });

    // An ordinary phase end closes every room job of the phase.
    assert.equal(await roomJobs.closeRoomJobs({ sessionId: run.sessionId, phaseId: run.phaseId }), 1);
    assert.equal(await jobStatus(newRoomJob.id), JOB_STATUS.CLOSED);
}));

test("restart: the tutor's evaluation counts leave discarded callbacks out", { skip: SKIP_REASON }, async () => {
    const run = await createRunningPhase();
    const serviceId = "argumentation-tutor-system";
    const jobs = new ExternalServiceJobsService({ dbQuery });
    const job = await jobs.createJob({
        serviceId, hookName:       "student-response-submitted", sessionId:      run.sessionId,
        phaseId:        run.phaseId, userId:         run.userId, itemInstanceId: run.itemInstanceId,
    });
    await jobs.recordInstantiationReport(job.id, {
        warnings:              [], degraded:              false, configurationRejected: false,
        questionKey:           "q", tutorMode:             "enhanced",
    });
    const store = async (adapterResult) => {
        const result = await jobs.createResult({
            correlationId: job.id, serviceId, rawPayload: {}, eventId: randomUUID(),
        });
        await jobs.updateResult(result.id, { status: RESULT_STATUS.COMPLETED, adapterResult });
    };
    await store({ status: "completed", payload: { tutorMode: "enhanced" } });
    await store({ hook: "callback-received", status: "discarded", discarded: "item-superseded" });

    const records = await listSessionTutorModes(run.sessionId,
        ({ sql, sqlParams }) => dbQuery(sql, sqlParams));

    assert.equal(records.length, 1);
    assert.deepEqual(records[0].evaluations, { enhanced: 1, basic: 0, unreported: 0 });
});
