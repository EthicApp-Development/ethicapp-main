// Integration tests for stored mediation decisions (#1222, V46) and their
// topic coverage (#1233, V47), against a real PostgreSQL database with
// migrations V1-V56 applied: the uniqueness that makes a repeated callback
// store nothing, the record checks, the resolution of the window's and the
// coverage's references through the jobs' chat messages (V56), the link
// table's window, intervention and evidence rows (epic decision C, #1376)
// and the report's read with the room job cannot be checked with fakes.
//
// Run with `npm run test:integration`, setting ETHICAPP_INTEGRATION_DATABASE_URL
// to a disposable database.

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import pg from "pg";

import { createFixtures } from "../../controllers/activities/__tests__/item-response-fixtures.mjs";
import { ExternalServiceJobsService } from "../external-service-jobs.service.js";
import { ExternalServiceRoomJobsService } from "../external-service-room-jobs.service.js";
import { ExternalServiceMediationDecisionsService } from "../external-service-mediation-decisions.service.js";
import {
    createReportResultsReader,
    ExternalServiceReportResultsService,
} from "../external-service-report-results.service.js";

const DATABASE_URL = process.env.ETHICAPP_INTEGRATION_DATABASE_URL;
const SKIP_REASON = DATABASE_URL
    ? false
    : "ETHICAPP_INTEGRATION_DATABASE_URL is not set; integration tests skipped.";

const EXAMPLES_URL = new URL(
    "../../../../canonical-schemas/ai-additions/examples/mediation-decision.v1/",
    import.meta.url
);

let pool = null;

function getPool() {
    pool ??= new pg.Pool({ connectionString: DATABASE_URL, max: 5 });
    return pool;
}

const dbQuery = async (sql, params = []) => (await getPool().query(sql, params)).rows;

test.after(async () => {
    await pool?.end();
});

// A record of an example with fresh ids, so rows of earlier runs never match.
function freshRecord(name, correlationIds = []) {
    const record = JSON.parse(readFileSync(new URL(name, EXAMPLES_URL), "utf8"));
    record.decisionId = randomUUID();
    record.window.messages.forEach((reference, index) => {
        reference.correlationId = correlationIds[index] ?? null;
    });
    return record;
}

const fixtures = createFixtures(dbQuery);

// A team phase with one group, its open chat room, two participants'
// messages and an agent's message: what the decisions refer to (V56).
async function chatRoomWithMessages(serviceId) {
    const teacher = await fixtures.createUser("P");
    const students = [await fixtures.createUser("A"), await fixtures.createUser("A")];
    const activity = await fixtures.createActivity(teacher, students, [{ mode: "team" }]);
    const phase = await fixtures.startPhase(activity, "teacher", { groupMembers: students });
    const [room] = await dbQuery(`
        INSERT INTO chat_rooms (session_id, phase_id, group_id)
        VALUES ($1, $2, $3) RETURNING id;
    `, [activity.sessionId, phase.id, phase.groupId]);
    const messageIds = [];
    for (const [index, student] of students.entries()) {
        const [message] = await dbQuery(`
            INSERT INTO chat_messages (chat_room_id, user_id, content)
            VALUES ($1, $2, $3) RETURNING id;
        `, [room.id, student.uid, `Message ${index + 1}`]);
        messageIds.push(Number(message.id));
    }
    const [agent] = await dbQuery(`
        INSERT INTO external_service_agents (service_id, display_name)
        VALUES ($1, 'Guide') RETURNING id;
    `, [serviceId]);
    const [intervention] = await dbQuery(`
        INSERT INTO chat_messages (chat_room_id, external_agent_id, content)
        VALUES ($1, $2, 'What do you think?') RETURNING id;
    `, [room.id, agent.id]);
    return {
        sessionId:              activity.sessionId,
        phaseId:                phase.id,
        groupId:                phase.groupId,
        chatRoomId:             Number(room.id),
        messageIds,
        interventionMessageId:  Number(intervention.id),
    };
}

async function setup() {
    const serviceId = `svc-decisions-${randomUUID()}`;
    const room = await chatRoomWithMessages(serviceId);
    const { sessionId, phaseId, groupId, chatRoomId } = room;
    const jobs = new ExternalServiceJobsService({ dbQuery });
    const roomJobs = new ExternalServiceRoomJobsService({ dbQuery });
    const roomJob = await roomJobs.createRoomJob({
        serviceId, hookName: "phase-started", sessionId, phaseId, groupId, chatRoomId,
        room: `ethicapp-r${chatRoomId}`,
    });
    await roomJobs.openRoomJob(roomJob.id, {
        bound:  true,
        report: { warnings: [], caseInputs: [{ key: "discussion_topics", ids: ["T1", "T2"] }] },
    });
    // Two forwarded messages: their chat-message-received jobs name them.
    const messageJobs = [];
    for (const chatMessageId of room.messageIds) {
        messageJobs.push(await jobs.createJob({
            serviceId, hookName: "chat-message-received", sessionId, phaseId, groupId,
            userId: null, chatRoomId, chatMessageId, source: { kind: "chat_message", id: chatMessageId },
        }));
    }
    const result = await jobs.createResult({
        correlationId: roomJob.id, serviceId, hookName: "callback-received",
        rawPayload: { room: "r", evaluations: [] }, sessionId, phaseId, groupId,
    });
    return {
        serviceId, sessionId, phaseId, groupId, chatRoomId, roomJob, messageJobs, jobs,
        messageIds: room.messageIds, interventionMessageId: room.interventionMessageId,
        resultId: result.id,
        store:   new ExternalServiceMediationDecisionsService({ dbQuery }),
        reports: new ExternalServiceReportResultsService({ dbQuery }),
    };
}

// The link table's rows of a decision, ordered.
async function decisionLinks(decisionId) {
    const rows = await dbQuery(`
        SELECT link.chat_message_id, link.role, link.topic_id
        FROM external_service_mediation_decision_messages AS link
        JOIN external_service_mediation_decisions AS decision ON decision.id = link.decision_id
        WHERE decision.decision_id = $1
        ORDER BY link.role, link.topic_id NULLS FIRST, link.chat_message_id;
    `, [decisionId]);
    return rows.map(row => [Number(row.chat_message_id), row.role, row.topic_id]);
}

test("decisions are stored once, with their references resolved and their room job",
    { skip: SKIP_REASON }, async () => {
        const context = await setup();
        const {
            serviceId, sessionId, phaseId, groupId, chatRoomId, roomJob, messageJobs, resultId, store,
            messageIds, interventionMessageId,
        } = context;
        const record = freshRecord("constructive.es_CL.json", [
            messageJobs[0].id, messageJobs[1].id.toUpperCase(), randomUUID(),
        ]);
        const args = {
            serviceId, sessionId, phaseId, groupId, chatRoomId,
            jobId: roomJob.id, resultId,
            decisions: [{ record, interventionChatMessageId: interventionMessageId }],
        };

        assert.deepEqual(await store.recordDecisions(args), { stored: [record.decisionId], duplicates: [] });
        assert.deepEqual(await store.recordDecisions(args), { stored: [], duplicates: [record.decisionId] });

        // The decision's room, and no question (#1376).
        const [stored] = await dbQuery(`
            SELECT chat_room_id, question_id, item_instance_id
            FROM external_service_mediation_decisions WHERE decision_id = $1
        `, [record.decisionId]);
        assert.deepEqual(stored, { chat_room_id: chatRoomId, question_id: null, item_instance_id: null });
        // The link table (epic decision C): the window's resolved messages and
        // the intervention, once each, though the callback came twice.
        assert.deepEqual(await decisionLinks(record.decisionId), [
            [interventionMessageId, "intervention", null],
            [messageIds[0], "window", null],
            [messageIds[1], "window", null],
        ]);

        const reader = createReportResultsReader(context.reports, { serviceId, sessionId });
        const decisions = await reader.mediationDecisions();
        assert.equal(decisions.length, 1);
        assert.deepEqual(decisions[0].record, record);
        assert.deepEqual(decisions[0].windowChatMessageIds, [...messageIds, null, null]);
        assert.equal(decisions[0].interventionChatMessageId, interventionMessageId);
        // The decision's room, which replaced its question (#1376).
        assert.equal(decisions[0].chatRoomId, chatRoomId);
        assert.equal("questionId" in decisions[0], false);
        assert.equal(decisions[0].decidedAt, new Date(record.decidedAt).toISOString());
        assert.equal(decisions[0].job.id, roomJob.id);
        assert.equal(decisions[0].job.kind, "room");
        assert.deepEqual(decisions[0].job.instantiationReport.caseInputs,
            [{ key: "discussion_topics", ids: ["T1", "T2"] }]);

        // Another session's reader sees none of them.
        const other = createReportResultsReader(context.reports, { serviceId, sessionId: sessionId + 1 });
        assert.deepEqual(await other.mediationDecisions(), []);
    });

test("a reference resolves only through the service's jobs of the session", { skip: SKIP_REASON }, async () => {
    const context = await setup();
    const other = await setup();
    const record = freshRecord("no-intervention.es_CL.json", [context.messageJobs[0].id, other.messageJobs[0].id]);

    await context.store.recordDecisions({
        serviceId:  context.serviceId, sessionId: context.sessionId, phaseId: context.phaseId,
        groupId:    context.groupId, chatRoomId: context.chatRoomId,
        decisions:  [{ record }],
    });

    const rows = await dbQuery(
        "SELECT window_chat_message_ids, job_id, result_id FROM external_service_mediation_decisions WHERE decision_id = $1",
        [record.decisionId]
    );
    assert.deepEqual(rows, [{
        window_chat_message_ids: [String(context.messageIds[0]), null], job_id: null, result_id: null,
    }]);
    assert.deepEqual(await decisionLinks(record.decisionId), [[context.messageIds[0], "window", null]]);
});

test("a decision links only messages of its own room, not another group's of the session",
    { skip: SKIP_REASON }, async () => {
        const context = await setup();
        const { serviceId, sessionId, phaseId, groupId, chatRoomId, store, jobs } = context;
        // A second group of the same phase, with its own room and a message
        // forwarded to the same service.
        const otherStudent = await fixtures.createUser("A");
        await dbQuery("INSERT INTO sesusers (sesid, uid) VALUES ($1, $2);", [sessionId, otherStudent.uid]);
        const otherGroupId = await fixtures.createGroup(sessionId, phaseId, [otherStudent]);
        const [otherRoom] = await dbQuery(`
            INSERT INTO chat_rooms (session_id, phase_id, group_id)
            VALUES ($1, $2, $3) RETURNING id;
        `, [sessionId, phaseId, otherGroupId]);
        const [otherMessage] = await dbQuery(`
            INSERT INTO chat_messages (chat_room_id, user_id, content)
            VALUES ($1, $2, 'Another group') RETURNING id;
        `, [otherRoom.id, otherStudent.uid]);
        const otherMessageId = Number(otherMessage.id);
        const otherJob = await jobs.createJob({
            serviceId, hookName: "chat-message-received", sessionId, phaseId, groupId: otherGroupId,
            userId: null, chatRoomId: Number(otherRoom.id), chatMessageId: otherMessageId,
            source: { kind: "chat_message", id: otherMessageId },
        });
        const record = freshRecord("constructive.es_CL.json", [context.messageJobs[0].id, otherJob.id]);

        // The other room's message is referenced by correlation and named as
        // the intervention: neither is linked to this room's decision.
        await store.recordDecisions({
            serviceId, sessionId, phaseId, groupId, chatRoomId,
            decisions: [{ record, interventionChatMessageId: otherMessageId }],
        });

        assert.deepEqual(await decisionLinks(record.decisionId), [[context.messageIds[0], "window", null]]);
        const [stored] = await dbQuery(
            `SELECT window_chat_message_ids FROM external_service_mediation_decisions
             WHERE decision_id = $1`,
            [record.decisionId]
        );
        assert.deepEqual(stored.window_chat_message_ids, [String(context.messageIds[0]), null, null, null]);
    });

test("the table refuses a record whose id is not its decision id", { skip: SKIP_REASON }, async () => {
    const { serviceId, sessionId, phaseId } = await setup();
    const record = freshRecord("unparsed.en_US.json");
    await assert.rejects(dbQuery(
        `INSERT INTO external_service_mediation_decisions
             (service_id, decision_id, session_id, phase_id, decided_at, record)
         VALUES ($1, $2, $3, $4, now(), $5::jsonb)`,
        [serviceId, randomUUID(), sessionId, phaseId, JSON.stringify(record)]
    ), { code: "23514" });
});

test("the same decision id of two services is two rows", { skip: SKIP_REASON }, async () => {
    const first = await setup();
    const second = await setup();
    const record = freshRecord("unparsed.en_US.json");
    for (const { serviceId, sessionId, phaseId, store } of [first, second]) {
        assert.deepEqual(
            await store.recordDecisions({ serviceId, sessionId, phaseId, decisions: [{ record }] }),
            { stored: [record.decisionId], duplicates: [] }
        );
    }
});

// A coverage record of the example with fresh ids, its window and evidence
// references pointing at the given correlation ids by Polyadic message id.
function freshCoverageRecord(correlationIdsByMessage) {
    const record = JSON.parse(readFileSync(new URL("topic-coverage.es_CL.json", EXAMPLES_URL), "utf8"));
    record.decisionId = randomUUID();
    const references = [
        ...record.window.messages,
        ...record.topicCoverage.topics.flatMap(topic => topic.evidence),
    ];
    for (const reference of references) {
        reference.correlationId = correlationIdsByMessage[reference.messageId] ?? null;
    }
    return record;
}

test("a coverage's evidence is resolved and read back; a record without one keeps NULL",
    { skip: SKIP_REASON }, async () => {
        const context = await setup();
        const {
            serviceId, sessionId, phaseId, groupId, chatRoomId, roomJob, messageJobs, resultId, store,
            messageIds, interventionMessageId,
        } = context;
        const [first, second] = messageIds;
        // T1's 101 is a message of an earlier window, T2's 122 one of this
        // window; 109 and 125 match no job.
        const record = freshCoverageRecord({
            101: messageJobs[0].id,
            122: messageJobs[1].id,
            125: randomUUID(),
        });
        const plain = freshRecord("no-intervention.es_CL.json");

        assert.deepEqual(await store.recordDecisions({
            serviceId, sessionId, phaseId, groupId, chatRoomId,
            jobId: roomJob.id, resultId,
            decisions: [{ record, interventionChatMessageId: interventionMessageId }, { record: plain }],
        }), { stored: [record.decisionId, plain.decisionId], duplicates: [] });

        // Window, intervention and evidence rows (epic decision C, #1376):
        // the window's 122 is also evidence of T2, with a row for each role.
        const [t1, t2] = record.topicCoverage.topics.map(topic => topic.id);
        assert.deepEqual(await decisionLinks(record.decisionId), [
            [first, "evidence", t1],
            [second, "evidence", t2],
            [interventionMessageId, "intervention", null],
            [second, "window", null],
        ]);
        assert.deepEqual(await decisionLinks(plain.decisionId), []);

        const rows = await dbQuery(
            `SELECT decision_id::text AS decision_id, window_chat_message_ids,
                    coverage_evidence_chat_message_ids
             FROM external_service_mediation_decisions
             WHERE decision_id = ANY($1::uuid[])`,
            [[record.decisionId, plain.decisionId]]
        );
        assert.equal(rows.length, 2);
        const byId = new Map(rows.map(row => [row.decision_id, row]));
        assert.deepEqual(byId.get(record.decisionId).coverage_evidence_chat_message_ids,
            [[first, null, null], [second, null], [], []]);
        assert.deepEqual(byId.get(record.decisionId).window_chat_message_ids,
            [null, String(second), null, null]);
        assert.equal(byId.get(plain.decisionId).coverage_evidence_chat_message_ids, null);

        const reader = createReportResultsReader(context.reports, { serviceId, sessionId });
        const decisions = new Map((await reader.mediationDecisions())
            .map(decision => [decision.decisionId, decision]));
        assert.deepEqual(decisions.get(record.decisionId).record, record);
        assert.deepEqual(decisions.get(record.decisionId).coverageEvidenceChatMessageIds,
            [[first, null, null], [second, null], [], []]);
        assert.equal(decisions.get(plain.decisionId).coverageEvidenceChatMessageIds, null);
    });

test("the table ties the coverage evidence to the record's coverage", { skip: SKIP_REASON }, async () => {
    const { serviceId, sessionId, phaseId } = await setup();
    const insert = (record, evidence) => dbQuery(
        `INSERT INTO external_service_mediation_decisions
             (service_id, decision_id, session_id, phase_id, decided_at, record,
              coverage_evidence_chat_message_ids)
         VALUES ($1, $2, $3, $6, now(), $4::jsonb, $5::jsonb)`,
        [serviceId, record.decisionId, sessionId, JSON.stringify(record),
            evidence === null ? null : JSON.stringify(evidence), phaseId]
    );

    // A coverage without its evidence ids, evidence ids without a coverage,
    // and evidence ids that are not an array are refused.
    await assert.rejects(insert(freshCoverageRecord({}), null), { code: "23514" });
    await assert.rejects(insert(freshRecord("unparsed.en_US.json"), []), { code: "23514" });
    await assert.rejects(insert(freshCoverageRecord({}), { T1: [] }), { code: "23514" });

    await insert(freshCoverageRecord({}), [[null, null, null], [null, null], [], []]);
    await insert(freshRecord("unparsed.en_US.json"), null);
});
