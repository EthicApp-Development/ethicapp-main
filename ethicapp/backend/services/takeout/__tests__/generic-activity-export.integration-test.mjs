// Integration tests for the activity documents of the generic item model,
// ethicapp-activity-export/v2 (#1379, epic #1364), against a real PostgreSQL
// database with every migration applied (V56 and later). A teacher's activity
// launched with a design snapshot has an individual phase and a team phase
// restarted once (a superseded item instance and a closed room), responses
// with several iterations, a chat with a reply, a teacher's message and an AI
// service agent's message published by a callback result, a result of a
// response, and a mediation decision with its message links (decision C).
// The teacher also has an activity launched with a snapshot whose phases
// have not started. Another teacher's activity of the generic model, in which
// the first teacher's student also answered and wrote, is in the database
// too, and none of it may reach the package. The package builder assembles
// the whole package; every JSON entry must validate (the v2
// document against ethicapp-activity-export-v2, its snapshot against the
// design v2 schema and the item schemas), the design must come from the
// snapshot and not from the live design edited after launch, and no entry
// may carry an email.
//
// Run with `npm run test:integration`, setting ETHICAPP_INTEGRATION_DATABASE_URL
// to a disposable database. Each test uses accounts of its own; the rows it
// inserts are not removed.

import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { URL } from "node:url";
import { after, before, describe, it } from "node:test";
import { Validator } from "@cfworker/json-schema";
import pg from "pg";

import { createTakeoutPackageBuilder } from "../takeout-package-builder.js";
import { readTakeoutPackage } from "./takeout-package-reader.mjs";

const DATABASE_URL = process.env.ETHICAPP_INTEGRATION_DATABASE_URL;
const SKIP_REASON = DATABASE_URL
    ? false
    : "ETHICAPP_INTEGRATION_DATABASE_URL is not set; integration tests skipped.";

const BASE_URL = "http://localhost:8080";
const RAW_TEXT = "unsanitized text a service sent";
const LIVE_TITLE = "The live design, edited after the launch";
const OTHER_TITLE = "Another teacher's activity";
const silentLogger = { info() {}, warn() {}, error() {} };

const SCHEMAS_URL = new URL("../../../../../canonical-schemas/", import.meta.url);
const compile = file => new Validator(
    JSON.parse(fs.readFileSync(new URL(file, SCHEMAS_URL), "utf8")), "2020-12", false
);
const designValidator = compile("design/ethicapp-design-v2.schema.json");
const definitionValidator = compile("items/semantic-differential/definition-v1.schema.json");
const responseValidator = compile("items/semantic-differential/response-v1.schema.json");
const decisionValidator = compile("ai-additions/mediation-decision.v1.schema.json");

let pool = null;
const query = async (sql, params = []) => (await pool.query(sql, params)).rows;
const one = async (sql, params) => (await query(sql, params))[0];

async function createUser(role, name, sex = null) {
    const mail = `it-1379-${randomUUID()}@integration.test`;
    const user = await one(
        "INSERT INTO users (name, mail, role, sex) VALUES ($1, $2, $3, $4) RETURNING id",
        [name, mail, role, sex]
    );
    return { id: user.id, mail };
}

const KEYS = {
    phase1: randomUUID(),
    phase2: randomUUID(),
    item1:  randomUUID(),
    item2:  randomUUID(),
    item3:  randomUUID(),
};

function definition(text, minimum = 0) {
    return {
        q_text:                                text,
        l_pole:                                "Report",
        r_pole:                                "Do not report",
        points:                                7,
        just_required:                         minimum > 0,
        justification_minimum_length_required: minimum > 0,
        min_just_length:                       minimum,
    };
}

function designDocument(title) {
    const item = (key, text) => ({
        key, type:             "semantic-differential", definitionSchema: "semantic-differential/v1",
        definition:       definition(text),
    });
    return {
        schemaVersion: "ethicapp-design/v2",
        title,
        phases:        [
            { key:                KEYS.phase1, mode:               "individual", chat:               false, anonymous:          false, stdntAmount:        1,
                grouping_algorithm: null, instructions:       "Answer on your own.",
                prevPhasesResponse: [],
                items:              [item(KEYS.item1, "Should she report it?"), item(KEYS.item2, "How serious?")] },
            { key:                KEYS.phase2, mode:               "team", chat:               true, anonymous:          true, stdntAmount:        2,
                grouping_algorithm: "random", instructions:       "Discuss with your team.",
                prevPhasesResponse: [KEYS.phase1],
                items:              [item(KEYS.item3, "Who is responsible?")] },
        ],
    };
}

async function createSession(teacherId, name, status = 3) {
    const session = await one(`
        INSERT INTO sessions (name, descr, creator, time, status, type, finished_at)
        VALUES ($1, 'Integration', $2, now(), $3::integer, 'T',
                CASE WHEN $3::integer = 3 THEN now() END)
        RETURNING id
    `, [name, teacherId, status]);
    return session.id;
}

async function createPhase(sessionId, number, mode) {
    const phase = await one(`
        INSERT INTO stages (number, type, chat, anon, sesid, question, prev_ans, grouping, started_at)
        VALUES ($1, $2, $3, $3, $4, $5, '[]', $6, now())
        RETURNING id
    `, [number, mode, mode === "team", sessionId, `Instructions ${number}`,
        mode === "team" ? "2:random" : null]);
    return phase.id;
}

async function createInstance(sessionId, phaseId, itemKey, position, text, extra = {}) {
    const instance = await one(`
        INSERT INTO item_instances (session_id, phase_id, item_key, position, item_type,
                                    definition_schema, definition, revision, superseded_at)
        VALUES ($1, $2, $3, $4, 'semantic-differential', 'semantic-differential/v1', $5::jsonb,
                $6, $7)
        RETURNING id
    `, [sessionId, phaseId, itemKey, position, JSON.stringify(definition(text)),
        extra.revision ?? 1, extra.supersededAt ?? null]);
    return instance.id;
}

async function respond(instanceId, userId, iteration, body, { groupId = null, revision = 1 } = {}) {
    const response = await one(`
        INSERT INTO responses (item_instance_id, user_id, group_id, response_schema, body,
                               item_revision, iteration, submitted_at)
        VALUES ($1, $2, $3, 'semantic-differential-response/v1', $4::jsonb, $5, $6::integer,
                now() + $6::integer * interval '1 second')
        RETURNING id
    `, [instanceId, userId, groupId, JSON.stringify(body), revision, iteration]);
    return response.id;
}

async function say(roomId, fields) {
    const message = await one(`
        INSERT INTO chat_messages (chat_room_id, item_instance_id, user_id, external_agent_id,
                                   external_service_result_id, parent_id, content, content_type,
                                   created_at)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, clock_timestamp())
        RETURNING id
    `, [roomId, fields.itemInstanceId ?? null, fields.userId ?? null, fields.agentId ?? null,
        fields.resultId ?? null, fields.parentId ?? null, fields.content,
        fields.contentType ?? "text/plain"]);
    return message.id;
}

describe("activity documents of the generic item model on PostgreSQL (#1379)", { skip: SKIP_REASON }, () => {
    let root;
    let fixture;
    let built;

    before(async () => {
        pool = new pg.Pool({ connectionString: DATABASE_URL, max: 4 });
        root = fs.mkdtempSync(path.join(os.tmpdir(), "ethicapp-it-1379-"));

        const teacher = await createUser("P", "Ana Rojas");
        const student = await createUser("A", "Camila Fuentes", "F");
        const classmate = await createUser("A", "Jordan Lee");
        // Wrote a chat message only: not joined, in no group.
        const latecomer = await createUser("A", "Late Comer");
        // Only an AI service result names this account.
        const tutored = await createUser("A", "Only Tutored");

        const design = await one(`
            INSERT INTO designs (creator, design)
            VALUES ($1, $2::jsonb)
            RETURNING id, design_uuid::text AS design_uuid
        `, [teacher.id, JSON.stringify(designDocument("The bridge case"))]);

        // ── Another teacher's activity, which the package leaves out ──────
        const otherTeacher = await createUser("P", "Other Teacher");
        const otherStudent = await createUser("A", "Other Student");
        const otherDesign = await one(`
            INSERT INTO designs (creator, design)
            VALUES ($1, $2::jsonb)
            RETURNING id, design_uuid::text AS design_uuid
        `, [otherTeacher.id, JSON.stringify(designDocument(OTHER_TITLE))]);
        const otherSessionId = await createSession(otherTeacher.id, OTHER_TITLE);
        await query(`
            INSERT INTO activity (design, session, design_snapshot, design_schema_version)
            VALUES ($1, $2, $3::jsonb, 'ethicapp-design/v2')
        `, [otherDesign.id, otherSessionId, JSON.stringify(designDocument(OTHER_TITLE))]);
        for (const user of [student, otherStudent]) {
            await query("INSERT INTO sesusers (sesid, uid) VALUES ($1, $2)", [otherSessionId, user.id]);
        }
        const otherPhase = await createPhase(otherSessionId, 1, "team");
        const otherGroup = await one(
            "INSERT INTO teams (sesid, leader, stageid) VALUES ($1, $2, $3) RETURNING id",
            [otherSessionId, student.id, otherPhase]
        );
        await query(`
            INSERT INTO teamusers (tmid, uid, anon_mask) VALUES ($1, $2, 'A'), ($1, $3, 'B')
        `, [otherGroup.id, student.id, otherStudent.id]);
        const otherItem = await createInstance(otherSessionId, otherPhase, KEYS.item1, 0,
            `${OTHER_TITLE}: the question`);
        const otherRoom = await one(`
            INSERT INTO chat_rooms (session_id, phase_id, group_id) VALUES ($1, $2, $3) RETURNING id
        `, [otherSessionId, otherPhase, otherGroup.id]);
        const otherRows = {
            responses: [
                await respond(otherItem, student.id, 1,
                    { value: 5, justification: `${OTHER_TITLE}: Camila's answer` },
                    { groupId: otherGroup.id }),
                await respond(otherItem, otherStudent.id, 1,
                    { value: 6, justification: `${OTHER_TITLE}: the other answer` },
                    { groupId: otherGroup.id }),
            ],
            messages: [
                await say(otherRoom.id, { userId: student.id, content: `${OTHER_TITLE}: Camila says` }),
                await say(otherRoom.id, { userId: otherStudent.id, content: `${OTHER_TITLE}: reply` }),
            ],
        };

        // ── An activity launched with a snapshot, not started yet ─────────
        const notStartedSession = await createSession(teacher.id, "Not started", 1);
        await query(`
            INSERT INTO activity (design, session, design_snapshot, design_schema_version)
            VALUES ($1, $2, $3::jsonb, 'ethicapp-design/v2')
        `, [design.id, notStartedSession, JSON.stringify(designDocument("The bridge case"))]);
        await query("INSERT INTO sesusers (sesid, uid) VALUES ($1, $2)", [notStartedSession, student.id]);

        // ── The activity of the generic model ─────────────────────────────
        const sessionId = await createSession(teacher.id, "Generic activity");
        await query(`
            INSERT INTO activity (design, session, design_snapshot, design_schema_version)
            VALUES ($1, $2, $3::jsonb, 'ethicapp-design/v2')
        `, [design.id, sessionId, JSON.stringify(designDocument("The bridge case"))]);
        // The teacher edits the design after the launch (epic decision D).
        await query("UPDATE designs SET design = $2::jsonb WHERE id = $1",
            [design.id, JSON.stringify(designDocument(LIVE_TITLE))]);
        for (const user of [student, classmate]) {
            await query("INSERT INTO sesusers (sesid, uid, device) VALUES ($1, $2, 'it-device')",
                [sessionId, user.id]);
        }
        await query(`
            INSERT INTO activity_participant_pseudonyms (session_id, user_id, number)
            VALUES ($1, $2, 1), ($1, $3, 2)
        `, [sessionId, student.id, classmate.id]);

        const phase1 = await createPhase(sessionId, 1, "individual");
        const phase2 = await createPhase(sessionId, 2, "team");
        const group = await one(
            "INSERT INTO teams (sesid, leader, stageid) VALUES ($1, $2, $3) RETURNING id",
            [sessionId, student.id, phase2]
        );
        await query(`
            INSERT INTO teamusers (tmid, uid, anon_mask) VALUES ($1, $2, 'A'), ($1, $3, 'B')
        `, [group.id, student.id, classmate.id]);

        const item1 = await createInstance(sessionId, phase1, KEYS.item1, 0, "Should she report it?");
        const item2 = await createInstance(sessionId, phase1, KEYS.item2, 1, "How serious?");
        // The team phase was restarted: its first instance and room were
        // replaced (roadmap #1294 decision 2).
        const supersededItem = await createInstance(sessionId, phase2, KEYS.item3, 0,
            "Who is responsible?", { supersededAt: new Date() });
        const item3 = await createInstance(sessionId, phase2, KEYS.item3, 0,
            "Who is responsible, corrected?", { revision: 2 });
        const closedRoom = await one(`
            INSERT INTO chat_rooms (session_id, phase_id, group_id, closed_at)
            VALUES ($1, $2, $3, now())
            RETURNING id
        `, [sessionId, phase2, group.id]);
        const room = await one(`
            INSERT INTO chat_rooms (session_id, phase_id, group_id) VALUES ($1, $2, $3) RETURNING id
        `, [sessionId, phase2, group.id]);

        const firstAnswer = await respond(item1, student.id, 1, { value: 2, justification: "Safety." });
        const secondAnswer = await respond(item1, student.id, 2,
            { value: 1, justification: "Safety first." });
        await respond(item1, student.id, 3, { value: 1, justification: "Safety, always." });
        await respond(item2, classmate.id, 1, { value: 4 });
        await respond(supersededItem, classmate.id, 1, { value: 6 }, { groupId: group.id });
        await respond(item3, student.id, 1, { value: 3 }, { groupId: group.id, revision: 2 });

        const serviceId = `polyadic-it-1379-${randomUUID()}`;
        const agent = await one(`
            INSERT INTO external_service_agents (service_id, display_name)
            VALUES ($1, 'ConversationGuide')
            RETURNING id
        `, [serviceId]);
        const roomJob = await one(`
            INSERT INTO external_service_jobs (service_id, hook_name, status, kind, session_id,
                                               phase_id, group_id, chat_room_id)
            VALUES ($1, 'phase-started', 'open', 'room', $2, $3, $4, $5)
            RETURNING id::text AS id
        `, [serviceId, sessionId, phase2, group.id, room.id]);

        const early = await say(closedRoom.id, {
            userId: classmate.id, itemInstanceId: supersededItem, content: "Shall we start?",
        });
        const opening = await say(room.id, {
            userId: student.id, itemInstanceId: item3, content: "The company knew.",
        });
        const reply = await say(room.id, {
            userId: latecomer.id, parentId: opening, content: "Did it?",
        });
        const roomResult = await one(`
            INSERT INTO external_service_results (job_id, service_id, status, session_id, phase_id,
                                                  group_id, chat_room_id, raw_payload,
                                                  adapter_result, processed_at)
            VALUES ($1, $2, 'completed', $3, $4, $5, $6, $7::jsonb, $8::jsonb, now())
            RETURNING id::text AS id
        `, [roomJob.id, serviceId, sessionId, phase2, group.id, room.id,
            JSON.stringify({ text: RAW_TEXT }),
            JSON.stringify({ payload: { publishedMessages: [] } })]);
        const agentMessage = await say(room.id, {
            agentId:     agent.id, resultId:    roomResult.id, contentType: "text/markdown",
            content:     "What does the **report** say?",
        });
        await query(`
            UPDATE external_service_results
            SET adapter_result = $2::jsonb
            WHERE id = $1
        `, [roomResult.id, JSON.stringify({ payload: { publishedMessages: [
            { messageId: String(agentMessage), displayName: "agente" },
        ] } })]);
        const teacherMessage = await say(room.id, {
            userId: teacher.id, content: "Remember to justify.",
        });

        const responseJob = await one(`
            INSERT INTO external_service_jobs (service_id, hook_name, status, session_id, phase_id,
                                               user_id, item_instance_id, response_id)
            VALUES ($1, 'student-response-submitted', 'completed', $2, $3, $4, $5, $6)
            RETURNING id::text AS id
        `, [serviceId, sessionId, phase1, tutored.id, item1, secondAnswer]);
        const responseResult = await one(`
            INSERT INTO external_service_results (job_id, service_id, status, session_id, phase_id,
                                                  user_id, item_instance_id, response_id,
                                                  raw_payload, processed_at)
            VALUES ($1, $2, 'failed', $3, $4, $5, $6, $7, $8::jsonb, now())
            RETURNING id::text AS id
        `, [responseJob.id, serviceId, sessionId, phase1, tutored.id, item1, secondAnswer,
            JSON.stringify({ text: RAW_TEXT })]);
        // A pending result, which no handler consumed: left out.
        await query(`
            INSERT INTO external_service_results (service_id, status, session_id, raw_payload)
            VALUES ($1, 'pending', $2, $3::jsonb)
        `, [serviceId, sessionId, JSON.stringify({ text: RAW_TEXT })]);

        // Stored as the decisions service stores it: the record and the
        // message links (decision C).
        const decisionId = randomUUID();
        const decision = await one(`
            INSERT INTO external_service_mediation_decisions
                (service_id, decision_id, session_id, phase_id, group_id, chat_room_id, job_id,
                 result_id, decided_at, record)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, now(), $9::jsonb)
            RETURNING id
        `, [serviceId, decisionId, sessionId, phase2, group.id, room.id, roomJob.id, roomResult.id,
            JSON.stringify({
                schemaVersion: "mediation-decision/v1",
                decisionId,
                agent:         "Validator",
                pipelineType:  "contentCoverage",
                decidedAt:     new Date().toISOString(),
                trigger:       { kind: "adaptive_window", reason: "quiet_timeout" },
                window:        { messages: [
                    { messageId: 1, correlationId: randomUUID() },
                    { messageId: 2, correlationId: randomUUID() },
                ] },
                decision:     "intervene",
                category:     "CONSTRUCTIVE",
                topic:        { id: "T2", name: "The supervisor's report" },
                reason:       "The group has not weighed the report.",
                intervention: { status:       "intervened", agent:        "ConversationGuide", messageId:    3,
                    suppressedBy: null },
                topicCoverage: { status:          "updated", updatedTopicIds: ["T1"], topics:          [
                    { id: "T1", status: "partial", evidence: [{ messageId: 1, correlationId: null }] },
                    { id: "T2", status: "pending", evidence: [] },
                ] },
            })]);
        await query(`
            INSERT INTO external_service_mediation_decision_messages
                (decision_id, chat_message_id, role, topic_id)
            VALUES ($1, $2, 'window', NULL), ($1, $3, 'window', NULL),
                   ($1, $4, 'intervention', NULL), ($1, $2, 'evidence', 'T1')
        `, [decision.id, opening, reply, agentMessage]);

        // ── The package ───────────────────────────────────────────────────
        const outputPath = path.join(root, "package.zip");
        const buildPackage = createTakeoutPackageBuilder({
            baseUrl: BASE_URL, dbQuery: query, uploadsPath: root, logger: silentLogger,
        });
        await buildPackage({ request: { id: randomUUID(), userId: teacher.id }, outputPath });
        built = readTakeoutPackage(fs.readFileSync(outputPath));

        fixture = {
            teacher, student, classmate, latecomer, tutored, design, sessionId, notStartedSession,
            phase1, phase2, group, item1, item2, supersededItem, item3, closedRoom, room,
            firstAnswer, secondAnswer, early, opening, reply, agentMessage, teacherMessage,
            roomResult, responseResult, decisionId, serviceId,
            otherTeacher, otherStudent, otherDesign, otherSessionId, otherItem, otherRoom,
            otherRows,
        };
    });

    after(async () => {
        if (root) {
            fs.rmSync(root, { recursive: true, force: true });
        }
        await pool?.end();
    });

    const activityDocuments = () => built.manifest.entries
        .filter(entry => entry.kind === "activity_document")
        .map(entry => ({ path: entry.path, document: built.json(entry.path) }));
    const genericDocument = () => activityDocuments()
        .find(({ document }) => document.session.id === fixture.sessionId).document;

    it("writes every activity as v2, in session order, every entry valid", () => {
        // readTakeoutPackage validated every JSON entry against its schema.
        assert.equal(built.manifest.activityFormat, "ethicapp-activity-export/v2");
        assert.deepEqual(activityDocuments().map(({ path: entryPath, document }) =>
            [entryPath, document.session.id, document.schemaVersion]), [
            ["activities/1/activity.json", fixture.notStartedSession, "ethicapp-activity-export/v2"],
            ["activities/2/activity.json", fixture.sessionId, "ethicapp-activity-export/v2"],
        ]);
        const notStarted = activityDocuments()[0].document;
        assert.deepEqual([notStarted.phases, notStarted.responses, notStarted.chatMessages],
            [[], [], []]);
        assert.equal(notStarted.design.title, "The bridge case", "its snapshot");
    });

    it("carries no email, device or raw payload in any entry", () => {
        const { teacher, student, classmate, latecomer, tutored } = fixture;
        for (const [name, content] of Object.entries(built.files)) {
            const text = Buffer.from(content).toString("utf8");
            for (const user of [teacher, student, classmate, latecomer, tutored]) {
                assert.equal(text.includes(user.mail), false, `${name} has no participant email`);
            }
            if (name.endsWith(".json")) {
                assert.equal(text.includes("@"), false, `${name} has no email`);
                assert.equal(text.includes(RAW_TEXT), false, `${name} has no raw payload`);
                assert.equal(text.includes("it-device"), false, `${name} has no device`);
            }
        }
    });

    it("reads the design from the activity's snapshot, not from the live design", () => {
        const { design } = genericDocument();
        assert.equal(design.designUuid, fixture.design.design_uuid);
        assert.equal(design.title, "The bridge case");
        assert.equal(design.schemaVersion, "ethicapp-design/v2");
        assert.deepEqual(design.snapshot, designDocument("The bridge case"));
        assert.equal(designValidator.validate(design.snapshot).valid, true);
        assert.equal(JSON.stringify(genericDocument()).includes(LIVE_TITLE), false);
        // The design itself, as it is now, is in the package.
        assert.equal(built.json(`designs/${fixture.design.design_uuid}/design.json`).title, LIVE_TITLE);
    });

    it("exports both phases with groups, item instances (the superseded one marked) and rooms", () => {
        const document = genericDocument();
        assert.deepEqual(document.phases.map(phase => [phase.id, phase.number, phase.designPhaseKey]),
            [[fixture.phase1, 1, KEYS.phase1], [fixture.phase2, 2, KEYS.phase2]]);
        const [individual, team] = document.phases;
        assert.deepEqual(individual.itemInstances.map(instance => [instance.id, instance.itemKey]),
            [[fixture.item1, KEYS.item1], [fixture.item2, KEYS.item2]]);
        assert.deepEqual(team.itemInstances.map(instance =>
            [instance.id, instance.revision, instance.superseded, instance.supersededAt !== null]),
        [[fixture.supersededItem, 1, true, true], [fixture.item3, 2, false, false]]);
        for (const instance of [...individual.itemInstances, ...team.itemInstances]) {
            assert.equal(definitionValidator.validate(instance.definition).valid, true);
        }
        assert.deepEqual(team.groups, [{ id:       fixture.group.id, leaderId: fixture.student.id, members:  [
            { participantId: fixture.student.id, anonymousLetter: "A" },
            { participantId: fixture.classmate.id, anonymousLetter: "B" },
        ] }]);
        assert.deepEqual(team.chatRooms.map(room => [room.id, room.groupId, room.closedAt !== null]),
            [[fixture.closedRoom.id, fixture.group.id, true], [fixture.room.id, fixture.group.id, false]]);
        assert.deepEqual(individual.chatRooms, []);
    });

    it("exports every response iteration, with its body, revision and group", () => {
        const { responses } = genericDocument();
        assert.equal(responses.length, 6);
        assert.deepEqual(responses
            .filter(response => response.itemInstanceId === fixture.item1)
            .map(response => [response.participantId, response.iteration, response.body.value]),
        [[fixture.student.id, 1, 2], [fixture.student.id, 2, 1], [fixture.student.id, 3, 1]]);
        const corrected = responses.find(response => response.itemInstanceId === fixture.item3);
        assert.deepEqual([corrected.itemRevision, corrected.groupId], [2, fixture.group.id]);
        assert.ok(responses.some(response => response.itemInstanceId === fixture.supersededItem));
        for (const response of responses) {
            assert.equal(response.responseSchema, "semantic-differential-response/v1");
            assert.equal(responseValidator.validate(response.body).valid, true);
        }
    });

    it("exports the chat in order, with authors, content types, replies and the agent's name", () => {
        const { chatMessages } = genericDocument();
        assert.deepEqual(chatMessages.map(message => message.id), [
            fixture.early, fixture.opening, fixture.reply, fixture.agentMessage, fixture.teacherMessage,
        ]);
        const byId = new Map(chatMessages.map(message => [message.id, message]));
        assert.deepEqual(byId.get(fixture.early).chatRoomId, fixture.closedRoom.id);
        assert.equal(byId.get(fixture.early).itemInstanceId, fixture.supersededItem);
        assert.equal(byId.get(fixture.reply).replyToId, fixture.opening);
        assert.deepEqual(byId.get(fixture.reply).author,
            { kind: "participant", participantId: fixture.latecomer.id });
        assert.deepEqual(byId.get(fixture.agentMessage).author,
            { kind: "external_agent", serviceId: fixture.serviceId, name: "agente" },
            "the per-room name of the callback that published it");
        assert.equal(byId.get(fixture.agentMessage).contentType, "text/markdown");
        assert.equal(byId.get(fixture.agentMessage).externalServiceResultId, fixture.roomResult.id);
        assert.deepEqual(byId.get(fixture.teacherMessage).author, { kind: "teacher", name: "Ana Rojas" });
    });

    it("refers to the rows of the generic model from AI service results and the decision", () => {
        const { aiServices } = genericDocument();
        assert.deepEqual(aiServices.results.map(result => result.id).sort(),
            [fixture.roomResult.id, fixture.responseResult.id].sort(), "the pending result is left out");
        const byId = new Map(aiServices.results.map(result => [result.id, result]));
        assert.deepEqual(
            [byId.get(fixture.roomResult.id).chatRoomId, byId.get(fixture.roomResult.id).jobHookName],
            [fixture.room.id, "phase-started"]
        );
        const responseResult = byId.get(fixture.responseResult.id);
        assert.deepEqual([responseResult.itemInstanceId, responseResult.responseId,
            responseResult.participantId, responseResult.status],
        [fixture.item1, fixture.secondAnswer, fixture.tutored.id, "failed"]);

        const [decision] = aiServices.mediationDecisions;
        assert.equal(decision.decisionId, fixture.decisionId);
        assert.deepEqual([decision.chatRoomId, decision.groupId, decision.resultId],
            [fixture.room.id, fixture.group.id, fixture.roomResult.id]);
        assert.equal(decisionValidator.validate(decision.record).valid, true);
        assert.deepEqual(decision.messages, [
            { chatMessageId: fixture.opening, role: "window", topicId: null },
            { chatMessageId: fixture.reply, role: "window", topicId: null },
            { chatMessageId: fixture.agentMessage, role: "intervention", topicId: null },
            { chatMessageId: fixture.opening, role: "evidence", topicId: "T1" },
        ]);
    });

    it("lists as participants who joined, wrote in a room, or AI service work names, never the teacher", () => {
        const { participants } = genericDocument();
        const { student, classmate, latecomer, tutored } = fixture;
        assert.deepEqual(participants.map(participant => participant.id),
            [student.id, classmate.id, latecomer.id, tutored.id].sort((a, b) => a - b));
        const byId = new Map(participants.map(participant => [participant.id, participant]));
        assert.deepEqual(byId.get(student.id),
            { id: student.id, name: "Camila Fuentes", gender: "F", pseudonymNumber: 1, anonymized: false });
        assert.equal(byId.get(latecomer.id).pseudonymNumber, null);
    });

    it("leaves out another teacher's activity, its rows and its participants", () => {
        const { otherTeacher, otherStudent, otherDesign, otherSessionId, otherItem, otherRoom,
            otherRows } = fixture;
        const documents = activityDocuments().map(({ document }) => document);
        assert.ok(documents.every(document => document.session.id !== otherSessionId));
        assert.equal(Object.keys(built.files)
            .some(name => name.includes(otherDesign.design_uuid)), false, "nor its design");
        for (const [name, content] of Object.entries(built.files)) {
            const text = Buffer.from(content).toString("utf8");
            assert.equal(text.includes(OTHER_TITLE), false, `${name} has no text of it`);
            assert.equal(text.includes("Other Teacher"), false, `${name} has no other teacher`);
            assert.equal(text.includes("Other Student"), false, `${name} has no other participant`);
        }
        for (const document of documents) {
            const ids = list => new Set(list.map(entry => entry.id));
            assert.equal(document.participants.some(participant =>
                [otherTeacher.id, otherStudent.id].includes(participant.id)), false);
            const responseIds = ids(document.responses);
            assert.ok(otherRows.responses.every(id => !responseIds.has(id)), "no response of it");
            const messageIds = ids(document.chatMessages);
            assert.ok(otherRows.messages.every(id => !messageIds.has(id)), "no message of it");
            const phases = document.phases;
            assert.ok(phases.every(phase =>
                phase.itemInstances.every(instance => instance.id !== otherItem)
                && phase.chatRooms.every(chatRoom => chatRoom.id !== otherRoom.id)));
        }
    });
});
