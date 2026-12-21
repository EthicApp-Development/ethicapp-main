// The activity documents of a takeout package (#1301, epic #1296), built
// from a fake database: a semantic differential activity with groups and
// chat, a ranking activity, AI service results and mediation decisions, an
// unfinished activity and an anonymized participant. Every document must
// validate against ethicapp-activity-export-v1, and none may carry an email,
// a device or an AI service's raw payload.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { deserialize, serialize } from "node:v8";

import { externalAgentAuthorNameSql } from "../../../helpers/external-agent-author.js";
import {
    ACTIVITY_ENTRY_KIND,
    ACTIVITY_ENTRY_MEDIA_TYPE,
    activityEntryPath,
    buildActivityEntries,
} from "../activity-entries.js";
import { designTypeOf, toIsoDateTime, toLocalId } from "../activity-document.js";
import * as queries from "../activity-queries.js";
import { assertValidActivityDocument } from "./activity-export-validator.mjs";

const TEACHER = 50;
const NOW = new Date("2026-12-20T10:15:00.000Z");
const EMAIL = "camila.fuentes@example.com";
const DEVICE = "Mozilla/5.0 (Macintosh) device-fingerprint";
const RAW_TEXT = "raw text the service sent";

const silentLogger = { warn() {} };

const clone = value => deserialize(serialize(value));

// ─── Fixture rows, shaped as activity-queries.js returns them ───────────────

function sessionRow(overrides) {
    return {
        creator:                TEACHER,
        name:                   "Activity",
        description:            "Section 1",
        status:                 3,
        created_at:             new Date("2026-11-18T13:40:00Z"),
        session_type:           "T",
        time_mode:              "none",
        ai_services_enabled:    true,
        archived:               false,
        current_stage:          null,
        finished_at:            new Date("2026-11-18T14:20:00Z"),
        teacher_name:           "Ana Rojas",
        design_uuid:            "8D0F6A2C-1B3E-4F5A-8C7D-9E0F1A2B3C4D",
        design_type:            "semantic_differential",
        designTitle:            "  The bridge case  ",
        pending_ended_phase_id: null,
        pending_requested_at:   null,
        ...overrides,
    };
}

const SD = 412;
const RANKING = 398;
const UNFINISHED = 420;
const ANONYMIZED = 430;
const UNLAUNCHED_TYPE = 440;

function participant(sessionId, id, overrides = {}) {
    return {
        session_id:       sessionId,
        id,
        name:             `Participant ${id}`,
        sex:              "F",
        anonymized:       false,
        pseudonym_number: null,
        // Columns no statement selects; a careless one must still not leak.
        mail:             EMAIL,
        device:           DEVICE,
        ...overrides,
    };
}

function phaseRow(sessionId, id, number, overrides = {}) {
    return {
        session_id:       sessionId,
        id,
        number,
        type:             "individual",
        anon:             false,
        chat:             false,
        prev_ans:         "[]",
        question:         `Instructions of phase ${number}`,
        grouping:         null,
        started_at:       null,
        start_trigger:    null,
        duration_seconds: null,
        ends_at:          null,
        ...overrides,
    };
}

function sdItem(sessionId, phaseId, id, orden = 1) {
    return {
        session_id:         sessionId,
        phase_id:           phaseId,
        id,
        orden,
        title:              "Should the engineer report the fault?",
        title_content_type: "text/markdown",
        tleft:              "Report",
        tright:             "Do not report",
        num:                7,
        justify:            true,
        word_count:         5,
    };
}

function resultRow(sessionId, id, overrides = {}) {
    return {
        session_id:     sessionId,
        id,
        service_id:     "polyadic",
        hook_name:      "callback-received",
        status:         "completed",
        job_id:         "f0e1d2c3-b4a5-4968-8776-655443322110",
        job_hook_name:  "phase-started",
        source_kind:    null,
        source_id:      null,
        phase_id:       1502,
        question_id:    7302,
        group_id:       880,
        user_id:        null,
        received_at:    new Date("2026-11-18T14:05:12.500Z"),
        processed_at:   new Date("2026-11-18T14:05:13.000Z"),
        adapter_result: { hook: "callback-received", status: "completed", payload: { n: 1 } },
        raw_payload:    { text: RAW_TEXT },
        ...overrides,
    };
}

const DECISION_ID = "0b9e8a52-7a1f-4f7e-9d43-5c1e2f3a4b01";

function decisionRecord(overrides = {}) {
    return {
        schemaVersion: "mediation-decision/v1",
        agent:         "Validator",
        pipelineType:  "contentCoverage",
        decisionId:    DECISION_ID,
        decidedAt:     "2026-11-18T11:05:12-03:00",
        trigger:       { kind: "adaptive_window", reason: "quiet_timeout" },
        window:        { messages: [{ messageId: 101, correlationId: "c-101" }] },
        decision:      "intervene",
        reason:        "The group has not weighed the supervisor's evaluation.",
        ...overrides,
    };
}

// The rows of every table, keyed by the statement that reads them.
function fixtureTables() {
    return {
        [queries.ACTIVITY_SESSIONS_SQL]: [
            sessionRow({ id: RANKING, session_type: "R", design_type: "ranking",
                design_uuid: "c4a1e7b2-6f3d-4a8e-9b0c-2d1e3f4a5b6c", designTitle: "Ranking",
                status: 2, current_stage: 1402, finished_at: null }),
            sessionRow({ id: SD, time_mode: "soft" }),
            sessionRow({ id: UNFINISHED, status: 2, current_stage: 1601, finished_at: null,
                pending_ended_phase_id: 1601,
                pending_requested_at: new Date("2026-11-19T10:00:00Z") }),
            sessionRow({ id: ANONYMIZED }),
        ],
        [queries.PHASES_SQL]: [
            phaseRow(RANKING, 1401, 1),
            phaseRow(RANKING, 1402, 2, { type: "team", chat: true, prev_ans: "[0]",
                grouping: "2:random", question: null,
                started_at: new Date("2026-10-02T12:20:00Z"), start_trigger: "teacher" }),
            phaseRow(SD, 1501, 1, { started_at: new Date("2026-11-18T13:45:00Z"),
                start_trigger: "teacher", duration_seconds: 600,
                ends_at: new Date("2026-11-18T13:56:00Z") }),
            phaseRow(SD, 1502, 2, { type: "team", anon: true, chat: true, prev_ans: "[0]",
                grouping: "2:random" }),
            phaseRow(UNFINISHED, 1601, 1, { started_at: "2026-11-19T09:00:00.000Z",
                start_trigger: "deadline" }),
            phaseRow(ANONYMIZED, 1701, 1),
        ],
        [queries.SEMANTIC_DIFFERENTIAL_ITEMS_SQL]: [
            sdItem(SD, 1501, 7301),
            { ...sdItem(SD, 1502, 7302), title_content_type: null },
            sdItem(UNFINISHED, 1601, 7401),
            sdItem(ANONYMIZED, 1701, 7501),
        ],
        [queries.RANKING_ITEMS_SQL]: [
            { session_id: RANKING, phase_id: 1401, id: 3301, name: "The pharmacist",
                jorder: true, justified: true, word_count: 0 },
            { session_id: RANKING, phase_id: 1401, id: 3302, name: "The patient",
                jorder: false, justified: false, word_count: 0 },
            { session_id: RANKING, phase_id: 1402, id: 3303, name: "The pharmacist",
                jorder: true, justified: null, word_count: null },
        ],
        [queries.GROUPS_SQL]: [
            { session_id: RANKING, phase_id: 1402, id: 870, leader: 9101,
                member_id: 9101, anon_mask: "A" },
            { session_id: RANKING, phase_id: 1402, id: 870, leader: 9101,
                member_id: 9102, anon_mask: "B" },
            { session_id: SD, phase_id: 1502, id: 880, leader: null,
                member_id: 9001, anon_mask: "A" },
            { session_id: SD, phase_id: 1502, id: 880, leader: null,
                member_id: 9002, anon_mask: "B" },
            { session_id: SD, phase_id: 1502, id: 881, leader: null,
                member_id: null, anon_mask: null },
        ],
        [queries.PARTICIPANTS_SQL]: [
            participant(RANKING, 9101, { sex: "M" }),
            participant(RANKING, 9102, { sex: null }),
            participant(SD, 9001, { pseudonym_number: 17 }),
            participant(SD, 9002),
            participant(UNFINISHED, 9001),
            // The management console rewrote this account (V12): a
            // placeholder name, no gender, a placeholder email.
            participant(ANONYMIZED, 9301, { name: "******", sex: null, anonymized: true,
                pseudonym_number: 3, mail: "anonymized-9301@invalid" }),
        ],
        [queries.SEMANTIC_DIFFERENTIAL_RESPONSES_SQL]: [
            { session_id: SD, id: 55001, did: 7301, uid: 9001, sel: 2,
                comment: "Safety first.", iteration: 0,
                submitted_at: new Date("2026-11-18T13:50:12Z") },
            { session_id: SD, id: 55002, did: 7302, uid: 9002, sel: 3,
                comment: "Second thoughts.", iteration: 1,
                submitted_at: new Date("2026-11-18T14:02:40Z") },
            { session_id: ANONYMIZED, id: 56001, did: 7501, uid: 9301, sel: 4,
                comment: "******", iteration: 0, submitted_at: null },
        ],
        [queries.RANKING_RESPONSES_SQL]: [
            { session_id: RANKING, id: 21001, stageid: 1401, actorid: 3301, uid: 9101,
                orden: 1, description: "They dispensed the drug.",
                submitted_at: new Date("2026-10-02T12:10:00Z") },
            { session_id: RANKING, id: 21002, stageid: null, actorid: 3302, uid: 9101,
                orden: 2, description: "", submitted_at: new Date("2026-10-02T12:10:00Z") },
        ],
        [queries.SEMANTIC_DIFFERENTIAL_CHAT_SQL]: [
            { session_id: SD, id: 101, did: 7302, group_id: 880, uid: 9001,
                external_agent_id: null, agent_service_id: null, agent_name: null,
                content: "I would report it.", sent_at: new Date("2026-11-18T14:01:00Z"),
                parent_id: null, external_service_result_id: null },
            { session_id: SD, id: 102, did: 7302, group_id: 880, uid: 9002,
                external_agent_id: null, agent_service_id: null, agent_name: null,
                content: "Why?", sent_at: new Date("2026-11-18T14:01:30Z"),
                parent_id: 101, external_service_result_id: null },
            { session_id: SD, id: 106, did: 7302, group_id: 880, uid: null,
                external_agent_id: 3, agent_service_id: "polyadic", agent_name: "Guía",
                content: "What weight does the evaluation have?",
                sent_at: new Date("2026-11-18T14:05:13Z"), parent_id: null,
                external_service_result_id: "A1B2C3D4-E5F6-4A7B-8C9D-0E1F2A3B4C5D" },
            { session_id: SD, id: 107, did: 7302, group_id: 880, uid: TEACHER,
                external_agent_id: null, agent_service_id: null, agent_name: null,
                content: "Five minutes left.", sent_at: new Date("2026-11-18T14:06:00Z"),
                parent_id: null, external_service_result_id: null },
            { session_id: SD, id: 108, did: 7302, group_id: null, uid: null,
                external_agent_id: null, agent_service_id: null, agent_name: null,
                content: "orphan", sent_at: null, parent_id: null,
                external_service_result_id: null },
            { session_id: ANONYMIZED, id: 201, did: 7501, group_id: null, uid: 9301,
                external_agent_id: null, agent_service_id: null, agent_name: null,
                content: "******", sent_at: new Date("2026-11-20T10:00:00Z"),
                parent_id: null, external_service_result_id: null },
        ],
        [queries.RANKING_CHAT_SQL]: [
            { session_id: RANKING, id: 6001, stageid: 1402, group_id: 870, uid: 9102,
                external_agent_id: null, agent_service_id: null, agent_name: null,
                content: "I would put the patient first.",
                sent_at: new Date("2026-10-02T12:21:00Z"), parent_id: null,
                external_service_result_id: null },
            { session_id: RANKING, id: 6002, stageid: 1402, group_id: 870, uid: 9101,
                external_agent_id: null, agent_service_id: null, agent_name: null,
                content: "Why?", sent_at: new Date("2026-10-02T12:21:20Z"), parent_id: 6001,
                external_service_result_id: null },
        ],
        [queries.AI_SERVICE_RESULTS_SQL]: [
            resultRow(SD, "a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d"),
            resultRow(SD, "b1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d", {
                service_id:     "argumentation-tutor",
                hook_name:      "student-response-submitted",
                status:         "failed",
                job_hook_name:  "student-response-submitted",
                source_kind:    "response",
                source_id:      "55001",
                phase_id:       1501,
                question_id:    7301,
                group_id:       null,
                user_id:        9001,
                processed_at:   null,
                adapter_result: null,
            }),
            resultRow(SD, "c1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d", {
                status: "unknown-correlation", job_id: null, job_hook_name: null,
                phase_id: null, question_id: null, group_id: null,
            }),
            // Not consumed by any handler: left out.
            resultRow(SD, "d1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d", { status: "pending" }),
        ],
        [queries.MEDIATION_DECISIONS_SQL]: [
            {
                session_id:                         SD,
                service_id:                         "polyadic",
                decision_id:                        DECISION_ID,
                phase_id:                           1502,
                question_id:                        7302,
                group_id:                           880,
                job_id:                             "f0e1d2c3-b4a5-4968-8776-655443322110",
                result_id:                          "a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d",
                decided_at:                         new Date("2026-11-18T14:05:12Z"),
                received_at:                        new Date("2026-11-18T14:05:12.600Z"),
                record:                             decisionRecord(),
                // bigint[] arrives as strings.
                window_chat_message_ids:            ["101", null, "102"],
                intervention_chat_message_id:       "106",
                coverage_evidence_chat_message_ids: null,
            },
            {
                session_id:                         SD,
                service_id:                         "polyadic",
                decision_id:                        "1b9e8a52-7a1f-4f7e-9d43-5c1e2f3a4b01",
                phase_id:                           1502,
                question_id:                        7302,
                group_id:                           880,
                job_id:                             null,
                result_id:                          null,
                decided_at:                         new Date("2026-11-18T14:07:00Z"),
                received_at:                        new Date("2026-11-18T14:07:00Z"),
                record:                             decisionRecord({
                    decisionId:    "1b9e8a52-7a1f-4f7e-9d43-5c1e2f3a4b01",
                    decision:      "no_intervention",
                    topicCoverage: { topics: [] },
                }),
                window_chat_message_ids:            [],
                intervention_chat_message_id:       null,
                coverage_evidence_chat_message_ids: [[101, 102], [], [null]],
            },
        ],
    };
}

/**
 * A fake dbQuery over fixture tables: the sessions statement filters by
 * teacher, every other one by the session ids it is given.
 */
function createFakeDb(tables = fixtureTables()) {
    const calls = [];
    const dbQuery = async (sql, params) => {
        calls.push({ sql, params });
        assert.ok(Object.hasOwn(tables, sql), "unexpected statement");
        const rows = tables[sql];
        if (sql === queries.ACTIVITY_SESSIONS_SQL) {
            return rows
                .filter(row => (row.creator ?? TEACHER) === params[0])
                .map(row => clone(row));
        }
        const ids = new Set(params[0]);
        return rows.filter(row => ids.has(row.session_id)).map(row => clone(row));
    };
    return { dbQuery, calls };
}

async function build(tables) {
    const { dbQuery, calls } = createFakeDb(tables);
    const result = await buildActivityEntries({
        userId: TEACHER,
        dbQuery,
        now:    () => NOW,
        logger: silentLogger,
    });
    return { ...result, calls };
}

function documentOf(entries, sessionId) {
    const entry = entries.find(candidate => candidate.document.session.id === sessionId);
    assert.ok(entry, `no document for session ${sessionId}`);
    return entry.document;
}

// ─── Tests ──────────────────────────────────────────────────────────────────

describe("takeout activity documents (#1301)", () => {
    it("builds one valid entry per activity, in session id order", async () => {
        const { entries } = await build();

        assert.deepEqual(
            entries.map(entry => [entry.path, entry.document.session.id]),
            [
                ["activities/1/activity.json", RANKING],
                ["activities/2/activity.json", SD],
                ["activities/3/activity.json", UNFINISHED],
                ["activities/4/activity.json", ANONYMIZED],
            ]
        );
        for (const entry of entries) {
            assert.equal(entry.kind, ACTIVITY_ENTRY_KIND);
            assert.equal(entry.kind, "activity_document");
            assert.equal(entry.mediaType, ACTIVITY_ENTRY_MEDIA_TYPE);
            assert.equal(entry.mediaType, "application/json");
            assert.equal(entry.document.exportedAt, NOW.toISOString());
            assertValidActivityDocument(entry.document, entry.path);
        }
    });

    it("exports a semantic differential activity with its phases, groups and chat", async () => {
        const document = documentOf((await build()).entries, SD);

        assert.deepEqual(document.session, {
            id:                SD,
            name:              "Activity",
            description:       "Section 1",
            status:            "finished",
            createdAt:         "2026-11-18T13:40:00.000Z",
            timeMode:          "soft",
            aiServicesEnabled: true,
            archived:          false,
            currentPhaseId:    null,
        });
        assert.deepEqual(document.design, {
            designUuid: "8d0f6a2c-1b3e-4f5a-8c7d-9e0f1a2b3c4d",
            designType: "semantic_differential",
            title:      "The bridge case",
        });
        assert.deepEqual(document.phases.map(phase => phase.id), [1501, 1502]);
        assert.deepEqual(document.phases[0].clock, {
            startedAt:       "2026-11-18T13:45:00.000Z",
            startTrigger:    "teacher",
            durationSeconds: 600,
            endsAt:          "2026-11-18T13:56:00.000Z",
        });
        assert.equal(document.phases[0].instructions, "Instructions of phase 1");
        assert.deepEqual(document.phases[0].items, [{
            id:                        7301,
            number:                    1,
            text:                      "Should the engineer report the fault?",
            textContentType:           "text/markdown",
            leftPole:                  "Report",
            rightPole:                 "Do not report",
            scaleSize:                 7,
            justificationRequired:     true,
            minimumJustificationWords: 5,
        }]);
        assert.equal(document.phases[1].items[0].textContentType, null);
        assert.deepEqual(document.phases[1].groups, [
            {
                id:       880,
                leaderId: null,
                members:  [
                    { participantId: 9001, anonymousLetter: "A" },
                    { participantId: 9002, anonymousLetter: "B" },
                ],
            },
            { id: 881, leaderId: null, members: [] },
        ]);
        assert.deepEqual(document.participants.map(p => [p.id, p.pseudonymNumber]),
            [[9001, 17], [9002, null]]);
        assert.deepEqual(document.responses.map(r => [r.id, r.itemId, r.value, r.iteration]),
            [[55001, 7301, 2, 0], [55002, 7302, 3, 1]]);

        const authors = Object.fromEntries(document.chatMessages.map(m => [m.id, m.author]));
        assert.deepEqual(authors, {
            101: { kind: "participant", participantId: 9001 },
            102: { kind: "participant", participantId: 9002 },
            106: { kind: "external_agent", serviceId: "polyadic", name: "Guía" },
            107: { kind: "teacher", name: "Ana Rojas" },
            108: { kind: "unknown" },
        });
        const reply = document.chatMessages.find(message => message.id === 102);
        assert.equal(reply.replyToId, 101);
        assert.equal(reply.itemId, 7302);
        assert.equal(reply.groupId, 880);
        assert.equal(
            document.chatMessages.find(message => message.id === 106).externalServiceResultId,
            "a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d"
        );
        assert.deepEqual(document.finalization, {
            finishedAt: "2026-11-18T14:20:00.000Z",
            pending:    null,
        });
    });

    it("exports a ranking activity with its items, responses and chat", async () => {
        const document = documentOf((await build()).entries, RANKING);

        assert.equal(document.design.designType, "ranking");
        assert.equal(document.session.status, "in_progress");
        assert.equal(document.session.currentPhaseId, 1402);
        assert.deepEqual(document.phases[0].items[0], {
            id:                        3301,
            name:                      "The pharmacist",
            orderJustified:            true,
            justified:                 true,
            minimumJustificationWords: 0,
        });
        assert.deepEqual(document.phases[1].items[0].justified, null);
        assert.deepEqual(document.phases[1].groups, [{
            id:       870,
            leaderId: 9101,
            members:  [
                { participantId: 9101, anonymousLetter: "A" },
                { participantId: 9102, anonymousLetter: "B" },
            ],
        }]);
        assert.deepEqual(document.responses[0], {
            id:            21001,
            phaseId:       1401,
            itemId:        3301,
            participantId: 9101,
            rank:          1,
            justification: "They dispensed the drug.",
            submittedAt:   "2026-10-02T12:10:00.000Z",
        });
        assert.equal(document.responses[1].phaseId, null);
        assert.ok(document.responses.every(response => !("iteration" in response)));
        assert.deepEqual(document.chatMessages.map(m => [m.id, m.phaseId, m.replyToId]),
            [[6001, 1402, null], [6002, 1402, 6001]]);
        assert.ok(document.chatMessages.every(message => !("itemId" in message)));
        assert.deepEqual(document.participants.map(p => [p.id, p.gender]),
            [[9101, "M"], [9102, null]]);
    });

    it("exports stored AI service results and mediation decisions, never raw payloads", async () => {
        const document = documentOf((await build()).entries, SD);
        const { results, mediationDecisions } = document.aiServices;

        assert.deepEqual(results.map(result => [result.id, result.status]), [
            ["a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d", "completed"],
            ["b1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d", "failed"],
            ["c1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d", "unknown-correlation"],
        ]);
        assert.deepEqual(results[0].adapterResult,
            { hook: "callback-received", status: "completed", payload: { n: 1 } });
        assert.deepEqual(results[1], {
            id:            "b1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d",
            serviceId:     "argumentation-tutor",
            hookName:      "student-response-submitted",
            status:        "failed",
            jobId:         "f0e1d2c3-b4a5-4968-8776-655443322110",
            jobHookName:   "student-response-submitted",
            source:        { kind: "response", id: 55001 },
            phaseId:       1501,
            questionId:    7301,
            groupId:       null,
            participantId: 9001,
            receivedAt:    "2026-11-18T14:05:12.500Z",
            processedAt:   null,
            adapterResult: null,
        });
        assert.equal(results[2].jobId, null);

        assert.equal(mediationDecisions.length, 2);
        assert.deepEqual(mediationDecisions[0].windowChatMessageIds, [101, null, 102]);
        assert.equal(mediationDecisions[0].interventionChatMessageId, 106);
        assert.equal(mediationDecisions[0].coverageEvidenceChatMessageIds, null);
        assert.equal(mediationDecisions[0].record.decisionId, DECISION_ID);
        assert.deepEqual(mediationDecisions[1].coverageEvidenceChatMessageIds,
            [[101, 102], [], [null]]);
        assert.equal(mediationDecisions[1].resultId, null);

        const text = JSON.stringify(document);
        assert.ok(!text.includes(RAW_TEXT), "a raw payload leaked");
        assert.ok(!text.includes("rawPayload") && !text.includes("raw_payload"));
        assert.ok(!text.includes("sanitized"));
    });

    it("exports an unfinished activity with its current phase and pending finalization", async () => {
        const document = documentOf((await build()).entries, UNFINISHED);

        assert.equal(document.session.status, "in_progress");
        assert.equal(document.session.currentPhaseId, 1601);
        assert.equal(document.phases[0].clock.startTrigger, "deadline");
        assert.equal(document.phases[0].clock.startedAt, "2026-11-19T09:00:00.000Z");
        assert.deepEqual(document.finalization, {
            finishedAt: null,
            pending:    { endedPhaseId: 1601, requestedAt: "2026-11-19T10:00:00.000Z" },
        });
        assert.deepEqual(document.responses, []);
        assert.deepEqual(document.aiServices, { results: [], mediationDecisions: [] });
    });

    it("exports an activity that has not started a phase yet", async () => {
        const tables = fixtureTables();
        tables[queries.ACTIVITY_SESSIONS_SQL] = [sessionRow({
            id: 500, status: 1, finished_at: null, time_mode: "hard", ai_services_enabled: false,
            archived: true,
        })];
        const { entries } = await build(tables);

        assert.equal(entries.length, 1);
        const { document } = entries[0];
        assertValidActivityDocument(document);
        assert.equal(document.session.status, "initiated");
        assert.equal(document.session.timeMode, "hard");
        assert.equal(document.session.aiServicesEnabled, false);
        assert.equal(document.session.archived, true);
        assert.deepEqual(document.phases, []);
        assert.deepEqual(document.participants, []);
    });

    it("exports an anonymized participant as stored", async () => {
        const document = documentOf((await build()).entries, ANONYMIZED);

        assert.deepEqual(document.participants, [{
            id:              9301,
            name:            "******",
            gender:          null,
            pseudonymNumber: 3,
            anonymized:      true,
        }]);
        assert.equal(document.responses[0].justification, "******");
        assert.equal(document.responses[0].submittedAt, null);
        assert.deepEqual(document.chatMessages[0].author,
            { kind: "participant", participantId: 9301 });
    });

    it("puts no email and no device in any document", async () => {
        const { entries } = await build();
        const text = JSON.stringify(entries);

        assert.ok(!text.includes(EMAIL));
        assert.ok(!text.includes("anonymized-9301@invalid"));
        assert.ok(!text.includes(DEVICE));
        assert.ok(!/"(mail|email|device)"/u.test(text));
    });

    it("would not validate a document that carried a participant's email", async () => {
        const { entries } = await build();
        const document = clone(documentOf(entries, SD));
        document.participants[0].email = EMAIL;
        assert.throws(() => assertValidActivityDocument(document), /should be valid/u);
    });

    it("reads no email, device or raw payload in any statement", () => {
        const statements = Object.entries(queries).filter(([, value]) => typeof value === "string");
        assert.ok(statements.length >= 12);
        for (const [name, sql] of statements) {
            // The author name of an agent's message reads the callback's
            // per-room name, as the reports do (#1026), and nothing else.
            const own = sql
                .replace(externalAgentAuthorNameSql("dc"), "")
                .replace(externalAgentAuthorNameSql("c"), "");
            assert.ok(!/\bmail\b/u.test(own), `${name} reads an email`);
            assert.ok(!/\bdevice\b/u.test(own), `${name} reads a device`);
            assert.ok(!/raw_payload|sanitized_payload/u.test(own), `${name} reads a payload`);
        }
    });

    it("reads each table once for the whole teacher, by design type", async () => {
        const { calls } = await build();
        const counts = new Map();
        for (const { sql } of calls) {
            counts.set(sql, (counts.get(sql) ?? 0) + 1);
        }
        assert.ok([...counts.values()].every(count => count === 1));
        assert.equal(calls.length, 12);

        const paramsOf = sql => calls.find(call => call.sql === sql).params[0];
        assert.deepEqual(paramsOf(queries.ACTIVITY_SESSIONS_SQL), TEACHER);
        assert.deepEqual(paramsOf(queries.PHASES_SQL), [RANKING, SD, UNFINISHED, ANONYMIZED]);
        assert.deepEqual(paramsOf(queries.SEMANTIC_DIFFERENTIAL_ITEMS_SQL),
            [SD, UNFINISHED, ANONYMIZED]);
        assert.deepEqual(paramsOf(queries.RANKING_RESPONSES_SQL), [RANKING]);
        assert.deepEqual(paramsOf(queries.RANKING_CHAT_SQL), [RANKING]);
    });

    it("returns no entry and reads nothing else for a teacher without activities", async () => {
        const tables = fixtureTables();
        tables[queries.ACTIVITY_SESSIONS_SQL] = [];
        const { entries, calls } = await build(tables);

        assert.deepEqual(entries, []);
        assert.equal(calls.length, 1);
    });

    it("falls back to the session's type and leaves out an activity of unknown type", async () => {
        const tables = fixtureTables();
        tables[queries.ACTIVITY_SESSIONS_SQL] = [
            sessionRow({ id: RANKING, design_type: null, design_uuid: null, designTitle: null,
                session_type: "R" }),
            sessionRow({ id: UNLAUNCHED_TYPE, design_type: "jigsaw", session_type: "X" }),
            sessionRow({ id: SD, design_type: undefined, session_type: "T" }),
        ];
        const warnings = [];
        const { dbQuery } = createFakeDb(tables);
        const { entries } = await buildActivityEntries({
            userId: TEACHER,
            dbQuery,
            now:    () => NOW.getTime(),
            logger: { warn: message => warnings.push(message) },
        });

        assert.deepEqual(entries.map(entry => [entry.path, entry.document.design.designType]), [
            ["activities/1/activity.json", "ranking"],
            ["activities/2/activity.json", "semantic_differential"],
        ]);
        assert.deepEqual(entries[0].document.design, {
            designUuid: null,
            designType: "ranking",
            title:      null,
        });
        assert.equal(warnings.length, 1);
        assert.match(warnings[0], /session 440/u);
        for (const entry of entries) {
            assertValidActivityDocument(entry.document, entry.path);
        }
    });

    it("keeps documents valid when legacy columns hold unexpected values", async () => {
        const tables = fixtureTables();
        tables[queries.ACTIVITY_SESSIONS_SQL] = [sessionRow({
            id: SD, status: 9, time_mode: "strict", created_at: "not a date",
            design_uuid: "not-a-uuid", ai_services_enabled: null, archived: null,
            pending_requested_at: "garbage",
        })];
        tables[queries.PHASES_SQL] = [
            phaseRow(SD, 1501, 1, { start_trigger: "robot", duration_seconds: 0,
                ends_at: "garbage" }),
            phaseRow(SD, 0, 2),
        ];
        tables[queries.GROUPS_SQL] = [
            { session_id: SD, phase_id: 1501, id: 880, leader: 0, member_id: 9001,
                anon_mask: "  " },
        ];
        tables[queries.SEMANTIC_DIFFERENTIAL_ITEMS_SQL] = [
            { ...sdItem(SD, 1501, 7301), title_content_type: "text/html", tleft: null },
        ];
        tables[queries.PARTICIPANTS_SQL] = [participant(SD, 9001, { sex: "FX", name: null })];
        tables[queries.SEMANTIC_DIFFERENTIAL_CHAT_SQL] = [
            { session_id: SD, id: 101, did: 7301, group_id: "880", uid: null,
                external_agent_id: 3, agent_service_id: "polyadic", agent_name: null,
                content: null, sent_at: "garbage", parent_id: -1,
                external_service_result_id: "not-a-uuid" },
        ];
        tables[queries.AI_SERVICE_RESULTS_SQL] = [
            resultRow(SD, "a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d", {
                source_kind: "phase", source_id: "12", phase_id: 0, adapter_result: undefined,
            }),
            resultRow(SD, "not-a-uuid"),
        ];
        tables[queries.MEDIATION_DECISIONS_SQL] = [];

        const { entries } = await build(tables);
        const { document } = entries[0];
        assertValidActivityDocument(document);

        assert.equal(document.session.status, null);
        assert.equal(document.session.timeMode, "none");
        assert.equal(document.session.createdAt, null);
        assert.equal(document.design.designUuid, null);
        assert.equal(document.finalization.pending, null);
        assert.deepEqual(document.phases.map(phase => phase.id), [1501]);
        assert.deepEqual(document.phases[0].clock,
            { startedAt: null, startTrigger: null, durationSeconds: null, endsAt: null });
        assert.deepEqual(document.phases[0].groups,
            [{ id: 880, leaderId: null, members: [{ participantId: 9001, anonymousLetter: null }] }]);
        assert.equal(document.phases[0].items[0].textContentType, null);
        assert.equal(document.participants[0].gender, null);
        assert.deepEqual(document.chatMessages[0].author,
            { kind: "external_agent", serviceId: "polyadic", name: "" });
        assert.equal(document.chatMessages[0].groupId, 880);
        assert.deepEqual(document.aiServices.results.map(result => result.source), [null]);
        assert.equal(document.aiServices.results[0].adapterResult, null);
    });

    it("refuses a missing teacher id or time", async () => {
        const { dbQuery } = createFakeDb();
        await assert.rejects(buildActivityEntries({ dbQuery }), TypeError);
        await assert.rejects(buildActivityEntries({ userId: "x", dbQuery }), TypeError);
        await assert.rejects(
            buildActivityEntries({ userId: TEACHER, dbQuery, now: () => "never" }),
            TypeError
        );
    });
});

describe("takeout activity helpers (#1301)", () => {
    it("names activity paths by position from 1", () => {
        assert.equal(activityEntryPath(1), "activities/1/activity.json");
        assert.equal(activityEntryPath(12), "activities/12/activity.json");
        assert.throws(() => activityEntryPath(0), RangeError);
        assert.throws(() => activityEntryPath(1.5), RangeError);
    });

    it("reads local ids and times defensively", () => {
        assert.equal(toLocalId("42"), 42);
        assert.equal(toLocalId(0), null);
        assert.equal(toLocalId(""), null);
        assert.equal(toLocalId("9007199254740993"), null);
        assert.equal(toIsoDateTime(new Date("2026-01-01T00:00:00Z")), "2026-01-01T00:00:00.000Z");
        assert.equal(toIsoDateTime("2026-01-01T00:00:00Z"), "2026-01-01T00:00:00.000Z");
        assert.equal(toIsoDateTime(new Date(Number.NaN)), null);
        assert.equal(toIsoDateTime(null), null);
    });

    it("tells the design type from the design, else from the session", () => {
        assert.equal(designTypeOf({ design_type: "ranking", session_type: "T" }), "ranking");
        assert.equal(designTypeOf({ design_type: null, session_type: "T" }),
            "semantic_differential");
        assert.equal(designTypeOf({ design_type: null, session_type: "J" }),
            "semantic_differential");
        assert.equal(designTypeOf({ design_type: null, session_type: "r" }), "ranking");
        assert.equal(designTypeOf({ design_type: "other", session_type: null }), null);
    });

    it("reads the design's root title, as ethicapp-design/v2 holds it (#1332)", () => {
        assert.match(queries.ACTIVITY_SESSIONS_SQL, /d\.design ->> 'title' AS "designTitle"/u);
        assert.doesNotMatch(queries.ACTIVITY_SESSIONS_SQL, /metainfo/u);
        // A v2 document has no design type: the session's own type decides.
        assert.equal(designTypeOf({ design_type: null, session_type: "R" }), "ranking");
    });
});
