// The activity documents of the generic item model, ethicapp-activity-export/v2
// (#1379, epic #1364), built from a fake database: a two-phase activity with
// a team phase, its chat with an agent and a teacher, several response
// iterations, a phase restart with the item instance it superseded and the
// room it closed, a corrected item instance with its revisions (#1421), AI
// service results by reference and a mediation decision with its message
// links.
// Every document must validate against ethicapp-activity-export-v2, read the
// design from the activity's snapshot, and carry no email, device or AI
// service raw payload. Every activity is exported as v2 (V57).
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { deserialize, serialize } from "node:v8";

import { activityEntryPath } from "../activity-entries.js";
import * as queries from "../activity-queries.js";
import {
    buildGenericActivityDocument,
    GENERIC_ACTIVITY_EXPORT_SCHEMA_VERSION,
} from "../generic-activity-document.js";
import { buildGenericActivityEntries } from "../generic-activity-entries.js";
import * as genericQueries from "../generic-activity-queries.js";
import { assertValidGenericActivityDocument } from "./activity-export-validator.mjs";

const TEACHER = 50;
const NOW = new Date("2026-12-20T10:15:00.000Z");
const EMAIL = "camila.fuentes@example.com";
const DEVICE = "Mozilla/5.0 (Macintosh) device-fingerprint";
const RAW_TEXT = "raw text the service sent";
const LIVE_TITLE = "The live design's title, edited after launch";

const GENERIC = 512;
const NOT_STARTED = 520;

const PHASE_1_KEY = "2f6b1c84-3d5e-4a7f-8b9c-0d1e2f3a4b51";
const PHASE_2_KEY = "9a8b7c6d-5e4f-4321-8fed-cba987654352";
const ITEM_1_KEY = "4b3c2d1e-0f9a-4b8c-9d7e-6f5a4b3c2d61";
const ITEM_2_KEY = "5c4d3e2f-1a0b-4c9d-8e8f-7a6b5c4d3e62";
const ITEM_3_KEY = "6d5e4f3a-2b1c-4d0e-9f9a-8b7c6d5e4f63";
const RESULT_ID = "a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d";
const RESPONSE_RESULT_ID = "b2c3d4e5-f6a7-4b8c-9d0e-1f2a3b4c5d6e";
const JOB_ID = "f0e1d2c3-b4a5-4968-8776-655443322110";
const DECISION_ID = "0b9e8a52-7a1f-4f7e-9d43-5c1e2f3a4b01";

const clone = value => deserialize(serialize(value));

function definition(text) {
    return {
        q_text:                                text,
        l_pole:                                "Left",
        r_pole:                                "Right",
        points:                                7,
        just_required:                         true,
        justification_minimum_length_required: false,
        min_just_length:                       0,
    };
}

function snapshot() {
    const item = (key, text) => ({
        key, type:             "semantic-differential", definitionSchema: "semantic-differential/v1",
        definition:       definition(text),
    });
    return {
        schemaVersion: "ethicapp-design/v2",
        title:         "The bridge case",
        phases:        [
            { key:                PHASE_1_KEY, mode:               "individual", chat:               false, anonymous:          false, stdntAmount:        1,
                grouping_algorithm: null, instructions:       "Answer alone.", prevPhasesResponse: [],
                items:              [item(ITEM_1_KEY, "Report?"), item(ITEM_2_KEY, "How serious?")] },
            { key:                PHASE_2_KEY, mode:               "team", chat:               true, anonymous:          true, stdntAmount:        2,
                grouping_algorithm: "random", instructions:       "Discuss.",
                prevPhasesResponse: [PHASE_1_KEY], items:              [item(ITEM_3_KEY, "Who is responsible?")] },
        ],
    };
}

// ─── Fixture rows, shaped as the statements return them ─────────────────────

function sessionRow(overrides) {
    return {
        creator:                TEACHER,
        name:                   "Activity",
        description:            "Section 1",
        status:                 3,
        created_at:             new Date("2026-11-18T13:40:00Z"),
        time_mode:              "none",
        ai_services_enabled:    true,
        archived:               false,
        current_stage:          null,
        finished_at:            new Date("2026-11-18T14:20:00Z"),
        teacher_name:           "Ana Rojas",
        design_uuid:            "8D0F6A2C-1B3E-4F5A-8C7D-9E0F1A2B3C4D",
        design_snapshot:        snapshot(),
        design_schema_version:  "ethicapp-design/v2",
        // A column no statement selects: the live design is never read.
        designTitle:            LIVE_TITLE,
        pending_ended_phase_id: null,
        pending_requested_at:   null,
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
        started_at:       new Date("2026-11-18T13:45:00Z"),
        start_trigger:    "teacher",
        duration_seconds: null,
        ends_at:          null,
        ...overrides,
    };
}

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

function instanceRow(id, phaseId, itemKey, position, overrides = {}) {
    return {
        session_id:        GENERIC,
        phase_id:          phaseId,
        id,
        item_key:          itemKey,
        position,
        item_type:         "semantic-differential",
        definition_schema: "semantic-differential/v1",
        definition:        definition(`Item ${id}`),
        revision:          1,
        superseded_at:     null,
        created_at:        new Date("2026-11-18T13:45:00Z"),
        ...overrides,
    };
}

function responseRow(id, itemInstanceId, userId, iteration, overrides = {}) {
    return {
        session_id:       GENERIC,
        id,
        item_instance_id: itemInstanceId,
        user_id:          userId,
        group_id:         null,
        response_schema:  "semantic-differential-response/v1",
        body:             { value: iteration + 1, justification: `Iteration ${iteration}` },
        item_revision:    1,
        iteration,
        submitted_at:     new Date(Date.UTC(2026, 10, 18, 13, 50, iteration)),
        ...overrides,
    };
}

function messageRow(id, chatRoomId, overrides = {}) {
    return {
        session_id:                 GENERIC,
        id,
        chat_room_id:               chatRoomId,
        item_instance_id:           7304,
        uid:                        9001,
        external_agent_id:          null,
        agent_service_id:           null,
        agent_name:                 null,
        content:                    `Message ${id}`,
        content_type:               "text/plain",
        created_at:                 new Date(Date.UTC(2026, 10, 18, 14, 2, id % 60)),
        parent_id:                  null,
        external_service_result_id: null,
        ...overrides,
    };
}

function decisionRecord() {
    return {
        schemaVersion: "mediation-decision/v1",
        agent:         "Validator",
        pipelineType:  "contentCoverage",
        decisionId:    DECISION_ID,
        decidedAt:     "2026-11-18T11:03:58-03:00",
        trigger:       { kind: "adaptive_window", reason: "quiet_timeout" },
        window:        { messages: [{ messageId: 101, correlationId: "c-6102" }] },
        decision:      "intervene",
        reason:        "The group has not weighed the report.",
    };
}

// The rows of every table, keyed by the statement that reads them.
function fixtureTables() {
    return {
        [queries.ACTIVITY_SESSIONS_SQL]: [
            sessionRow({ id: GENERIC, time_mode: "soft" }),
            // No phase started yet.
            sessionRow({ id:              NOT_STARTED, status:          1, finished_at:     null,
                design_snapshot: JSON.stringify(snapshot()) }),
        ],
        [queries.PHASES_SQL]: [
            phaseRow(GENERIC, 1501, 1),
            phaseRow(GENERIC, 1502, 2, { type:     "team", anon:     true, chat:     true,
                prev_ans: JSON.stringify([PHASE_1_KEY]), grouping: "2:random" }),
            // A phase the snapshot does not have.
            phaseRow(GENERIC, 1503, 3),
        ],
        [queries.GROUPS_SQL]: [
            { session_id: GENERIC, phase_id:   1502, id:         880, leader:     9001,
                member_id:  9001, anon_mask:  "A" },
            { session_id: GENERIC, phase_id:   1502, id:         880, leader:     9001,
                member_id:  9002, anon_mask:  "B" },
        ],
        [queries.PARTICIPANTS_SQL]: [
            participant(GENERIC, 9001, { pseudonym_number: 17 }),
            participant(GENERIC, 9002, { name:       "******", sex:        null, anonymized: true,
                mail:       "anonymized-9002@invalid" }),
        ],
        [genericQueries.AI_SERVICE_RESULTS_SQL]: [
            {
                session_id:       GENERIC, id:               RESULT_ID, service_id:       "polyadic",
                hook_name:        "callback-received", status:           "completed", job_id:           JOB_ID,
                job_hook_name:    "phase-started", phase_id:         1502, group_id:         880, user_id:          null,
                received_at:      new Date("2026-11-18T14:03:59.500Z"),
                processed_at:     new Date("2026-11-18T14:04:00Z"),
                adapter_result:   { payload: { publishedMessages: [{ messageId: 6104 }] } },
                raw_payload:      { text: RAW_TEXT },
                item_instance_id: null, response_id:      null, chat_message_id:  null,
                chat_room_id:     2102,
            },
            {
                session_id:       GENERIC, id:               RESPONSE_RESULT_ID, service_id:       "ats",
                hook_name:        "callback-received", status:           "failed", job_id:           null,
                job_hook_name:    null, phase_id:         1501, group_id:         null, user_id:          9001,
                received_at:      new Date("2026-11-18T13:53:50Z"), processed_at:     null,
                adapter_result:   null, raw_payload:      { text: RAW_TEXT },
                item_instance_id: 7301, response_id:      "5102", chat_message_id:  null,
                chat_room_id:     null,
            },
            {
                session_id:  GENERIC, id:          "c1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d",
                service_id:  "polyadic", hook_name:   "callback-received", status:      "pending",
                received_at: new Date("2026-11-18T14:10:00Z"),
            },
        ],
        [genericQueries.MEDIATION_DECISIONS_SQL]: [
            {
                session_id:       GENERIC, row_id:           "77", service_id:       "polyadic",
                decision_id:      DECISION_ID, phase_id:         1502, group_id:         880,
                chat_room_id:     2102, item_instance_id: null, job_id:           JOB_ID,
                result_id:        RESULT_ID, decided_at:       new Date("2026-11-18T14:03:58Z"),
                received_at:      new Date("2026-11-18T14:03:59.500Z"), record:           decisionRecord(),
            },
        ],
        [genericQueries.ITEM_INSTANCES_SQL]: [
            instanceRow(7301, 1501, ITEM_1_KEY, 0),
            instanceRow(7302, 1501, ITEM_2_KEY, 1),
            instanceRow(7303, 1502, ITEM_3_KEY, 0,
                { superseded_at: new Date("2026-11-18T14:01:30Z") }),
            instanceRow(7304, 1502, ITEM_3_KEY, 0, { revision:   2,
                definition: JSON.stringify(definition("Who is responsible, corrected?")) }),
            // Unusable rows: left out.
            instanceRow(null, 1502, ITEM_3_KEY, 1),
            instanceRow(7399, 1502, "not-a-uuid", 2),
        ],
        [genericQueries.ITEM_INSTANCE_REVISIONS_SQL]: [
            { session_id:       GENERIC, item_instance_id: 7304, revision:         1,
                definition:       definition("Who is responsible?"),
                corrected_at:     new Date("2026-11-18T14:01:30Z"), reason:           null,
                // A column no statement selects; it must still not leak.
                corrected_by:     TEACHER },
            { session_id:       GENERIC, item_instance_id: 7304, revision:         2,
                definition:       JSON.stringify(definition("Who is responsible, corrected?")),
                corrected_at:     new Date("2026-11-18T14:03:10Z"), reason:           "Clearer wording",
                corrected_by:     TEACHER },
            // Unusable rows: left out.
            { session_id:       GENERIC, item_instance_id: 7304, revision:         0,
                definition:       definition("Zero"), corrected_at:     new Date(), reason:           null },
            { session_id:       GENERIC, item_instance_id: 7304, revision:         3, definition:       "[]",
                corrected_at:     new Date(), reason:           null },
        ],
        [genericQueries.PHASE_RESTARTS_SQL]: [
            { session_id:            GENERIC, id:                    31, phase_id:              1502, phase_number:          2,
                restarted_at:          new Date("2026-11-18T14:01:30Z"), reason:                "Started before reading",
                structural_correction: false, superseded_instances:  1, closed_rooms:          1,
                cancelled_jobs:        2, restarted_by:          TEACHER },
            // Unusable: no time.
            { session_id:            GENERIC, id:                    32, phase_id:              1502, phase_number:          2, restarted_at:          null,
                reason:                null, structural_correction: true, superseded_instances:  1, closed_rooms:          1,
                cancelled_jobs:        0, restarted_by:          TEACHER },
        ],
        [genericQueries.CHAT_ROOMS_SQL]: [
            { session_id: GENERIC, phase_id:   1502, id:         2101, group_id:   880,
                opened_at:  new Date("2026-11-18T13:58:00Z"),
                closed_at:  new Date("2026-11-18T14:01:30Z") },
            { session_id: GENERIC, phase_id:   1502, id:         2102, group_id:   880,
                opened_at:  new Date("2026-11-18T14:01:30Z"), closed_at:  null },
        ],
        [genericQueries.RESPONSES_SQL]: [
            responseRow(5101, 7301, 9001, 1),
            responseRow(5102, 7301, 9001, 2),
            responseRow(5103, 7302, 9001, 1),
            responseRow(5104, 7303, 9002, 1, { group_id: 880 }),
            responseRow(5105, 7304, 9001, 1, { group_id:      880, item_revision: 2,
                body:          JSON.stringify({ value: 3 }) }),
            responseRow(5199, 7304, 9001, 0),
        ],
        [genericQueries.CHAT_MESSAGES_SQL]: [
            messageRow(6101, 2101, { item_instance_id: 7303 }),
            messageRow(6102, 2102),
            messageRow(6103, 2102, { uid: 9002, parent_id: 6102, content: "******" }),
            messageRow(6104, 2102, { uid:                        null, item_instance_id:           null, external_agent_id:          3,
                agent_service_id:           "polyadic", agent_name:                 "agente", content_type:               "text/markdown",
                external_service_result_id: RESULT_ID.toUpperCase() }),
            messageRow(6105, 2102, { uid: TEACHER, item_instance_id: null }),
            messageRow(6106, 2102, { uid: null, item_instance_id: null, content_type: "text/html" }),
            messageRow(6199, 2102, { created_at: null }),
        ],
        [genericQueries.MEDIATION_DECISION_MESSAGES_SQL]: [
            { session_id:      GENERIC, decision_row_id: "77", chat_message_id: 6102,
                role:            "window", topic_id:        null },
            { session_id:      GENERIC, decision_row_id: "77", chat_message_id: 6104,
                role:            "intervention", topic_id:        null },
            { session_id:      GENERIC, decision_row_id: "77", chat_message_id: 6102,
                role:            "evidence", topic_id:        "T1" },
            { session_id:      GENERIC, decision_row_id: "77", chat_message_id: 6103,
                role:            "evidence", topic_id:        null },
            { session_id:      GENERIC, decision_row_id: "78", chat_message_id: 6103,
                role:            "window", topic_id:        null },
        ],
    };
}

function fakeDb(tables = fixtureTables()) {
    const calls = [];
    const dbQuery = async (sql, params) => {
        calls.push({ sql, params });
        assert.ok(Object.hasOwn(tables, sql), `unexpected statement:\n${sql}`);
        const rows = clone(tables[sql]);
        if (sql === queries.ACTIVITY_SESSIONS_SQL) {
            return rows;
        }
        const [sessionIds] = params;
        return rows.filter(row => sessionIds.includes(row.session_id));
    };
    return { dbQuery, calls };
}

async function build(tables) {
    const db = fakeDb(tables);
    const result = await buildGenericActivityEntries({
        userId: TEACHER, dbQuery: db.dbQuery, now: () => NOW,
    });
    return { ...result, calls: db.calls };
}

const documentOf = (entries, sessionId) => entries
    .map(entry => entry.document)
    .find(document => document.session.id === sessionId);

describe("activity documents of the generic item model (#1379)", () => {
    it("writes every activity as v2, in session order", async () => {
        const { entries } = await build();
        assert.deepEqual(entries.map(entry => entry.path),
            [1, 2].map(activityEntryPath));
        assert.deepEqual(entries.map(entry => [entry.document.session.id, entry.document.schemaVersion]), [
            [GENERIC, GENERIC_ACTIVITY_EXPORT_SCHEMA_VERSION],
            [NOT_STARTED, GENERIC_ACTIVITY_EXPORT_SCHEMA_VERSION],
        ]);
        for (const { path, kind, document } of entries) {
            assert.equal(kind, "activity_document");
            assertValidGenericActivityDocument(document, path);
        }
    });

    it("reads each statement once for every activity of the teacher", async () => {
        const { calls } = await build();
        const sqls = calls.map(call => call.sql);
        assert.equal(new Set(sqls).size, sqls.length, "every statement once");
        assert.deepEqual(sqls.slice(0, 1), [queries.ACTIVITY_SESSIONS_SQL]);
        for (const sql of [...Object.values(genericQueries), ...Object.values(queries)]) {
            for (const column of ["question_id", "source_kind", "window_chat_message_ids",
                "intervention_chat_message_id", "coverage_evidence_chat_message_ids",
                "differential", "actor", "jigsaw", "designTitle", "design ->> 'type'"]) {
                assert.equal(sql.includes(column), false, `no statement reads ${column}`);
            }
        }
        const paramsOf = sql => calls.filter(call => call.sql === sql).map(call => call.params[0]);
        for (const sql of [...Object.values(genericQueries), queries.PHASES_SQL,
            queries.GROUPS_SQL, queries.PARTICIPANTS_SQL]) {
            assert.deepEqual(paramsOf(sql), [[GENERIC, NOT_STARTED]]);
        }
    });

    it("reads the design from the activity's snapshot, never the live design", async () => {
        const { entries } = await build();
        const document = documentOf(entries, GENERIC);
        assert.deepEqual(document.design, {
            designUuid:    "8d0f6a2c-1b3e-4f5a-8c7d-9e0f1a2b3c4d",
            title:         "The bridge case",
            schemaVersion: "ethicapp-design/v2",
            snapshot:      snapshot(),
        });
        assert.equal(JSON.stringify(document).includes(LIVE_TITLE), false);
        assert.deepEqual(documentOf(entries, NOT_STARTED).design.snapshot, snapshot(),
            "a snapshot stored as JSON text");
        assert.deepEqual(document.phases.map(phase => phase.designPhaseKey),
            [PHASE_1_KEY, PHASE_2_KEY, null]);
    });

    it("exports an activity whose phases have not started with its snapshot and no phase", async () => {
        const { entries } = await build();
        const document = documentOf(entries, NOT_STARTED);
        assert.deepEqual([document.phases, document.responses, document.chatMessages],
            [[], [], []]);
        assert.equal(document.session.status, "initiated");
    });

    it("keeps superseded item instances, marked, and every response iteration", async () => {
        const { entries } = await build();
        const document = documentOf(entries, GENERIC);
        const [individual, team] = document.phases;
        assert.deepEqual(individual.itemInstances.map(instance => instance.id), [7301, 7302]);
        assert.deepEqual(team.itemInstances.map(instance => [
            instance.id, instance.itemKey, instance.revision, instance.superseded,
            instance.supersededAt,
        ]), [
            [7303, ITEM_3_KEY, 1, true, "2026-11-18T14:01:30.000Z"],
            [7304, ITEM_3_KEY, 2, false, null],
        ]);
        assert.equal(team.itemInstances[1].definition.q_text, "Who is responsible, corrected?",
            "a definition stored as JSON text");
        assert.deepEqual(document.responses.map(response => [
            response.id, response.itemInstanceId, response.participantId, response.iteration,
        ]), [[5101, 7301, 9001, 1], [5102, 7301, 9001, 2], [5103, 7302, 9001, 1],
            [5104, 7303, 9002, 1], [5105, 7304, 9001, 1]], "iteration 0 is left out");
        assert.deepEqual(document.responses[4], {
            id:             5105,
            itemInstanceId: 7304,
            participantId:  9001,
            groupId:        880,
            responseSchema: "semantic-differential-response/v1",
            body:           { value: 3 },
            itemRevision:   2,
            iteration:      1,
            submittedAt:    "2026-11-18T13:50:01.000Z",
        });
    });

    it("exports each item instance's revisions and the activity's restarts, not who made them (#1421)", async () => {
        const { entries } = await build();
        const document = documentOf(entries, GENERIC);
        const [individual, team] = document.phases;
        assert.ok(individual.itemInstances.every(instance => instance.revisions.length === 0),
            "an instance never corrected lists none");
        assert.deepEqual(team.itemInstances.map(instance => [instance.id, instance.revisions]), [
            [7303, []],
            [7304, [
                { revision:    1, definition:  definition("Who is responsible?"),
                    correctedAt: "2026-11-18T14:01:30.000Z", reason:      null },
                { revision:    2, definition:  definition("Who is responsible, corrected?"),
                    correctedAt: "2026-11-18T14:03:10.000Z", reason:      "Clearer wording" },
            ]],
        ]);
        assert.deepEqual(document.restarts, [{
            id:                   31,
            phaseId:              1502,
            phaseNumber:          2,
            restartedAt:          "2026-11-18T14:01:30.000Z",
            reason:               "Started before reading",
            structuralCorrection: false,
            supersededInstances:  1,
            closedRooms:          1,
            cancelledJobs:        2,
        }]);
        assert.deepEqual(documentOf(entries, NOT_STARTED).restarts, []);
        const text = JSON.stringify(document);
        assert.equal(/correctedBy|restartedBy|corrected_by|restarted_by/u.test(text), false);
        for (const sql of [genericQueries.ITEM_INSTANCE_REVISIONS_SQL, genericQueries.PHASE_RESTARTS_SQL]) {
            assert.equal(/corrected_by|restarted_by/u.test(sql), false, "no statement reads who made them");
        }
    });

    it("exports the rooms and the chat with each author, content type, parent and item", async () => {
        const { entries } = await build();
        const document = documentOf(entries, GENERIC);
        const team = document.phases[1];
        assert.deepEqual(team.groups, [{ id:       880, leaderId: 9001, members:  [
            { participantId: 9001, anonymousLetter: "A" },
            { participantId: 9002, anonymousLetter: "B" },
        ] }]);
        assert.deepEqual(team.chatRooms, [
            { id:       2101, groupId:  880, openedAt: "2026-11-18T13:58:00.000Z",
                closedAt: "2026-11-18T14:01:30.000Z" },
            { id: 2102, groupId: 880, openedAt: "2026-11-18T14:01:30.000Z", closedAt: null },
        ]);
        const byId = new Map(document.chatMessages.map(message => [message.id, message]));
        assert.deepEqual([...byId.keys()], [6101, 6102, 6103, 6104, 6105, 6106]);
        assert.deepEqual(byId.get(6103).author, { kind: "participant", participantId: 9002 });
        assert.equal(byId.get(6103).replyToId, 6102);
        assert.deepEqual(byId.get(6104).author,
            { kind: "external_agent", serviceId: "polyadic", name: "agente" });
        assert.equal(byId.get(6104).contentType, "text/markdown");
        assert.equal(byId.get(6104).externalServiceResultId, RESULT_ID);
        assert.equal(byId.get(6104).itemInstanceId, null);
        assert.deepEqual(byId.get(6105).author, { kind: "teacher", name: "Ana Rojas" });
        assert.equal(byId.get(6101).chatRoomId, 2101);
        assert.deepEqual(byId.get(6106).author, { kind: "unknown" });
        assert.equal(byId.get(6106).contentType, "text/plain", "an unknown content type");
    });

    it("refers to item instances, responses, messages and rooms from AI service rows", async () => {
        const { entries } = await build();
        const { aiServices } = documentOf(entries, GENERIC);
        assert.deepEqual(aiServices.results.map(result => result.id),
            [RESULT_ID, RESPONSE_RESULT_ID], "the pending result is left out");
        assert.deepEqual(aiServices.results[1], {
            id:             RESPONSE_RESULT_ID,
            serviceId:      "ats",
            hookName:       "callback-received",
            status:         "failed",
            jobId:          null,
            jobHookName:    null,
            phaseId:        1501,
            groupId:        null,
            participantId:  9001,
            itemInstanceId: 7301,
            responseId:     5102,
            chatMessageId:  null,
            chatRoomId:     null,
            receivedAt:     "2026-11-18T13:53:50.000Z",
            processedAt:    null,
            adapterResult:  null,
        });
        const [decision] = aiServices.mediationDecisions;
        assert.equal(decision.chatRoomId, 2102);
        assert.deepEqual(decision.messages, [
            { chatMessageId: 6102, role: "window", topicId: null },
            { chatMessageId: 6104, role: "intervention", topicId: null },
            { chatMessageId: 6102, role: "evidence", topicId: "T1" },
        ], "the decision's own links, without one whose topic is missing");
        assert.deepEqual(decision.record, decisionRecord());
    });

    it("carries no email, device or raw payload", async () => {
        const { entries } = await build();
        for (const { path, document } of entries) {
            const text = JSON.stringify(document);
            assert.equal(text.includes("@"), false, `${path} has no email`);
            assert.equal(text.includes(DEVICE), false, `${path} has no device`);
            assert.equal(text.includes(RAW_TEXT), false, `${path} has no raw payload`);
        }
    });

    it("returns no entry and reads nothing else for a teacher without activities", async () => {
        const none = fixtureTables();
        none[queries.ACTIVITY_SESSIONS_SQL] = [];
        const empty = await build(none);
        assert.deepEqual(empty.entries, []);
        assert.equal(empty.calls.length, 1);
    });

    it("refuses a missing teacher or export time", async () => {
        await assert.rejects(buildGenericActivityEntries({ userId: null, dbQuery: async () => [] }),
            TypeError);
        await assert.rejects(buildGenericActivityEntries({
            userId: TEACHER, dbQuery: async () => [], now: () => "not a date",
        }), TypeError);
    });
});

describe("the generic activity document builder (#1379)", () => {
    const EXPORTED_AT = "2026-12-20T10:15:00.000Z";

    it("gives a document that does not validate when the snapshot cannot be read", () => {
        const document = buildGenericActivityDocument({
            session: sessionRow({ id: 600, design_snapshot: "not JSON" }),
            phases:  [phaseRow(600, 1601, 1)],
        }, EXPORTED_AT);
        assert.equal(document.design.snapshot, null);
        assert.equal(document.phases[0].designPhaseKey, null);
        assert.throws(() => assertValidGenericActivityDocument(document), assert.AssertionError,
            "the package fails rather than describing another design");
    });

    it("keeps a document valid when the columns hold unexpected values", () => {
        const document = buildGenericActivityDocument({
            session: sessionRow({
                id:                    "7", design_uuid:           "not-a-uuid", time_mode:             "fast", status:                9,
                design_snapshot:       snapshot(), design_schema_version: "v2",
            }),
            phases:        [phaseRow(7, "x", 1), phaseRow(7, 1701, "one", { start_trigger: "bell" })],
            itemInstances: [
                instanceRow(7701, 1701, ITEM_1_KEY, -1),
                instanceRow(7702, 1701, ITEM_1_KEY, 0, { definition_schema: "Semantic/v1" }),
                instanceRow(7703, 1701, ITEM_1_KEY, 0, { definition: "[1]" }),
            ],
            chatRooms: [{ phase_id: 1701, id: null, group_id: 1 }],
            responses: [responseRow(7801, 7701, 9001, 1, { response_schema: "x" }),
                responseRow(7802, 7701, 9001, 1, { body: "{" })],
            chatMessages:       [messageRow(7901, null)],
            aiServiceResults:   [{ status: "completed", id: "x", received_at: new Date() }],
            mediationDecisions: [{ decision_id: DECISION_ID, phase_id:    1, decided_at:  NOW,
                received_at: NOW, record:      [] }],
            itemInstanceRevisions: [{ item_instance_id: 7702, revision:         "x", definition:       {},
                corrected_at:     NOW }],
            phaseRestarts: [{ id:                    1, phase_id:              1701, phase_number:          1, restarted_at:          NOW,
                structural_correction: "yes", superseded_instances:  -1, closed_rooms:          0,
                cancelled_jobs:        0, reason:                5 }],
        }, EXPORTED_AT);
        assertValidGenericActivityDocument(document);
        assert.equal(document.design.schemaVersion, "ethicapp-design/v2",
            "the snapshot's own schema version");
        assert.deepEqual(document.phases.map(phase => phase.itemInstances.length), [0]);
        assert.deepEqual([document.responses, document.chatMessages, document.aiServices.results,
            document.aiServices.mediationDecisions, document.restarts], [[], [], [], [], []]);
    });
});
