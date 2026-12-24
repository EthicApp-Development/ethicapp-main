// Integration tests for the activity reports of the generic model (#1375,
// epic #1364), against a real PostgreSQL database with migrations V1 to V56
// applied: the responses report of one item type and the chat transcript by
// room, through their routes, with their real SQL, the item type registry,
// the audit rows and the report-building collector over the stored results.
//
// The activity has a phase with two item instances answered over several
// iterations and a superseded instance, and a team phase whose group has an
// open room, with a participant's message about an item and an external
// agent's reply, and a closed room, which the transcript lists only on
// request (#1421). Two test services contribute: one that
// declares `semantic-differential` attaches a value to each response it has a
// result for, read from the V56 foreign keys of the result's job; a room
// service attaches a value to each message it has a result for, read from the
// result's own foreign key, and adds a row of its own.
//
// Run with `npm run test:integration`, setting ETHICAPP_INTEGRATION_DATABASE_URL
// to a disposable database. The test inserts users, a design, a session,
// phases, item instances, responses, groups, rooms, messages, an agent row,
// jobs, results and audit rows, and does not remove them.

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import express from "express";
import pg from "pg";

const DATABASE_URL = process.env.ETHICAPP_INTEGRATION_DATABASE_URL;
const SKIP_REASON = DATABASE_URL
    ? false
    : "ETHICAPP_INTEGRATION_DATABASE_URL is not set; integration tests skipped.";

if (SKIP_REASON) {
    console.warn(SKIP_REASON);
}

const ITEM_TYPE = "semantic-differential";
const REVIEW_SERVICE = `it1375-review-${randomUUID()}`;
const ROOM_SERVICE = `it1375-room-${randomUUID()}`;
const BOM = "﻿";

let pool = null;
let app = null;
const query = async (sql, params = []) => (await pool.query(sql, params)).rows;

function definition(qText, contentType = "text/plain") {
    return {
        q_text:                                qText,
        q_text_content_type:                   contentType,
        l_pole:                                "Left",
        r_pole:                                "Right",
        points:                                5,
        just_required:                         false,
        justification_minimum_length_required: false,
        min_just_length:                       0,
    };
}

async function loadApplication() {
    // The application's database settings are read when its modules are
    // imported, so DATABASE_URL must be set first.
    process.env.DATABASE_URL = DATABASE_URL;
    pool = new pg.Pool({ connectionString: DATABASE_URL, max: 4 });

    const [
        { createActivityReportsRouter },
        { ExternalServicesRegistry },
        { ExternalServiceReportResultsService },
        { REPORT_BUILDING_HOOK },
        config,
        rpg2,
    ] = await Promise.all([
        import("../reports.js"),
        import("../../../services/external-services.service.js"),
        import("../../../services/external-service-report-results.service.js"),
        import("../../../external-services/catalog.js"),
        import("../../../config/database.config.js"),
        import("../../../db/rest-pg-2.js"),
    ]);

    const asked = [];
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
    for (const [id, prefix, supportedItemTypes] of [
        [REVIEW_SERVICE, "itreview_", [ITEM_TYPE]],
        [ROOM_SERVICE, "itroom_", []],
    ]) {
        registry.services.set(id, {
            id,
            development:        false,
            requires:           [],
            hooks:              [REPORT_BUILDING_HOOK],
            globalHooks:        [],
            scopes:             ["response"],
            report:             { columnPrefix: prefix },
            supportedItemTypes,
        });
    }

    // One value per row a stored result names, by its V56 source.
    registry.subscribe(REVIEW_SERVICE, REPORT_BUILDING_HOOK, async (context, { results }) => {
        asked.push({ serviceId: REVIEW_SERVICE, reportType: context.reportType, itemType: context.itemType });
        if (context.reportType !== "responses") {
            return null;
        }
        const reviewed = new Map((await results.list())
            .filter(result => result.source?.kind === "response")
            .map(result => [result.source.id, result.rawPayload.note]));
        return {
            columns: [{ id: "itreview_note" }],
            values:  context.rows.filter(row => reviewed.has(row.responseId))
                .map(row => ({ rowKey: row.responseId, values: { itreview_note: reviewed.get(row.responseId) } })),
        };
    });
    registry.subscribe(ROOM_SERVICE, REPORT_BUILDING_HOOK, async (context, { results }) => {
        asked.push({ serviceId: ROOM_SERVICE, reportType: context.reportType, itemType: context.itemType });
        const stored = await results.list();
        const seen = new Map(stored.filter(result => result.source?.kind === "chat_message")
            .map(result => [result.source.id, result.rawPayload.note]));
        const own = context.rows.find(row => seen.has(row.messageId));
        return {
            columns: [{ id: "itroom_note" }],
            values:  context.rows.filter(row => seen.has(row.messageId))
                .map(row => ({ rowKey: row.messageId, values: { itroom_note: seen.get(row.messageId) } })),
            rows:    own
                ? [{
                    phaseId:        own.phaseId,
                    groupId:        own.groupId,
                    itemInstanceId: context.rows.find(row => row.itemInstanceId)?.itemInstanceId ?? null,
                    time:           "2099-01-01T00:00:00.000Z",
                    message:        "Unpublished evaluation",
                    authorName:     "Validator",
                    values:         { itroom_note: "own row" },
                }]
                : [],
        };
    });

    return {
        router: createActivityReportsRouter({ registry }),
        asked,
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
        const text = new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes);
        return {
            status:   response.status,
            text,
            exportId: Number(response.headers.get("x-activity-report-export-id")),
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
    return {
        header,
        rows: lines.slice(1).map(line => Object.fromEntries(parse(line).map((value, index) => [header[index], value]))),
    };
}

async function createUser(role, name) {
    const [user] = await query(`
        INSERT INTO users (name, mail, role, sex)
        VALUES ($1, $2, $3, 'F')
        RETURNING id;
    `, [name, `${randomUUID()}@integration.test`, role]);
    return user.id;
}

async function createPhase(sessionId, number, type) {
    const [phase] = await query(`
        INSERT INTO stages (number, type, chat, sesid)
        VALUES ($2, $3, $4, $1)
        RETURNING id;
    `, [sessionId, number, type, type === "team"]);
    return phase.id;
}

async function createItem(sessionId, phaseId, { key = randomUUID(), position, qText, superseded = false }) {
    const [instance] = await query(`
        INSERT INTO item_instances (session_id, phase_id, item_key, position, item_type,
                                    definition_schema, definition, superseded_at)
        VALUES ($1, $2, $3, $4, 'semantic-differential', 'semantic-differential/v1', $5,
                CASE WHEN $6 THEN now() ELSE NULL END)
        RETURNING id;
    `, [sessionId, phaseId, key, position, definition(qText, qText.includes("*") ? "text/markdown" : "text/plain"),
        superseded]);
    return { id: instance.id, key };
}

async function respond(item, userId, { iteration = 1, itemRevision = 1, value, justification, at }) {
    const [response] = await query(`
        INSERT INTO responses (item_instance_id, user_id, response_schema, body, item_revision, iteration,
                               submitted_at)
        VALUES ($1, $2, 'semantic-differential-response/v1', $3, $4, $5, $6)
        RETURNING id;
    `, [item.id, userId, justification ? { value, justification } : { value }, itemRevision, iteration, at]);
    return response.id;
}

async function writeMessage(chatRoomId, { userId = null, agentId = null, itemInstanceId = null, parentId = null,
    content, at }) {
    const [message] = await query(`
        INSERT INTO chat_messages (chat_room_id, user_id, external_agent_id, item_instance_id, parent_id,
                                   content, created_at)
        VALUES ($1, $2, $3, $4, $5, $6, $7)
        RETURNING id;
    `, [chatRoomId, userId, agentId, itemInstanceId, parentId, content, at]);
    return message.id;
}

// A job of `serviceId` in the session, with what it processed; and its result.
async function storeResult(serviceId, sessionId, { jobResponseId = null, resultChatMessageId = null, note }) {
    const [job] = await query(`
        INSERT INTO external_service_jobs (service_id, hook_name, status, session_id, response_id)
        VALUES ($1, 'student-response-submitted', 'completed', $2, $3)
        RETURNING id;
    `, [serviceId, sessionId, jobResponseId]);
    await query(`
        INSERT INTO external_service_results (job_id, service_id, status, session_id, chat_message_id, raw_payload)
        VALUES ($1, $2, 'completed', $3, $4, $5);
    `, [job.id, serviceId, sessionId, resultChatMessageId, { note }]);
}

describe("activity reports by item type and the chat transcript by room", { skip: SKIP_REASON }, () => {
    let fixture = null;

    before(async () => {
        app = await loadApplication();

        const teacher = await createUser("P", "Integration teacher");
        const ana = await createUser("A", "Ana");
        const beto = await createUser("A", "Beto");
        const [design] = await query(`
            INSERT INTO designs (creator, design)
            VALUES ($1, '{"schemaVersion": "ethicapp-design/v2"}'::jsonb)
            RETURNING id;
        `, [teacher]);
        const [session] = await query(`
            INSERT INTO sessions (name, descr, creator, time, status, type, ai_services_enabled)
            VALUES ('Integration reports', '', $1, now(), 2, 'T', true)
            RETURNING id;
        `, [teacher]);
        const sessionId = session.id;
        // Every activity has its design snapshot (V57, #1380).
        const [activity] = await query(`
            INSERT INTO activity (design, session, design_snapshot, design_schema_version)
            VALUES ($1, $2, '{"schemaVersion": "ethicapp-design/v2"}'::jsonb, 'ethicapp-design/v2')
            RETURNING id;
        `, [design.id, sessionId]);

        // Phase 1: two items, the first answered three times by Ana and once
        // by Beto, and a superseded instance of the first item's key.
        const individual = await createPhase(sessionId, 1, "individual");
        const first = await createItem(sessionId, individual, { position: 0, qText: "Is it **fair**?" });
        const second = await createItem(sessionId, individual, { position: 1, qText: "Second question" });
        const old = await createItem(sessionId, individual, {
            key: first.key, position: 0, qText: "Old question", superseded: true,
        });
        const t = minute => new Date(Date.UTC(2026, 11, 21, 10, minute)).toISOString();
        const responses = {
            anaFirst1: await respond(first, ana, { value: 2, at: t(1) }),
            anaFirst2: await respond(first, ana, { iteration: 2, value: 4, justification: "Changed my mind",
                at: t(2) }),
            anaFirst3: await respond(first, ana, { iteration: 3, itemRevision: 2, value: 5, at: t(3) }),
            betoFirst: await respond(first, beto, { value: 1, at: t(4) }),
            anaSecond: await respond(second, ana, { value: 3, at: t(5) }),
            anaOld:    await respond(old, ana, { value: 1, at: t(0) }),
        };

        // Phase 2: a team phase with one group, its open room and a closed one.
        const team = await createPhase(sessionId, 2, "team");
        const teamItem = await createItem(sessionId, team, { position: 0, qText: "Team question" });
        const [group] = await query(
            "INSERT INTO teams (sesid, leader, stageid) VALUES ($1, $2, $3) RETURNING id;",
            [sessionId, ana, team]
        );
        await query("INSERT INTO teamusers (tmid, uid, anon_mask) VALUES ($1, $2, 'A'), ($1, $3, 'B');",
            [group.id, ana, beto]);
        const [closedRoom] = await query(`
            INSERT INTO chat_rooms (session_id, phase_id, group_id, closed_at)
            VALUES ($1, $2, $3, now())
            RETURNING id;
        `, [sessionId, team, group.id]);
        const [openRoom] = await query(
            "INSERT INTO chat_rooms (session_id, phase_id, group_id) VALUES ($1, $2, $3) RETURNING id;",
            [sessionId, team, group.id]
        );
        const [agent] = await query(
            "INSERT INTO external_service_agents (service_id, display_name) VALUES ($1, 'Guide') RETURNING id;",
            [ROOM_SERVICE]
        );
        const messages = {};
        messages.closed = await writeMessage(closedRoom.id, { userId: beto, content: "Before the restart", at: t(10) });
        messages.ana = await writeMessage(openRoom.id, {
            userId: ana, itemInstanceId: teamItem.id, content: "About the item", at: t(11),
        });
        messages.agent = await writeMessage(openRoom.id, {
            agentId: agent.id, parentId: messages.ana, content: "Why?", at: t(12),
        });
        messages.beto = await writeMessage(openRoom.id, { userId: beto, content: "=Because", at: t(13) });

        // What the services stored, named by the V56 foreign keys (#1376
        // writes them; here the fixture does).
        await storeResult(REVIEW_SERVICE, sessionId, { jobResponseId: responses.anaFirst2, note: "reviewed 2" });
        await storeResult(REVIEW_SERVICE, sessionId, { jobResponseId: responses.anaOld, note: "reviewed old" });
        await storeResult(ROOM_SERVICE, sessionId, { resultChatMessageId: messages.agent, note: "published" });

        fixture = {
            teacher: { uid: teacher, role: "P" },
            sessionId,
            activityId: activity.id,
            first,
            second,
            teamItem,
            responses,
            messages,
            groupId:    group.id,
            openRoomId: openRoom.id,
            closedRoomId: closedRoom.id,
            agentId:    agent.id,
        };
    });

    after(async () => {
        await app?.close();
    });

    it("lists the item types of the activity", async () => {
        const response = await request(`/activity/${fixture.sessionId}/reports`, fixture.teacher);
        assert.equal(response.status, 200);
        assert.deepEqual(JSON.parse(response.text), { sessionId: fixture.sessionId, itemTypes: [ITEM_TYPE] });
    });

    it("exports every iteration of the current item instances, with contributions attached by response id", async () => {
        app.asked.length = 0;
        const response = await request(`/activity/${fixture.sessionId}/full_report?item_type=${ITEM_TYPE}`,
            fixture.teacher);

        assert.equal(response.status, 200);
        const { header, rows } = records(response.text);
        assert.deepEqual(header, [
            "id", "user_id", "team_id", "name", "gender", "phase_number", "item_key", "position", "item_text",
            "iteration", "item_revision", "time", "left_pole", "right_pole", "max_scale_range", "selected_value",
            "comment", "itreview_note",
        ]);
        const { responses, first, second } = fixture;
        assert.deepEqual(rows.map(row => [Number(row.id), row.name, row.item_key, row.position, row.item_text,
            row.iteration, row.item_revision, row.selected_value, row.comment, row.itreview_note]), [
            [responses.anaFirst1, "Ana", first.key, "1", "Is it fair?", "1", "1", "2", "", ""],
            [responses.anaFirst2, "Ana", first.key, "1", "Is it fair?", "2", "1", "4", "Changed my mind",
                "reviewed 2"],
            [responses.anaFirst3, "Ana", first.key, "1", "Is it fair?", "3", "2", "5", "", ""],
            [responses.betoFirst, "Beto", first.key, "1", "Is it fair?", "1", "1", "1", "", ""],
            [responses.anaSecond, "Ana", second.key, "2", "Second question", "1", "1", "3", "", ""],
        ]);
        assert.equal(rows[0].phase_number, "1");
        assert.equal(rows[0].team_id, "");
        assert.equal(rows[0].time, "2026-12-21T10:01:00.000Z");

        // Only the service that declares the item type was asked.
        assert.deepEqual(app.asked, [{ serviceId: REVIEW_SERVICE, reportType: "responses", itemType: ITEM_TYPE }]);

        const [audit] = await query("SELECT * FROM activity_report_exports WHERE id = $1;", [response.exportId]);
        assert.equal(audit.status, "completed");
        assert.equal(audit.report_type, "full_report");
        assert.equal(audit.activity_id, fixture.activityId);
        assert.equal(Object.hasOwn(audit, "design_type"), false, "V57 dropped the v1 design type");
        assert.equal(audit.metadata.itemType, ITEM_TYPE);
        assert.equal(audit.metadata.includeSuperseded, false);
        assert.equal(audit.row_count, 5);
        assert.deepEqual(audit.metadata.contributions,
            [{ serviceId: REVIEW_SERVICE, status: "completed", columns: 1, values: 1, rows: 0 }]);
    });

    it("includes the superseded instance's responses on request, with the superseded column", async () => {
        const response = await request(
            `/activity/${fixture.sessionId}/full_report?item_type=${ITEM_TYPE}&include_superseded=true`,
            fixture.teacher);

        assert.equal(response.status, 200);
        const { header, rows } = records(response.text);
        assert.equal(header[header.indexOf("time") + 1], "superseded");
        assert.equal(rows.length, 6);
        const old = rows.find(row => Number(row.id) === fixture.responses.anaOld);
        assert.deepEqual([old.superseded, old.item_text, old.position, old.itreview_note],
            ["true", "Old question", "1", "reviewed old"]);
        assert.ok(rows.filter(row => row !== old).every(row => row.superseded === "false"));
    });

    it("refuses an item type that is not available", async () => {
        const response = await request(`/activity/${fixture.sessionId}/full_report?item_type=rankable-list`,
            fixture.teacher);
        assert.equal(response.status, 400);
    });

    it("exports the open rooms' messages, with agent messages and contributions attached by message id", async () => {
        app.asked.length = 0;
        const response = await request(`/activity/${fixture.sessionId}/chat_transcript`, fixture.teacher);

        assert.equal(response.status, 200);
        const { header, rows } = records(response.text);
        assert.deepEqual(header, [
            "id", "chat_room_id", "phase_number", "team_id", "user_id", "external_agent_id", "author_role",
            "author_name", "gender", "external_service_id", "message", "reply_to", "item_key", "time",
            "itroom_note",
        ]);
        const { messages, openRoomId, groupId, agentId, teamItem } = fixture;
        // The closed room's message is left out (#1421).
        assert.deepEqual(rows.map(row => [row.id, Number(row.chat_room_id), row.team_id, row.author_role,
            row.author_name, row.external_agent_id, row.external_service_id, row.message, row.reply_to,
            row.item_key, row.itroom_note]), [
            [String(messages.ana), openRoomId, String(groupId), "A", "Ana", "", "", "About the item", "",
                teamItem.key, ""],
            [String(messages.agent), openRoomId, String(groupId), "external_service", "Guide", String(agentId),
                ROOM_SERVICE, "Why?", String(messages.ana), "", "published"],
            // A text that starts like a formula gets an apostrophe.
            [String(messages.beto), openRoomId, String(groupId), "A", "Beto", "", "", "'=Because", "", "",
                ""],
            // The service's own row, in the open room of its phase and group.
            ["", openRoomId, String(groupId), "external_service", "Validator", String(agentId), ROOM_SERVICE,
                "Unpublished evaluation", "", teamItem.key, "own row"],
        ]);
        assert.ok(rows.every(row => row.phase_number === "2"));

        // The chat transcript asks every service that worked in the session.
        assert.deepEqual(app.asked.map(({ serviceId, itemType }) => [serviceId, itemType]).sort(),
            [[REVIEW_SERVICE, null], [ROOM_SERVICE, null]].sort());

        const [audit] = await query("SELECT * FROM activity_report_exports WHERE id = $1;", [response.exportId]);
        assert.equal(audit.status, "completed");
        assert.equal(audit.report_type, "chat_transcript");
        assert.equal(Object.hasOwn(audit, "design_type"), false, "V57 dropped the v1 design type");
        assert.equal(Object.hasOwn(audit.metadata, "itemType"), false);
        assert.equal(audit.metadata.includeSuperseded, false);
        assert.equal(audit.row_count, 4);
    });

    it("includes the closed room's messages on request, with room_closed_at (#1421)", async () => {
        const response = await request(`/activity/${fixture.sessionId}/chat_transcript?include_superseded=true`,
            fixture.teacher);

        assert.equal(response.status, 200);
        const { header, rows } = records(response.text);
        assert.equal(header[header.indexOf("time") + 1], "room_closed_at");
        const [{ closed_at: closedAt }] = await query("SELECT closed_at FROM chat_rooms WHERE id = $1;",
            [fixture.closedRoomId]);
        const { messages, closedRoomId, openRoomId } = fixture;
        assert.deepEqual(rows.map(row => [row.id, Number(row.chat_room_id), row.room_closed_at]), [
            [String(messages.closed), closedRoomId, closedAt.toISOString()],
            [String(messages.ana), openRoomId, ""],
            [String(messages.agent), openRoomId, ""],
            [String(messages.beto), openRoomId, ""],
            ["", openRoomId, ""],
        ]);
        const [audit] = await query("SELECT * FROM activity_report_exports WHERE id = $1;", [response.exportId]);
        assert.equal(audit.metadata.includeSuperseded, true);
        assert.equal(audit.row_count, 5);
    });
});
