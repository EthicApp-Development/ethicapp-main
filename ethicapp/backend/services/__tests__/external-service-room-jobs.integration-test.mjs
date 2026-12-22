// Integration tests for room-scoped jobs (#833), against a real PostgreSQL
// database with migrations V1-V24 applied: the status and kind CHECKs, the
// supersession statement and the conditional claim cannot be checked with
// fakes.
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

// A team phase of a new activity with one group and its open chat room (V56).
async function createChatRoom() {
    const teacher = await fixtures.createUser("P");
    const students = [await fixtures.createUser("A"), await fixtures.createUser("A")];
    const activity = await fixtures.createActivity(teacher, students, [{ mode: "team" }]);
    const phase = await fixtures.startPhase(activity, "teacher", { groupMembers: students });
    const [room] = await dbQuery(`
        INSERT INTO chat_rooms (session_id, phase_id, group_id)
        VALUES ($1, $2, $3) RETURNING id;
    `, [activity.sessionId, phase.id, phase.groupId]);
    return {
        sessionId: activity.sessionId, phaseId: phase.id, groupId: phase.groupId, chatRoomId: Number(room.id),
    };
}

// A service id per test, so rows of earlier runs never match.
function makeServices() {
    return {
        serviceId: `svc-room-${randomUUID()}`,
        jobs:      new ExternalServiceJobsService({ dbQuery }),
        roomJobs:  new ExternalServiceRoomJobsService({ dbQuery }),
    };
}

async function jobRow(id) {
    return (await dbQuery(
        "SELECT kind, status, room_bound, provider_reference FROM external_service_jobs WHERE id = $1",
        [id]
    ))[0];
}

function createRoomJob({ roomJobs, serviceId }, groupId = 301) {
    return roomJobs.createRoomJob({
        serviceId,
        hookName:  "phase-started",
        sessionId: 10,
        phaseId:   2,
        groupId,
        room:      `ethicapp-r102${groupId}`,
    });
}

test("room jobs: pending, open and bound, then closed with the phase", { skip: SKIP_REASON }, async () => {
    const services = makeServices();
    const job = await createRoomJob(services);
    assert.deepEqual(await jobRow(job.id), {
        kind: "room", status: "pending", room_bound: false, provider_reference: "ethicapp-r102301",
    });

    assert.equal(await services.roomJobs.openRoomJob(job.id, { bound: true }), true);
    assert.equal((await jobRow(job.id)).status, JOB_STATUS.OPEN);
    assert.equal(await services.roomJobs.hasOpenBoundRoomJob({
        serviceId: services.serviceId, sessionId: 10, phaseId: 2, groupId: 301,
    }), true);
    assert.equal(await services.roomJobs.hasOpenBoundRoomJob({
        serviceId: services.serviceId, sessionId: 10, phaseId: 2, groupId: 302,
    }), false);

    assert.equal(await services.roomJobs.closeRoomJobs({
        serviceId: services.serviceId, sessionId: 10, phaseId: 2,
    }), 1);
    assert.equal((await jobRow(job.id)).status, JOB_STATUS.CLOSED);
    assert.equal(await services.roomJobs.hasOpenBoundRoomJob({
        serviceId: services.serviceId, sessionId: 10, phaseId: 2, groupId: 301,
    }), false);
    assert.equal(await services.roomJobs.openRoomJob(job.id, { bound: true }), false,
        "a closed room job never reopens");
});

test("room jobs: a newer room job supersedes the room's older ones only", { skip: SKIP_REASON }, async () => {
    const services = makeServices();
    const older = await createRoomJob(services);
    await services.roomJobs.openRoomJob(older.id, { bound: false });
    const otherRoom = await createRoomJob(services, 302);
    await services.roomJobs.openRoomJob(otherRoom.id, { bound: false });

    const newer = await createRoomJob(services);
    assert.equal(await services.roomJobs.openRoomJob(newer.id, { bound: true }), true);

    assert.equal((await jobRow(older.id)).status, JOB_STATUS.CLOSED);
    assert.equal((await jobRow(newer.id)).status, JOB_STATUS.OPEN);
    assert.equal((await jobRow(otherRoom.id)).status, JOB_STATUS.OPEN);
});

test("room jobs: a failed room creation leaves no open room job", { skip: SKIP_REASON }, async () => {
    const services = makeServices();
    const job = await createRoomJob(services);
    await services.roomJobs.failRoomJob(job.id);

    assert.equal((await jobRow(job.id)).status, JOB_STATUS.FAILED);
    assert.equal(await services.roomJobs.openRoomJob(job.id, { bound: true }), false);
});

test("room jobs: open and fail store the adapter's report on the room (#1221)", { skip: SKIP_REASON }, async () => {
    const reportOf = async id => (await dbQuery(
        "SELECT instantiation_report FROM external_service_jobs WHERE id = $1", [id]
    ))[0].instantiation_report;
    const services = makeServices();
    const sent = {
        warnings:              [],
        degraded:              false,
        configurationRejected: false,
        caseInputs:            [{ key: "discussion_topics", ids: ["T1", "T2"] }],
    };
    const failed = { ...sent, failure: { reason: "case_input_rejected" } };

    const opened = await createRoomJob(services, 301);
    assert.equal(await services.roomJobs.openRoomJob(opened.id, { bound: true, report: sent }), true);
    assert.deepEqual(await reportOf(opened.id), sent);

    const plain = await createRoomJob(services, 302);
    assert.equal(await services.roomJobs.openRoomJob(plain.id, { bound: true }), true);
    assert.equal(await reportOf(plain.id), null);

    const refused = await createRoomJob(services, 303);
    await services.roomJobs.failRoomJob(refused.id, { report: failed });
    assert.equal((await jobRow(refused.id)).status, JOB_STATUS.FAILED);
    assert.deepEqual(await reportOf(refused.id), failed);

    // A job that is no longer pending keeps its report.
    await services.roomJobs.failRoomJob(opened.id, { report: failed });
    assert.deepEqual(await reportOf(opened.id), sent);
});

test("room jobs: the CHECKs accept open and closed, and bound only on room jobs", { skip: SKIP_REASON }, async () => {
    const services = makeServices();
    const hookJob = await services.jobs.createJob({ serviceId: services.serviceId, hookName: "phase-started" });

    await assert.rejects(
        dbQuery("UPDATE external_service_jobs SET room_bound = true WHERE id = $1", [hookJob.id]),
        { code: "23514" }
    );
    await assert.rejects(
        dbQuery("UPDATE external_service_jobs SET kind = 'other' WHERE id = $1", [hookJob.id]),
        { code: "23514" }
    );
    await assert.rejects(
        dbQuery("UPDATE external_service_jobs SET status = 'reopened' WHERE id = $1", [hookJob.id]),
        { code: "23514" }
    );
    assert.equal((await jobRow(hookJob.id)).kind, "hook");
});

test("room jobs: callbacks claim against an open room job and leave it open", { skip: SKIP_REASON }, async () => {
    const services = makeServices();
    const job = await createRoomJob(services);
    await services.roomJobs.openRoomJob(job.id, { bound: true });

    for (let index = 0; index < 3; index++) {
        const result = await services.jobs.createResult({
            correlationId: job.id, serviceId: services.serviceId, rawPayload: {}, eventId: randomUUID(),
        });
        assert.equal(result.job.kind, "room");
        const claimed = await services.jobs.claimResult(result);
        assert.equal(claimed.status, RESULT_STATUS.CALLBACK_RECEIVED);
    }
    assert.equal((await jobRow(job.id)).status, JOB_STATUS.OPEN);
});

test("room jobs: a claim after the room job closed is refused and stays pending", { skip: SKIP_REASON }, async () => {
    const services = makeServices();
    const job = await createRoomJob(services);
    await services.roomJobs.openRoomJob(job.id, { bound: true });

    const result = await services.jobs.createResult({
        correlationId: job.id, serviceId: services.serviceId, rawPayload: {}, eventId: randomUUID(),
    });
    await services.roomJobs.closeRoomJobs({ serviceId: services.serviceId, sessionId: 10, phaseId: 2 });

    await assert.rejects(services.jobs.claimResult(result), {
        statusCode: 409, code: "callback_room_job_closed",
    });
    const [row] = await dbQuery("SELECT status FROM external_service_results WHERE id = $1", [result.id]);
    assert.equal(row.status, RESULT_STATUS.PENDING);
});

test("room jobs: the registry refuses a callback to a closed room job (409)", { skip: SKIP_REASON }, async () => {
    const services = makeServices();
    const room = await createChatRoom();
    const otherRoom = await createChatRoom();
    const registry = new ExternalServicesRegistry({
        jobsService:                services.jobs,
        roomJobsService:            services.roomJobs,
        developmentAdapters:        false,
        callbackDestinationLookups: {
            // The room's phase is reported active.
            loadPhaseState: async () => ({ launched: true, status: 2, current_stage: room.phaseId }),
            // The rooms a payload names are read from chat_rooms (#1376).
            loadReferences: createCallbackReferenceLoader({ getDb: async () => getPool() }),
        },
    });
    registry.initialized = true;
    registry.services.set(services.serviceId, {
        id:           services.serviceId,
        development:  false,
        requires:     ["polyadic-agent"],
        hooks:        ["callback-received"],
        globalHooks:  [],
        scopes:       ["chat"],
        callbackAuth: null,
    });
    registry.callbackTargetResolvers.set(services.serviceId, getCallbackTarget);
    const delivered = [];
    registry.subscribe(services.serviceId, "callback-received", async (context, { callback }) => {
        delivered.push([context.groupId, context.chatRoomId]);
        return callback({ status: "completed" });
    });

    const job = await services.roomJobs.createRoomJob({
        serviceId: services.serviceId, hookName: "phase-started", ...room,
        room:      `ethicapp-r${room.chatRoomId}`,
    });
    await services.roomJobs.openRoomJob(job.id, { bound: true });
    const send = (chatRoomId = room.chatRoomId) => registry.dispatchServiceHook(
        "callback-received", services.serviceId, {
            correlationId:  job.id,
            eventId:        randomUUID(),
            requestPayload: { room: `ethicapp-r${chatRoomId}`, evaluations: [] },
        }
    );

    await send();
    await send();
    assert.deepEqual(delivered, [[room.groupId, room.chatRoomId], [room.groupId, room.chatRoomId]]);
    assert.equal((await jobRow(job.id)).status, JOB_STATUS.OPEN);

    // A room of another session, read from chat_rooms, is refused (#1376).
    await assert.rejects(send(otherRoom.chatRoomId), { statusCode: 409 });
    assert.equal(delivered.length, 2);

    await services.roomJobs.closeRoomJobs({ serviceId: services.serviceId, sessionId: room.sessionId });
    await assert.rejects(send(), { statusCode: 409, code: "callback_room_job_closed" });
    assert.equal(delivered.length, 2, "no handler ran");

    const rows = await dbQuery(
        `SELECT status, chat_room_id, question_id FROM external_service_results
         WHERE job_id = $1 ORDER BY received_at`,
        [job.id]
    );
    assert.deepEqual(rows.map(row => row.status),
        [RESULT_STATUS.COMPLETED, RESULT_STATUS.COMPLETED, RESULT_STATUS.FAILED, RESULT_STATUS.FAILED]);
    // Each result reads its chat room from its job, and no question.
    assert.ok(rows.every(row => row.chat_room_id === room.chatRoomId && row.question_id === null));
});

const randomSessionId = () => 100000 + Math.floor(Math.random() * 1000000);

test("room jobs: closing without a service closes every service's, per phase or session", { skip: SKIP_REASON }, async () => {
    const sessionId = randomSessionId();
    const first = makeServices();
    const second = makeServices();
    const create = (services, phaseId) => services.roomJobs.createRoomJob({
        serviceId: services.serviceId, hookName: "phase-started", sessionId, phaseId, groupId: 301,
    });
    const a2 = await create(first, 2);
    const b2 = await create(second, 2);
    const a3 = await create(first, 3);
    await first.roomJobs.openRoomJob(a2.id, { bound: true });

    assert.equal(await first.roomJobs.closeRoomJobs({ sessionId, phaseId: 2 }), 2);
    assert.equal((await jobRow(a2.id)).status, JOB_STATUS.CLOSED);
    assert.equal((await jobRow(b2.id)).status, JOB_STATUS.CLOSED);
    assert.equal((await jobRow(a3.id)).status, JOB_STATUS.PENDING);
    assert.equal(await first.roomJobs.closeRoomJobs({ sessionId, phaseId: 2 }), 0, "idempotent");

    assert.equal(await first.roomJobs.closeRoomJobs({ sessionId }), 1);
    assert.equal((await jobRow(a3.id)).status, JOB_STATUS.CLOSED);
});

test("room jobs: closeRoomJob closes one live room job only", { skip: SKIP_REASON }, async () => {
    const services = makeServices();
    const job = await createRoomJob(services);
    const failed = await createRoomJob(services, 302);
    await services.roomJobs.openRoomJob(job.id, { bound: true });
    await services.roomJobs.failRoomJob(failed.id);

    await services.roomJobs.closeRoomJob(job.id);
    await services.roomJobs.closeRoomJob(failed.id);

    assert.equal((await jobRow(job.id)).status, JOB_STATUS.CLOSED);
    assert.equal((await jobRow(failed.id)).status, JOB_STATUS.FAILED);
});

test("room jobs: dispatchHook closes them without a connection", { skip: SKIP_REASON }, async () => {
    const services = makeServices();
    const sessionId = randomSessionId();
    const job = await services.roomJobs.createRoomJob({
        serviceId: services.serviceId, hookName: "phase-started", sessionId, phaseId: 2, groupId: 301,
    });
    await services.roomJobs.openRoomJob(job.id, { bound: true });

    const registry = new ExternalServicesRegistry({
        jobsService:             services.jobs,
        roomJobsService:         services.roomJobs,
        developmentAdapters:     false,
        isAiAdditionsConfigured: async () => false,
    });
    registry.initialized = true;
    registry.services.set(services.serviceId, {
        id:          services.serviceId,
        development: false,
        requires:    ["polyadic-agent"],
        hooks:       ["phase-ended"],
    });
    let handled = 0;
    registry.subscribe(services.serviceId, "phase-ended", async () => { handled += 1; });

    await registry.dispatchHook("phase-ended", { sessionId, phaseId: 2 }, {
        enabledServiceIds: [services.serviceId],
    });

    assert.equal(handled, 0);
    assert.equal((await jobRow(job.id)).status, JOB_STATUS.CLOSED);
});
