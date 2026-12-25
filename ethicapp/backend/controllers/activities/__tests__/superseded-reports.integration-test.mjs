// Integration tests for what the reports and the takeout show after the
// corrections of a running activity (#1421, epic #1414), against a real
// PostgreSQL database with migrations V1 to V59 applied.
//
// The fixture is a team phase in progress, built with the response fixtures:
// a participant answers its item, the teacher corrects the item's text with
// the real corrector (helpers/activity-corrections-helper.js, which stores
// revisions 1 and 2), a second participant answers revision 2, both write in
// the group's room, and a pending hook job waits on the item. The teacher then
// restarts the phase with the real restartPhaseInTransaction()
// (helpers/phase-restart-helper.js), which supersedes the instance, closes the
// room, opens a new one, cancels the job and logs the restart; a participant
// answers the new instance and writes in the new room.
//
// Covered:
// - the responses CSV without the superseded instance by default, and with it
//   and its `superseded` column on request, each row's item text the one of the
//   revision it answered (an earlier revision's text from
//   `item_instance_revisions`, a never corrected instance's from its own
//   definition);
// - the chat transcript without the closed room by default, and with it and
//   its `room_closed_at` column on request;
// - the dashboard's message counts (GET /phases/:id/message_count's helper)
//   equal to the open room's, the room the teacher's APIs list;
// - the takeout's activity document, valid against
//   ethicapp-activity-export/v2, with the instances' revisions and the restart
//   matched to what it superseded and closed, and no one named as their
//   author.
//
// Run with `npm run test:integration`, setting ETHICAPP_INTEGRATION_DATABASE_URL
// to a disposable database. The tests insert users, designs, sessions,
// phases, groups, items, responses, rooms, messages, a job, a restart and
// audit rows, and do not remove them.

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import express from "express";
import pg from "pg";

import { createFixtures, SD_DEFINITION } from "./item-response-fixtures.mjs";

const DATABASE_URL = process.env.ETHICAPP_INTEGRATION_DATABASE_URL;
const SKIP_REASON = DATABASE_URL
    ? false
    : "ETHICAPP_INTEGRATION_DATABASE_URL is not set; integration tests skipped.";

if (SKIP_REASON) {
    console.warn(SKIP_REASON);
}

const ITEM_TYPE = "semantic-differential";
const BOM = "﻿";
const FIRST_TEXT = SD_DEFINITION.q_text;
const CORRECTED_TEXT = "Is it fair to report the failure?";
const CORRECTION_REASON = "Name what is reported";
const RESTART_REASON = "The groups started before reading the case";

let pool = null;
let app = null;
const query = async (sql, params = []) => (await pool.query(sql, params)).rows;
const fixtures = createFixtures(query);

async function loadApplication() {
    // The application's database settings are read when its modules are
    // imported, so DATABASE_URL must be set first.
    process.env.DATABASE_URL = DATABASE_URL;
    pool = new pg.Pool({ connectionString: DATABASE_URL, max: 4 });

    const [
        { createActivityReportsRouter },
        { createActivityCorrector },
        { restartPhaseInTransaction },
        { countPhaseMessages },
        { SESSION_CHAT_ROOMS_SQL },
        { buildGenericActivityEntries },
        { validateEntryDocument },
        { default: redisClient },
        config,
        rpg2,
    ] = await Promise.all([
        import("../reports.js"),
        import("../../../helpers/activity-corrections-helper.js"),
        import("../../../helpers/phase-restart-helper.js"),
        import("../../../helpers/chat-helper.js"),
        import("../../../helpers/teacher-activity-items.js"),
        import("../../../services/takeout/generic-activity-entries.js"),
        import("../../../services/takeout/takeout-schemas.js"),
        import("../../../db/redis.js"),
        import("../../../config/database.config.js"),
        import("../../../db/rest-pg-2.js"),
    ]);
    // Nothing here reads Redis: the corrector's cache invalidation and
    // notification are replaced, and the restart is not announced.
    redisClient.disconnect();

    const corrector = createActivityCorrector({
        connect:                       () => pool.connect(),
        invalidateStudentPhaseContent: async () => {},
        notifyItemsCorrected:          () => {},
        logger:                        { error() {} },
    });

    async function restartPhase({ sessionId, phaseId, userId, reason }) {
        const client = await pool.connect();
        try {
            await client.query("BEGIN");
            const outcome = await restartPhaseInTransaction(client, { sessionId, phaseId, userId, reason });
            await client.query(outcome.status === "restarted" ? "COMMIT" : "ROLLBACK");
            return outcome;
        } catch (error) {
            await client.query("ROLLBACK");
            throw error;
        } finally {
            client.release();
        }
    }

    return {
        // No external service contributes: the registry returns no outcome.
        router: createActivityReportsRouter({
            registry: { collectReportContributions: async () => [] },
        }),
        corrector,
        restartPhase,
        countPhaseMessages,
        SESSION_CHAT_ROOMS_SQL,
        buildGenericActivityEntries,
        validateEntryDocument,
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
        const text = new TextDecoder("utf-8", { ignoreBOM: true }).decode(await response.arrayBuffer());
        return { status: response.status, text, exportId: Number(response.headers.get("x-activity-report-export-id")) };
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

async function respond(itemInstanceId, student, groupId, { itemRevision, value }) {
    const [row] = await query(`
        INSERT INTO responses (item_instance_id, user_id, group_id, response_schema, body, item_revision,
                               iteration)
        VALUES ($1, $2, $3, 'semantic-differential-response/v1', $4, $5, 1)
        RETURNING id;
    `, [itemInstanceId, student.uid, groupId, { value }, itemRevision]);
    return Number(row.id);
}

async function writeMessage(chatRoomId, student, content) {
    const [row] = await query(`
        INSERT INTO chat_messages (chat_room_id, user_id, content)
        VALUES ($1, $2, $3)
        RETURNING id;
    `, [chatRoomId, student.uid, content]);
    return Number(row.id);
}

describe("reports and takeout after a correction and a restart (#1421)", { skip: SKIP_REASON }, () => {
    let fx = null;

    before(async () => {
        app = await loadApplication();

        const teacher = await fixtures.createUser("P");
        const ana = await fixtures.createUser("A");
        const beto = await fixtures.createUser("A");
        const activity = await fixtures.createActivity(teacher, [ana, beto], [{ mode: "team" }]);
        const phase = await fixtures.startPhase(activity, "teacher", { groupMembers: [ana, beto] });
        // Phase start opens a room per group (#1371); the fixtures leave it out.
        const [{ id: oldRoomId }] = await query(
            "INSERT INTO chat_rooms (session_id, phase_id, group_id) VALUES ($1, $2, $3) RETURNING id;",
            [activity.sessionId, phase.id, phase.groupId]
        );

        const oldInstanceId = phase.itemInstanceId;
        const anaOld = await respond(oldInstanceId, ana, phase.groupId, { itemRevision: 1, value: 2 });
        await writeMessage(oldRoomId, ana, "Before the restart, Ana");
        await writeMessage(oldRoomId, beto, "Before the restart, Beto");

        const correction = await app.corrector.correctItemInstance({
            sessionId:      activity.sessionId,
            itemInstanceId: oldInstanceId,
            teacherId:      teacher.uid,
            definition:     { ...SD_DEFINITION, q_text: CORRECTED_TEXT },
            reason:         CORRECTION_REASON,
        });
        assert.equal(correction.status, "corrected");
        assert.equal(correction.itemInstance.revision, 2);
        const betoOld = await respond(oldInstanceId, beto, phase.groupId, { itemRevision: 2, value: 6 });

        await query(`
            INSERT INTO external_service_jobs (service_id, hook_name, status, kind, session_id, phase_id,
                                               item_instance_id)
            VALUES ('mock-service', 'student-response-submitted', 'pending', 'hook', $1, $2, $3);
        `, [activity.sessionId, phase.id, oldInstanceId]);

        const restart = await app.restartPhase({
            sessionId: activity.sessionId, phaseId: phase.id, userId: teacher.uid, reason: RESTART_REASON,
        });
        assert.equal(restart.status, "restarted");

        const [newInstance] = await query(`
            SELECT id FROM item_instances WHERE phase_id = $1 AND superseded_at IS NULL;
        `, [phase.id]);
        const [newRoom] = await query(`
            SELECT id FROM chat_rooms WHERE phase_id = $1 AND closed_at IS NULL;
        `, [phase.id]);
        const anaNew = await respond(newInstance.id, ana, phase.groupId, { itemRevision: 1, value: 4 });
        await writeMessage(newRoom.id, ana, "After the restart, 1");
        await writeMessage(newRoom.id, ana, "After the restart, 2");

        fx = {
            teacher,
            ana,
            activity,
            phase,
            oldInstanceId,
            newInstanceId: Number(newInstance.id),
            oldRoomId:     Number(oldRoomId),
            newRoomId:     Number(newRoom.id),
            responses:     { anaOld, betoOld, anaNew },
            restart:       restart.restart,
        };
    });

    after(async () => {
        await app?.close();
    });

    const fullReport = (query_ = "") => request(
        `/activity/${fx.activity.sessionId}/full_report?item_type=${ITEM_TYPE}${query_}`, fx.teacher);
    const transcript = (query_ = "") => request(
        `/activity/${fx.activity.sessionId}/chat_transcript${query_}`, fx.teacher);

    it("leaves the superseded instance's responses out of the responses CSV by default", async () => {
        const response = await fullReport();

        assert.equal(response.status, 200);
        const { header, rows } = records(response.text);
        assert.equal(header.includes("superseded"), false);
        // The new instance was never corrected: its text is its definition,
        // materialized from the corrected snapshot.
        assert.deepEqual(rows.map(row => [Number(row.id), row.item_revision, row.item_text]),
            [[fx.responses.anaNew, "1", CORRECTED_TEXT]]);
    });

    it("includes them on request, each with the text of the revision it answered", async () => {
        const response = await fullReport("&include_superseded=true");

        assert.equal(response.status, 200);
        const { header, rows } = records(response.text);
        assert.equal(header[header.indexOf("time") + 1], "superseded");
        const byId = new Map(rows.map(row => [Number(row.id), row]));
        assert.equal(rows.length, 3);
        const shape = row => [row.item_revision, row.item_text, row.superseded];
        // Revision 1, from item_instance_revisions: the instance now holds
        // revision 2's definition.
        assert.deepEqual(shape(byId.get(fx.responses.anaOld)), ["1", FIRST_TEXT, "true"]);
        assert.deepEqual(shape(byId.get(fx.responses.betoOld)), ["2", CORRECTED_TEXT, "true"]);
        assert.deepEqual(shape(byId.get(fx.responses.anaNew)), ["1", CORRECTED_TEXT, "false"]);
    });

    it("leaves the closed room out of the chat transcript by default", async () => {
        const response = await transcript();

        assert.equal(response.status, 200);
        const { header, rows } = records(response.text);
        assert.equal(header.includes("room_closed_at"), false);
        assert.deepEqual(rows.map(row => [Number(row.chat_room_id), row.message]), [
            [fx.newRoomId, "After the restart, 1"],
            [fx.newRoomId, "After the restart, 2"],
        ]);
    });

    it("includes the closed room on request, with when the restart closed it", async () => {
        const response = await transcript("?include_superseded=true");

        assert.equal(response.status, 200);
        const { header, rows } = records(response.text);
        assert.equal(header.at(-1), "room_closed_at");
        const restartedAt = new Date(fx.restart.restartedAt).toISOString();
        assert.deepEqual(rows.map(row => [Number(row.chat_room_id), row.message, row.room_closed_at]), [
            [fx.oldRoomId, "Before the restart, Ana", restartedAt],
            [fx.oldRoomId, "Before the restart, Beto", restartedAt],
            [fx.newRoomId, "After the restart, 1", ""],
            [fx.newRoomId, "After the restart, 2", ""],
        ]);
        const [audit] = await query("SELECT metadata FROM activity_report_exports WHERE id = $1;",
            [response.exportId]);
        assert.equal(audit.metadata.includeSuperseded, true);
    });

    it("counts the messages of the open room only, the room the teacher's APIs list", async () => {
        const counts = await app.countPhaseMessages(fx.phase.id);

        assert.deepEqual(counts, [{
            chatRoomId:   fx.newRoomId,
            phaseId:      fx.phase.id,
            groupId:      fx.phase.groupId,
            userId:       fx.ana.uid,
            messageCount: 2,
        }]);
        const listed = await query(app.SESSION_CHAT_ROOMS_SQL, [fx.activity.sessionId]);
        assert.deepEqual(listed.map(room => Number(room.id)), [fx.newRoomId]);
        // The group's total, as the dashboard adds a group's counts.
        const total = counts.filter(count => count.groupId === fx.phase.groupId)
            .reduce((sum, count) => sum + count.messageCount, 0);
        const [open] = await query("SELECT count(*)::integer AS n FROM chat_messages WHERE chat_room_id = $1;",
            [fx.newRoomId]);
        assert.equal(total, open.n);
    });

    it("exports the revisions and the restart in a takeout document valid against its schema", async () => {
        const { entries } = await app.buildGenericActivityEntries({ userId: fx.teacher.uid, dbQuery: query });
        assert.equal(entries.length, 1);
        const [{ kind, document }] = entries;
        const validation = app.validateEntryDocument(kind, document);
        assert.deepEqual(validation.errors, []);
        assert.equal(validation.valid, true);

        const [phase] = document.phases;
        const old = phase.itemInstances.find(instance => instance.id === fx.oldInstanceId);
        const current = phase.itemInstances.find(instance => instance.id === fx.newInstanceId);
        assert.deepEqual(old.revisions.map(revision => [revision.revision, revision.definition.q_text,
            revision.reason]), [[1, FIRST_TEXT, null], [2, CORRECTED_TEXT, CORRECTION_REASON]]);
        assert.deepEqual(old.revisions.at(-1).definition, old.definition);
        assert.deepEqual(current.revisions, []);

        const restartedAt = new Date(fx.restart.restartedAt).toISOString();
        assert.deepEqual(document.restarts, [{
            id:                   fx.restart.id,
            phaseId:              fx.phase.id,
            phaseNumber:          1,
            restartedAt,
            reason:               RESTART_REASON,
            structuralCorrection: false,
            supersededInstances:  1,
            closedRooms:          1,
            cancelledJobs:        1,
        }]);
        // The restart is matched by time to what it superseded and closed.
        assert.equal(old.supersededAt, restartedAt);
        assert.equal(phase.chatRooms.find(room => room.id === fx.oldRoomId).closedAt, restartedAt);
        assert.equal(phase.clock.startedAt, restartedAt);

        const text = JSON.stringify(document);
        assert.equal(/correctedBy|restartedBy/u.test(text), false, "no one is named as their author");
    });
});
