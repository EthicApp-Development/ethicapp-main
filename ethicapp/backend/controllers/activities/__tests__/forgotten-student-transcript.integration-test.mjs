// Integration test of the chat transcript of a forgotten student's chat
// (#1230), against a real PostgreSQL database with migrations V1 to V61
// applied: the Polyadic guide's reply to a student's message keeps its
// `polyadic_*` values once the student is forgotten, and so does the
// evaluation the bridge did not publish.
//
// A Polyadic reactive callback answers the job of the student's message, so
// its result takes the student's user_id (createResult() copies it from the
// job). Forgetting the student replaces the strings of that result's
// payloads (V31): before V61 also `adapter_result.hook` and `status` and
// each evaluation's `trigger.kind`, which the bridge's export reads, so the
// reply lost its values and the unpublished evaluation its row.
//
// The forgetting is simulated by its database side: the account is marked
// anonymized, and the result's payloads are written again, which the V31
// update trigger redacts with redact_jsonb_strings(). The management
// console's per-account step applies the same rule in JavaScript; its
// integration suite pins both lists of kept keys
// (management-console/backend/helpers/__tests__/redact-json-strings.integration-test.mjs).
//
// Run with `npm run test:integration`, setting ETHICAPP_INTEGRATION_DATABASE_URL
// to a disposable database. The test inserts users, a session, a phase, a
// group, a chat room, messages, an agent row, a job, a result and audit rows,
// and does not remove them.

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import express from "express";
import pg from "pg";

import { createFixtures } from "./item-response-fixtures.mjs";

const DATABASE_URL = process.env.ETHICAPP_INTEGRATION_DATABASE_URL;
const SKIP_REASON = DATABASE_URL
    ? false
    : "ETHICAPP_INTEGRATION_DATABASE_URL is not set; integration tests skipped.";

if (SKIP_REASON) {
    console.warn(SKIP_REASON);
}

const SERVICE_ID = `it1230-polyadic-${randomUUID()}`;
// The default placeholder of student_anonymization_runs (V12), which V31
// uses for an account anonymized without a run.
const PLACEHOLDER = "******";
const BOM = "﻿";

let pool = null;
let app = null;
const query = async (sql, params = []) => (await pool.query(sql, params)).rows;

async function loadApplication() {
    // The application's database settings are read when its modules are
    // imported, so DATABASE_URL must be set first.
    process.env.DATABASE_URL = DATABASE_URL;
    pool = new pg.Pool({ connectionString: DATABASE_URL, max: 4 });

    const [
        { createActivityReportsRouter },
        { ExternalServicesRegistry },
        { ExternalServiceJobsService },
        { ExternalServiceReportResultsService },
        { REPORT_BUILDING_HOOK },
        { contributeToReport },
        config,
        rpg2,
    ] = await Promise.all([
        import("../reports.js"),
        import("../../../services/external-services.service.js"),
        import("../../../services/external-service-jobs.service.js"),
        import("../../../services/external-service-report-results.service.js"),
        import("../../../external-services/catalog.js"),
        import("../../../external-services/adapters/polyadic-bridge.adapter.js"),
        import("../../../config/database.config.js"),
        import("../../../db/rest-pg-2.js"),
    ]);

    const registry = new ExternalServicesRegistry({
        jobsService: new Proxy({}, {
            get: (target, name) => async () => assert.fail(`no job is written (${String(name)})`),
        }),
        reportResultsStore:      new ExternalServiceReportResultsService({ dbQuery: query }),
        aiServicePolicy:         {},
        isAiAdditionsConfigured: async () => assert.fail("the connection is not read"),
        developmentAdapters:     false,
    });
    registry.initialized = true;
    // The Polyadic bridge as the manifest declares it for reports, with the
    // bridge's real report-building handler.
    registry.services.set(SERVICE_ID, {
        id:                 SERVICE_ID,
        development:        false,
        requires:           [],
        hooks:              [REPORT_BUILDING_HOOK],
        globalHooks:        [],
        scopes:             ["response"],
        report:             { columnPrefix: "polyadic_" },
        supportedItemTypes: [],
    });
    registry.subscribe(SERVICE_ID, REPORT_BUILDING_HOOK, (context, tools) => contributeToReport(context, tools));

    return {
        router: createActivityReportsRouter({ registry }),
        jobs:   new ExternalServiceJobsService({ dbQuery: query }),
        async close() {
            await (await rpg2.getDBInstance(config.dbconnString)).end();
            await pool.end();
        },
    };
}

async function request(path, session) {
    const server = express()
        .use((req, res, next) => {
            req.session = session;
            next();
        })
        .use(app.router)
        .listen(0, "127.0.0.1");
    await new Promise(resolve => server.once("listening", resolve));
    try {
        const response = await fetch(`http://127.0.0.1:${server.address().port}${path}`);
        const bytes = await response.arrayBuffer();
        return {
            status: response.status,
            text:   new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes),
        };
    } finally {
        await new Promise(resolve => server.close(resolve));
    }
}

// A CSV's records as objects by column. No field holds a newline here.
function records(csv) {
    assert.ok(csv.startsWith(BOM));
    const lines = csv.slice(BOM.length).trimEnd().split("\n");
    const parse = line => [...line.matchAll(/"((?:[^"]|"")*)"/gu)].map(match => match[1].replaceAll("\"\"", "\""));
    const header = parse(lines[0]);
    return lines.slice(1).map(line => Object.fromEntries(parse(line).map((value, index) => [header[index], value])));
}

const polyadicValues = row => ({
    name:      row.polyadic_agent_name,
    trigger:   row.polyadic_agent_trigger,
    inReplyTo: row.polyadic_agent_in_reply_to,
    visible:   row.polyadic_agent_visible_to_students,
});

describe("the chat transcript of a forgotten student's chat (#1230)", { skip: SKIP_REASON }, () => {
    let fixture = null;

    before(async () => {
        app = await loadApplication();
        const fixtures = createFixtures(query);

        const teacher = await fixtures.createUser("P");
        const ana = await fixtures.createUser("A");
        const beto = await fixtures.createUser("A");
        const activity = await fixtures.createActivity(teacher, [ana, beto], [{ mode: "team" }]);
        const phase = await fixtures.startPhase(activity, "teacher", { groupMembers: [ana, beto] });
        const [room] = await query(`
            INSERT INTO chat_rooms (session_id, phase_id, group_id)
            VALUES ($1, $2, $3)
            RETURNING id;
        `, [activity.sessionId, phase.id, phase.groupId]);
        const [agent] = await query(`
            INSERT INTO external_service_agents (service_id, display_name)
            VALUES ($1, 'ConversationGuide')
            RETURNING id;
        `, [SERVICE_ID]);

        const t = second => new Date(Date.UTC(2026, 11, 24, 10, 0, second)).toISOString();
        const [anaMessage] = await query(`
            INSERT INTO chat_messages (chat_room_id, user_id, content, created_at)
            VALUES ($1, $2, 'Ana thinks the price is unfair', $3)
            RETURNING id;
        `, [room.id, ana.uid, t(1)]);

        // The bridge's chat-message-received job for Ana's message, and the
        // reactive callback that answers it: the result takes Ana's user_id
        // from the job.
        const [job] = await query(`
            INSERT INTO external_service_jobs (service_id, hook_name, status, session_id, phase_id,
                                               group_id, user_id, chat_message_id, chat_room_id)
            VALUES ($1, 'chat-message-received', 'dispatched', $2, $3, $4, $5, $6, $7)
            RETURNING id;
        `, [SERVICE_ID, activity.sessionId, phase.id, phase.groupId, ana.uid, anaMessage.id, room.id]);
        const roomName = `ethicapp-r${room.id}`;
        const result = await app.jobs.createResult({
            correlationId: String(job.id),
            serviceId:     SERVICE_ID,
            rawPayload:    {
                room:        roomName,
                evaluations: [
                    {
                        agente:             "ConversationGuide",
                        respuesta:          "Ana, why do you think the price is unfair?",
                        display_name:       "Profe Carla",
                        mensajes_evaluados: [{ usuario: "Ana", mensaje: "Ana thinks the price is unfair" }],
                        trigger:            { kind: "message" },
                        message_id:         71,
                    },
                    {
                        agente:             "Validator",
                        respuesta:          "NO_INTERVENIR: Ana is answering",
                        display_name:       "Validator",
                        mensajes_evaluados: [{ usuario: "Ana", mensaje: "Ana thinks the price is unfair" }],
                        trigger:            { kind: "message" },
                        message_id:         null,
                    },
                ],
            },
        });
        const [{ user_id: resultUserId }] = await query(
            "SELECT user_id FROM external_service_results WHERE id = $1;",
            [result.id]
        );
        assert.equal(Number(resultUserId), ana.uid, "the reactive result takes the student's user_id");

        // What the callback-received handler does: it publishes the guide's
        // reply, linked to the result, and records what it published.
        const [reply] = await query(`
            INSERT INTO chat_messages (chat_room_id, external_agent_id, parent_id, content, created_at,
                                       external_service_result_id)
            VALUES ($1, $2, $3, 'Ana, why do you think the price is unfair?', $4, $5)
            RETURNING id;
        `, [room.id, agent.id, anaMessage.id, t(2), result.id]);
        await app.jobs.updateResult(result.id, {
            status:        "completed",
            adapterResult: {
                serviceId: SERVICE_ID,
                hook:      "callback-received",
                status:    "completed",
                payload:   {
                    room:                roomName,
                    evaluationsReceived: 2,
                    messagesPublished:   1,
                    publishedMessages:   [{
                        messageId:       Number(reply.id),
                        agentName:       "ConversationGuide",
                        displayName:     "Profe Carla",
                        evaluationIndex: 0,
                    }],
                },
            },
        });
        await query("UPDATE external_service_jobs SET status = 'completed' WHERE id = $1;", [job.id]);

        // Ana is forgotten: her account is anonymized and the strings of her
        // payloads and messages are replaced.
        await query("UPDATE users SET anonymized_at = now() WHERE id = $1;", [ana.uid]);
        await query(`
            UPDATE external_service_results
            SET raw_payload = raw_payload,
                sanitized_payload = sanitized_payload,
                adapter_result = adapter_result
            WHERE user_id = $1;
        `, [ana.uid]);
        await query("UPDATE chat_messages SET content = $2 WHERE user_id = $1;", [ana.uid, PLACEHOLDER]);

        fixture = {
            teacher:      { uid: teacher.uid, role: "P" },
            sessionId:    activity.sessionId,
            resultId:     result.id,
            anaMessageId: Number(anaMessage.id),
            replyId:      Number(reply.id),
        };
    });

    after(async () => {
        await app?.close();
    });

    it("keeps the structural keys and agent names of the result and replaces every text", async () => {
        const [stored] = await query(
            "SELECT raw_payload, adapter_result FROM external_service_results WHERE id = $1;",
            [fixture.resultId]
        );
        const redactedEvaluation = agente => ({
            agente,
            respuesta:          PLACEHOLDER,
            display_name:       PLACEHOLDER,
            mensajes_evaluados: [{ usuario: PLACEHOLDER, mensaje: PLACEHOLDER }],
            trigger:            { kind: "message" },
        });
        assert.deepEqual(stored.raw_payload, {
            room:        PLACEHOLDER,
            evaluations: [
                { ...redactedEvaluation("ConversationGuide"), message_id: 71 },
                { ...redactedEvaluation("Validator"), message_id: null },
            ],
        });
        assert.deepEqual(stored.adapter_result, {
            serviceId: PLACEHOLDER,
            hook:      "callback-received",
            status:    "completed",
            payload:   {
                room:                PLACEHOLDER,
                evaluationsReceived: 2,
                messagesPublished:   1,
                publishedMessages:   [{
                    messageId:       fixture.replyId,
                    agentName:       "ConversationGuide",
                    displayName:     PLACEHOLDER,
                    evaluationIndex: 0,
                }],
            },
        });
    });

    it("exports the guide's reply and the unpublished evaluation with their polyadic values", async () => {
        const response = await request(`/activity/${fixture.sessionId}/chat_transcript`, fixture.teacher);

        assert.equal(response.status, 200);
        const rows = records(response.text);
        const reply = rows.find(row => row.id === String(fixture.replyId));
        assert.ok(reply, "the guide's reply is in the transcript");
        assert.deepEqual(polyadicValues(reply), {
            name:      "ConversationGuide",
            trigger:   "message",
            inReplyTo: String(fixture.anaMessageId),
            visible:   "true",
        });

        // The Validator's evaluation, which the bridge did not publish, is a
        // row of its own, with its text replaced.
        const unpublished = rows.filter(row => row.id === "");
        assert.equal(unpublished.length, 1);
        assert.equal(unpublished[0].message, PLACEHOLDER);
        assert.deepEqual(polyadicValues(unpublished[0]), {
            name:      "Validator",
            trigger:   "message",
            inReplyTo: String(fixture.anaMessageId),
            visible:   "false",
        });
    });
});
