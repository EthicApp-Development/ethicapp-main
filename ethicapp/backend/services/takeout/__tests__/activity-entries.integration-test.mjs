// Integration tests for the activity documents of a takeout package (#1301,
// epic #1296), against a real PostgreSQL database with every migration
// applied. They seed a teacher's semantic differential and ranking
// activities (phases, groups, participants with an anonymized one,
// responses, chat with replies, a teacher's message and an AI service's
// agent, callback results and a mediation decision), run the builder and
// validate every document against ethicapp-activity-export-v1.
//
// Run with `npm run test:integration`, setting ETHICAPP_INTEGRATION_DATABASE_URL
// to a disposable database. Each test uses accounts of its own; the rows it
// inserts are not removed.

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import process from "node:process";
import { after, before, describe, it } from "node:test";
import pg from "pg";

import { buildActivityEntries } from "../activity-entries.js";
import { assertValidActivityDocument } from "./activity-export-validator.mjs";

const DATABASE_URL = process.env.ETHICAPP_INTEGRATION_DATABASE_URL;
const SKIP_REASON = DATABASE_URL
    ? false
    : "ETHICAPP_INTEGRATION_DATABASE_URL is not set; integration tests skipped.";

const DEVICE = "integration-device-fingerprint";
const RAW_TEXT = "unsanitized text a service sent";

let pool = null;
const query = async (sql, params = []) => (await pool.query(sql, params)).rows;
const one = async (sql, params) => (await query(sql, params))[0];

async function createUser(role, name, sex = null) {
    const mail = `it-1301-${randomUUID()}@integration.test`;
    const user = await one(
        "INSERT INTO users (name, mail, role, sex) VALUES ($1, $2, $3, $4) RETURNING id",
        [name, mail, role, sex]
    );
    return { id: user.id, mail };
}

// An ethicapp-design/v2 document (#1332): it has a root title and no design
// type, so each activity's type comes from its session.
async function createDesign(teacherId, title) {
    return one(`
        INSERT INTO designs (creator, design)
        VALUES ($1, $2::jsonb)
        RETURNING id, design_uuid::text AS design_uuid
    `, [teacherId, JSON.stringify({ schemaVersion: "ethicapp-design/v2", title, phases: [] })]);
}

async function createSession(teacherId, { name, type, status, timeMode = "none" }) {
    const session = await one(`
        INSERT INTO sessions (name, descr, creator, time, status, type, time_mode)
        VALUES ($1, 'Integration', $2, now(), $3, $4, $5)
        RETURNING id
    `, [name, teacherId, status, type, timeMode]);
    return session.id;
}

async function launch(sessionId, designId) {
    await query("INSERT INTO activity (design, session) VALUES ($1, $2)", [designId, sessionId]);
}

async function createPhase(sessionId, number, mode, extra = "") {
    const phase = await one(`
        INSERT INTO stages (number, type, chat, sesid, question, prev_ans, grouping)
        VALUES ($1, $2, $3, $4, $5, '[]', $6)
        RETURNING id
    `, [number, mode, mode === "team", sessionId, `Instructions ${number}${extra}`,
        mode === "team" ? "2:random" : null]);
    return phase.id;
}

async function join(sessionId, userIds) {
    for (const userId of userIds) {
        await query("INSERT INTO sesusers (sesid, uid, device) VALUES ($1, $2, $3)",
            [sessionId, userId, DEVICE]);
    }
}

async function createGroup(sessionId, phaseId, leaderId, memberIds) {
    const group = await one(
        "INSERT INTO teams (sesid, leader, stageid) VALUES ($1, $2, $3) RETURNING id",
        [sessionId, leaderId, phaseId]
    );
    for (const [index, memberId] of memberIds.entries()) {
        await query("INSERT INTO teamusers (tmid, uid, anon_mask) VALUES ($1, $2, $3)",
            [group.id, memberId, String.fromCharCode(65 + index)]);
    }
    return group.id;
}

describe("takeout activity documents on PostgreSQL (#1301)", { skip: SKIP_REASON }, () => {
    let fixture = null;
    let entries = null;

    before(async () => {
        pool = new pg.Pool({ connectionString: DATABASE_URL, max: 2 });

        const teacher = await createUser("P", "Integration teacher");
        const otherTeacher = await createUser("P", "Other teacher");
        const student = await createUser("A", "Camila Fuentes", "F");
        const classmate = await createUser("A", "Jordan Lee", "M");
        const forgotten = await createUser("A", "Forgotten student", "F");
        const sdDesign = await createDesign(teacher.id, "Bridge case");
        const rankingDesign = await createDesign(teacher.id, "Stakeholders");

        // A session created and never launched: no document.
        await createSession(teacher.id, { name: "Never launched", type: "T", status: 1 });

        // ── A finished semantic differential activity ─────────────────────
        const sdSession = await createSession(teacher.id, {
            name: "Bridge, section 2", type: "T", status: 3, timeMode: "soft",
        });
        // activity.session is not unique: the latest row names the design.
        await launch(sdSession, rankingDesign.id);
        await launch(sdSession, sdDesign.id);
        await query("UPDATE sessions SET finished_at = now() WHERE id = $1", [sdSession]);
        await join(sdSession, [teacher.id, student.id, classmate.id, forgotten.id]);
        await query(`
            INSERT INTO activity_participant_pseudonyms (session_id, user_id, number)
            VALUES ($1, $2, 17)
        `, [sdSession, student.id]);

        const sdPhase1 = await createPhase(sdSession, 1, "individual");
        await query(`
            UPDATE stages
            SET started_at = now(), start_trigger = 'teacher', duration_seconds = 600,
                ends_at = now() + interval '11 minutes'
            WHERE id = $1
        `, [sdPhase1]);
        const sdPhase2 = await createPhase(sdSession, 2, "team");
        const question1 = await one(`
            INSERT INTO differential (title, title_content_type, tleft, tright, orden, sesid,
                                      stageid, num, justify, word_count)
            VALUES ('Report the fault?', 'text/markdown', 'Report', 'Keep quiet', 1, $1, $2,
                    7, true, 5)
            RETURNING id
        `, [sdSession, sdPhase1]);
        const question2 = await one(`
            INSERT INTO differential (title, tleft, tright, orden, sesid, stageid)
            VALUES ('Report the fault?', 'Report', 'Keep quiet', 1, $1, $2)
            RETURNING id
        `, [sdSession, sdPhase2]);
        const sdGroup = await createGroup(sdSession, sdPhase2, null,
            [student.id, classmate.id, forgotten.id]);

        const response = await one(`
            INSERT INTO differential_selection (uid, did, sel, iteration, comment)
            VALUES ($1, $2, 2, 0, 'Safety first.')
            RETURNING id
        `, [student.id, question1.id]);
        await query(`
            INSERT INTO differential_selection (uid, did, sel, iteration, comment)
            VALUES ($1, $2, 5, 0, '******')
        `, [forgotten.id, question2.id]);

        const serviceId = `polyadic-it-1301-${randomUUID()}`;
        const agent = await one(`
            INSERT INTO external_service_agents (service_id, display_name)
            VALUES ($1, 'ConversationGuide')
            RETURNING id
        `, [serviceId]);
        const job = await one(`
            INSERT INTO external_service_jobs (service_id, hook_name, status, kind, session_id,
                                               phase_id, question_id, group_id)
            VALUES ($1, 'phase-started', 'open', 'room', $2, $3, $4, $5)
            RETURNING id::text AS id
        `, [serviceId, sdSession, sdPhase2, question2.id, sdGroup]);
        const responseJob = await one(`
            INSERT INTO external_service_jobs (service_id, hook_name, status, session_id,
                                               phase_id, question_id, user_id, source_kind,
                                               source_id)
            VALUES ($1, 'student-response-submitted', 'failed', $2, $3, $4, $5, 'response', $6)
            RETURNING id::text AS id
        `, [serviceId, sdSession, sdPhase1, question1.id, student.id, response.id]);
        const result = await one(`
            INSERT INTO external_service_results (job_id, service_id, status, session_id,
                                                  phase_id, question_id, group_id, raw_payload,
                                                  processed_at)
            VALUES ($1, $2, 'completed', $3, $4, $5, $6, $7::jsonb, now())
            RETURNING id::text AS id
        `, [job.id, serviceId, sdSession, sdPhase2, question2.id, sdGroup,
            JSON.stringify({ text: RAW_TEXT })]);
        await query(`
            INSERT INTO external_service_results (job_id, service_id, status, session_id,
                                                  phase_id, question_id, user_id, raw_payload)
            VALUES ($1, $2, 'failed', $3, $4, $5, $6, $7::jsonb)
        `, [responseJob.id, serviceId, sdSession, sdPhase1, question1.id, student.id,
            JSON.stringify({ text: RAW_TEXT })]);
        // A pending result, which no handler consumed: left out.
        await query(`
            INSERT INTO external_service_results (service_id, status, session_id, raw_payload)
            VALUES ($1, 'pending', $2, $3::jsonb)
        `, [serviceId, sdSession, JSON.stringify({ text: RAW_TEXT })]);

        const chat = async (values) => (await one(`
            INSERT INTO differential_chat (uid, external_agent_id, external_service_result_id,
                                           did, tmid, content, parent_id)
            VALUES ($1, $2, $3, $4, $5, $6, $7)
            RETURNING id
        `, values)).id;
        const firstMessage = await chat(
            [student.id, null, null, question2.id, sdGroup, "I would report it.", null]);
        const reply = await chat(
            [classmate.id, null, null, question2.id, null, "Why?", firstMessage]);
        const agentMessage = await chat(
            [null, agent.id, result.id, question2.id, sdGroup, "What weighs most?", null]);
        await chat([teacher.id, null, null, question2.id, sdGroup, "Five minutes left.", null]);
        await query(`
            UPDATE external_service_results
            SET adapter_result = $2::jsonb
            WHERE id = $1
        `, [result.id, JSON.stringify({
            hook:    "callback-received",
            status:  "completed",
            payload: { publishedMessages: [{ messageId: agentMessage, displayName: "Guía" }] },
        })]);

        const decisionId = randomUUID();
        await query(`
            INSERT INTO external_service_mediation_decisions
                (service_id, decision_id, session_id, phase_id, question_id, group_id, job_id,
                 result_id, decided_at, record, window_chat_message_ids,
                 intervention_chat_message_id)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, now(), $9::jsonb, $10::bigint[], $11)
        `, [serviceId, decisionId, sdSession, sdPhase2, question2.id, sdGroup, job.id, result.id,
            JSON.stringify({
                schemaVersion: "mediation-decision/v1",
                decisionId,
                decision:      "intervene",
                reason:        "The group has not weighed the evaluation.",
            }),
            [firstMessage, null, reply], agentMessage]);

        // The management console anonymized this participant (V12).
        await query(`
            UPDATE users
            SET name = '******', firstname = NULL, lastname = NULL, sex = NULL,
                mail = $2, anonymized_at = now()
            WHERE id = $1
        `, [forgotten.id, `anonymized-${forgotten.id}@invalid`]);

        // ── An unfinished ranking activity ────────────────────────────────
        const rankingSession = await createSession(teacher.id, {
            name: "Stakeholders, morning", type: "R", status: 2,
        });
        await launch(rankingSession, rankingDesign.id);
        await join(rankingSession, [student.id, classmate.id]);
        const rankingPhase1 = await createPhase(rankingSession, 1, "individual");
        const rankingPhase2 = await createPhase(rankingSession, 2, "team");
        await query("UPDATE sessions SET current_stage = $2 WHERE id = $1",
            [rankingSession, rankingPhase2]);
        await query(`
            INSERT INTO activity_finalizations (session_id, ended_phase_id)
            VALUES ($1, $2)
        `, [rankingSession, rankingPhase2]);
        const pharmacist = await one(`
            INSERT INTO actors (name, jorder, stageid, justified, word_count)
            VALUES ('The pharmacist', true, $1, true, 0)
            RETURNING id
        `, [rankingPhase1]);
        await query(`
            INSERT INTO actors (name, jorder, stageid) VALUES ('The patient', false, $1)
        `, [rankingPhase2]);
        await query(`
            INSERT INTO actor_selection (description, orden, actorid, uid, stageid)
            VALUES ('They dispensed the drug.', 1, $1, $2, $3)
        `, [pharmacist.id, student.id, rankingPhase1]);
        const rankingGroup = await createGroup(rankingSession, rankingPhase2, student.id,
            [student.id, classmate.id]);
        const rankingMessage = await one(`
            INSERT INTO chat (sesid, stageid, uid, content, tmid)
            VALUES ($1, $2, $3, 'Patient first.', $4)
            RETURNING id
        `, [rankingSession, rankingPhase2, classmate.id, rankingGroup]);
        await query(`
            INSERT INTO chat (sesid, stageid, uid, content, parent_id)
            VALUES ($1, $2, $3, 'Why?', $4)
        `, [rankingSession, rankingPhase2, student.id, rankingMessage.id]);

        // Another teacher's activity, in which the same students take part.
        const otherSession = await createSession(otherTeacher.id, {
            name: "Not mine", type: "T", status: 1,
        });
        await launch(otherSession, (await createDesign(otherTeacher.id, "Other")).id);
        await join(otherSession, [student.id]);

        fixture = {
            teacher, student, classmate, forgotten, sdSession, rankingSession, sdDesign,
            sdGroup, rankingGroup, firstMessage, reply, agentMessage, rankingMessage,
            result, decisionId, response, serviceId, question2,
        };
        ({ entries } = await buildActivityEntries({
            userId: teacher.id,
            dbQuery: query,
            now:     () => new Date(),
        }));
    });

    after(async () => {
        await pool?.end();
    });

    it("builds one valid document per launched activity, in session order", () => {
        assert.deepEqual(entries.map(entry => [entry.path, entry.document.session.id]), [
            ["activities/1/activity.json", fixture.sdSession],
            ["activities/2/activity.json", fixture.rankingSession],
        ]);
        for (const entry of entries) {
            assert.equal(entry.kind, "activity_document");
            assert.equal(entry.mediaType, "application/json");
            assertValidActivityDocument(entry.document, entry.path);
        }
    });

    it("exports the semantic differential activity from its latest activity row", () => {
        const { document } = entries[0];
        const { student, classmate, forgotten, teacher } = fixture;

        assert.deepEqual(document.design, {
            designUuid: fixture.sdDesign.design_uuid,
            designType: "semantic_differential",
            title:      "Bridge case",
        });
        assert.equal(document.session.status, "finished");
        assert.equal(document.session.timeMode, "soft");
        assert.ok(document.finalization.finishedAt);
        assert.equal(document.finalization.pending, null);

        assert.deepEqual(document.participants.map(p => [p.id, p.name, p.gender,
            p.pseudonymNumber, p.anonymized]), [
            [student.id, "Camila Fuentes", "F", 17, false],
            [classmate.id, "Jordan Lee", "M", null, false],
            [forgotten.id, "******", null, null, true],
        ].sort((a, b) => a[0] - b[0]));
        assert.ok(!document.participants.some(p => p.id === teacher.id));

        const [phase1, phase2] = document.phases;
        assert.equal(phase1.clock.durationSeconds, 600);
        assert.equal(phase1.clock.startTrigger, "teacher");
        assert.equal(phase1.items[0].textContentType, "text/markdown");
        assert.deepEqual(phase2.groups, [{
            id:       fixture.sdGroup,
            leaderId: null,
            members:  [
                { participantId: student.id, anonymousLetter: "A" },
                { participantId: classmate.id, anonymousLetter: "B" },
                { participantId: forgotten.id, anonymousLetter: "C" },
            ],
        }]);

        assert.equal(document.responses.length, 2);
        const submittedAt = Date.parse(document.responses[0].submittedAt);
        assert.ok(Math.abs(Date.now() - submittedAt) < 10 * 60 * 1000,
            "stime is read back as the instant it was written");

        const messages = new Map(document.chatMessages.map(message => [message.id, message]));
        assert.deepEqual(messages.get(fixture.firstMessage).author,
            { kind: "participant", participantId: student.id });
        assert.equal(messages.get(fixture.reply).replyToId, fixture.firstMessage);
        // A message without a group of its own belongs to its author's.
        assert.equal(messages.get(fixture.reply).groupId, fixture.sdGroup);
        assert.deepEqual(messages.get(fixture.agentMessage).author,
            { kind: "external_agent", serviceId: fixture.serviceId, name: "Guía" });
        assert.equal(messages.get(fixture.agentMessage).externalServiceResultId, fixture.result.id);
        assert.ok(document.chatMessages.some(message =>
            message.author.kind === "teacher" && message.author.name === "Integration teacher"));
    });

    it("exports stored AI service results and the mediation decision", () => {
        const { results, mediationDecisions } = entries[0].document.aiServices;

        assert.deepEqual(results.map(result => result.status).sort(), ["completed", "failed"]);
        const completed = results.find(result => result.id === fixture.result.id);
        assert.equal(completed.jobHookName, "phase-started");
        assert.deepEqual(completed.adapterResult.payload.publishedMessages,
            [{ messageId: fixture.agentMessage, displayName: "Guía" }]);
        const failed = results.find(result => result.status === "failed");
        assert.deepEqual(failed.source, { kind: "response", id: fixture.response.id });
        assert.equal(failed.adapterResult, null);

        assert.equal(mediationDecisions.length, 1);
        assert.equal(mediationDecisions[0].decisionId, fixture.decisionId);
        assert.deepEqual(mediationDecisions[0].windowChatMessageIds,
            [fixture.firstMessage, null, fixture.reply]);
        assert.equal(mediationDecisions[0].interventionChatMessageId, fixture.agentMessage);
        assert.equal(mediationDecisions[0].coverageEvidenceChatMessageIds, null);
    });

    it("exports the unfinished ranking activity", () => {
        const { document } = entries[1];

        assert.equal(document.design.designType, "ranking");
        assert.equal(document.session.status, "in_progress");
        assert.equal(document.session.currentPhaseId, document.phases[1].id);
        assert.equal(document.finalization.finishedAt, null);
        assert.equal(document.finalization.pending.endedPhaseId, document.phases[1].id);
        assert.deepEqual(document.phases.map(phase => phase.items.map(item => item.name)),
            [["The pharmacist"], ["The patient"]]);
        assert.equal(document.responses.length, 1);
        assert.equal(document.responses[0].rank, 1);
        assert.deepEqual(document.phases[1].groups[0].members.map(m => m.participantId),
            [fixture.student.id, fixture.classmate.id]);
        assert.deepEqual(document.chatMessages.map(message => message.replyToId),
            [null, fixture.rankingMessage.id]);
        assert.ok(document.chatMessages.every(message =>
            message.groupId === fixture.rankingGroup && message.phaseId === document.phases[1].id));
    });

    it("carries no email, device or raw payload", () => {
        const text = JSON.stringify(entries);
        for (const user of [fixture.teacher, fixture.student, fixture.classmate]) {
            assert.ok(!text.includes(user.mail));
        }
        assert.ok(!text.includes(`anonymized-${fixture.forgotten.id}@invalid`));
        assert.ok(!text.includes(DEVICE));
        assert.ok(!text.includes(RAW_TEXT));
    });
});
