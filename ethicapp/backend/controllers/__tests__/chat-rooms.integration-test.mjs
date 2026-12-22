// Integration tests for chat rooms (#1373, epic #1364), against a real
// PostgreSQL database with migrations V1 to V56 applied. A group's chat in a
// phase is its room (`chat_rooms`), whose messages are `chat_messages`:
//
// - the room routes, GET and POST /chat_rooms/:id/messages: a participant of
//   the room's group and the activity's teacher read and write, in plain
//   text only; a participant of another group gets the 404 of an unknown
//   room; a room of a phase that is not current, and a closed room, stay
//   readable and refuse new messages with 403;
// - the legacy adapters, GET /groups/:group_id/question/:question_id/
//   chat_messages and POST /phases/:id/question/:question_id/chat_messages,
//   which find the room from the phase and group and keep their response
//   shapes;
// - the message counts of GET /phases/:id/message_count;
// - an external agent's message, stored in the room of its phase and group
//   with the callback result it links to, and as Markdown when it is;
// - the composing signal, by `chatRoomId` and by the legacy `questionId`.
//
// The socket notifications are not configured, so the routes send none. The
// activity runs with its AI services off, so no hook reaches a service.
//
// Run with `npm run test:integration`, setting ETHICAPP_INTEGRATION_DATABASE_URL
// to a disposable database. The test inserts users, a design, an activity,
// phases, groups, rooms, an item instance, an agent, a callback result and
// messages, and does not remove them.

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import pg from "pg";

import { requestRouter } from "./fake-pg-pool.mjs";

const DATABASE_URL = process.env.ETHICAPP_INTEGRATION_DATABASE_URL;
const SKIP_REASON = DATABASE_URL
    ? false
    : "ETHICAPP_INTEGRATION_DATABASE_URL is not set; integration tests skipped.";

if (SKIP_REASON) {
    console.warn(SKIP_REASON);
}

const IN_PROGRESS = 2;
const silentLogger = { warn: () => {}, error: () => {}, info: () => {}, debug: () => {} };

let pool = null;
let app = null;
const query = async (sql, params = []) => (await pool.query(sql, params)).rows;

async function loadApplication() {
    // The application's database settings are read when its modules are
    // imported, so DATABASE_URL must be set first.
    process.env.DATABASE_URL = DATABASE_URL;
    pool = new pg.Pool({ connectionString: DATABASE_URL, max: 2 });
    const [
        { default: groupMessagesRouter },
        chatHelper,
        chatRooms,
        { ExternalServicesRegistry },
        { registerChatComposing },
        config,
        rpg2,
    ] = await Promise.all([
        import("../group-messages.js"),
        import("../../helpers/chat-helper.js"),
        import("../../helpers/chat-rooms.js"),
        import("../../services/external-services.service.js"),
        import("../../sockets/chat-composing.js"),
        import("../../config/database.config.js"),
        import("../../db/rest-pg-2.js"),
    ]);
    return {
        groupMessagesRouter,
        chatHelper,
        chatRooms,
        ExternalServicesRegistry,
        registerChatComposing,
        async close() {
            // Let the hook dispatch of the last post finish its reads.
            await new Promise(resolve => setTimeout(resolve, 100));
            await (await rpg2.getDBInstance(config.dbconnString)).end();
            await pool.end();
        },
    };
}

async function createUser(role, name) {
    const [user] = await query(`
        INSERT INTO users (name, mail, role)
        VALUES ($1, $2, $3)
        RETURNING id;
    `, [name, `${randomUUID()}@integration.test`, role]);
    return { uid: user.id, role };
}

async function createGroup(sessionId, phaseId, members) {
    const [group] = await query(`
        INSERT INTO teams (sesid, leader, stageid)
        VALUES ($1, $2, $3)
        RETURNING id;
    `, [sessionId, members[0].uid, phaseId]);
    for (const [index, member] of members.entries()) {
        await query(
            "INSERT INTO teamusers (tmid, uid, anon_mask) VALUES ($1, $2, $3);",
            [group.id, member.uid, String.fromCharCode(65 + index)]
        );
    }
    return group.id;
}

async function openRoom(sessionId, phaseId, groupId) {
    const [room] = await query(`
        INSERT INTO chat_rooms (session_id, phase_id, group_id)
        VALUES ($1, $2, $3)
        RETURNING id;
    `, [sessionId, phaseId, groupId]);
    return room.id;
}

// An activity in progress on its first phase, with chat. Phase 1 has groups
// `ours` (two students, room open) and `theirs` (one student, room open),
// and a third group without a room yet; phase 2 has not started.
async function createActivity() {
    const teacher = await createUser("P", "Integration teacher");
    const student = await createUser("A", "Integration student");
    const groupmate = await createUser("A", "Integration groupmate");
    const outsider = await createUser("A", "Integration outsider");
    const latecomer = await createUser("A", "Integration latecomer");

    const [design] = await query(`
        INSERT INTO designs (creator, design)
        VALUES ($1, $2::jsonb)
        RETURNING id;
    `, [teacher.uid, JSON.stringify({ type: "semantic_differential", phases: [{ chat: true }, { chat: true }] })]);
    const [session] = await query(`
        INSERT INTO sessions (name, descr, creator, time, status, type, ai_services_enabled)
        VALUES ('Integration session', '', $1, now(), $2, 'T', false)
        RETURNING id;
    `, [teacher.uid, IN_PROGRESS]);
    await query("INSERT INTO activity (design, session) VALUES ($1, $2);", [design.id, session.id]);

    const phaseIds = [];
    for (const number of [1, 2]) {
        const [phase] = await query(`
            INSERT INTO stages (number, type, chat, sesid)
            VALUES ($1, 'team', true, $2)
            RETURNING id;
        `, [number, session.id]);
        phaseIds.push(phase.id);
    }
    const [phaseId, laterPhaseId] = phaseIds;
    const [question] = await query(`
        INSERT INTO differential (title, tleft, tright, orden, sesid, stageid)
        VALUES ('Integration question', 'Left', 'Right', 1, $1, $2)
        RETURNING id;
    `, [session.id, phaseId]);
    await query("UPDATE sessions SET current_stage = $1 WHERE id = $2;", [phaseId, session.id]);

    const ownGroupId = await createGroup(session.id, phaseId, [student, groupmate]);
    const otherGroupId = await createGroup(session.id, phaseId, [outsider]);
    const roomlessGroupId = await createGroup(session.id, phaseId, [latecomer]);
    const ownRoomId = await openRoom(session.id, phaseId, ownGroupId);
    const otherRoomId = await openRoom(session.id, phaseId, otherGroupId);

    const [itemInstance] = await query(`
        INSERT INTO item_instances (session_id, phase_id, item_key, position, item_type, definition_schema, definition)
        VALUES ($1, $2, $3, 0, 'semantic-differential', 'semantic-differential/v1', '{}'::jsonb)
        RETURNING id;
    `, [session.id, phaseId, randomUUID()]);
    const [laterItemInstance] = await query(`
        INSERT INTO item_instances (session_id, phase_id, item_key, position, item_type, definition_schema, definition)
        VALUES ($1, $2, $3, 0, 'semantic-differential', 'semantic-differential/v1', '{}'::jsonb)
        RETURNING id;
    `, [session.id, laterPhaseId, randomUUID()]);

    return {
        teacher, student, groupmate, outsider, latecomer,
        sessionId:           session.id,
        phaseId,
        laterPhaseId,
        questionId:          question.id,
        ownGroupId,
        otherGroupId,
        roomlessGroupId,
        ownRoomId,
        otherRoomId,
        itemInstanceId:      itemInstance.id,
        laterItemInstanceId: laterItemInstance.id,
    };
}

// A socket with the composing handler and the real access check, whose
// notices are recorded with their group.
function connect(user) {
    const handlers = new Map();
    const notices = [];
    const registration = app.registerChatComposing({
        id:   `socket-${user.uid}`,
        data: { uid: user.uid },
        on:   (event, handler) => handlers.set(event, handler),
    }, {
        role:       user.role,
        emitNotice: (groupId, notice) => notices.push({ groupId, notice }),
        activity:   null,
        logger:     silentLogger,
    });
    return {
        notices,
        send: async (payload) => {
            handlers.get("chatComposing")(payload);
            await registration.idle();
        },
    };
}

describe("chat rooms", { skip: SKIP_REASON }, () => {
    let fx = null;

    before(async () => {
        app = await loadApplication();
        fx = await createActivity();
    });

    after(async () => {
        await app?.close();
    });

    const readRoom = (session, chatRoomId) => requestRouter(app.groupMessagesRouter, {
        path: `/chat_rooms/${chatRoomId}/messages`,
        session,
    });
    const postRoom = (session, chatRoomId, body) => requestRouter(app.groupMessagesRouter, {
        method: "POST",
        path:   `/chat_rooms/${chatRoomId}/messages`,
        body,
        session,
    });

    describe("the room routes", () => {
        it("let a participant send and read in their group's room, and the teacher too", async () => {
            const sent = await postRoom(fx.student, fx.ownRoomId, { content: "  Hello room  " });
            assert.equal(sent.status, 201);
            assert.equal(sent.body.chat_message.chatRoomId, fx.ownRoomId);
            assert.equal(sent.body.chat_message.groupId, fx.ownGroupId);
            assert.equal(sent.body.chat_message.phaseId, fx.phaseId);
            assert.equal(sent.body.chat_message.questionId, null);
            assert.equal(sent.body.chat_message.content, "Hello room");
            assert.equal(sent.body.chat_message.content_type, "text/plain");

            const reply = await postRoom(fx.teacher, fx.ownRoomId, {
                content:          "Why?",
                content_type:     "text/plain",
                parent_id:        sent.body.chat_message.id,
                item_instance_id: fx.itemInstanceId,
            });
            assert.equal(reply.status, 201);

            const [stored] = await query(`
                SELECT chat_room_id, user_id, parent_id, item_instance_id, content_type
                FROM chat_messages
                WHERE id = $1;
            `, [reply.body.chat_message.id]);
            assert.deepEqual(stored, {
                chat_room_id:     fx.ownRoomId,
                user_id:          fx.teacher.uid,
                parent_id:        sent.body.chat_message.id,
                item_instance_id: fx.itemInstanceId,
                content_type:     "text/plain",
            });

            for (const reader of [fx.groupmate, fx.teacher]) {
                const read = await readRoom(reader, fx.ownRoomId);
                assert.equal(read.status, 200);
                assert.deepEqual(read.body.chat_room, {
                    id: fx.ownRoomId, phase_id: fx.phaseId, group_id: fx.ownGroupId, closed: false,
                });
                assert.deepEqual(read.body.chat_messages.map(({ uid, content, content_type, parent_id }) =>
                    ({ uid, content, content_type, parent_id })), [
                    { uid: fx.student.uid, content: "Hello room", content_type: "text/plain", parent_id: null },
                    {
                        uid:          fx.teacher.uid,
                        content:      "Why?",
                        content_type: "text/plain",
                        parent_id:    sent.body.chat_message.id,
                    },
                ]);
            }
        });

        it("answer a participant of another group as for an unknown room", async () => {
            const unknown = await readRoom(fx.student, 2147483000);
            assert.deepEqual(unknown, { status: 404, body: { error: "Chat room not found." } });
            assert.deepEqual(await readRoom(fx.outsider, fx.ownRoomId), unknown);
            assert.deepEqual(await postRoom(fx.outsider, fx.ownRoomId, { content: "Intruder" }), unknown);
            assert.deepEqual(await readRoom(fx.student, fx.otherRoomId), unknown);
            assert.equal((await readRoom(fx.student, "abc")).status, 400);

            const intruders = await query(
                "SELECT count(*)::int AS count FROM chat_messages WHERE chat_room_id = $1 AND user_id = $2;",
                [fx.ownRoomId, fx.outsider.uid]
            );
            assert.equal(intruders[0].count, 0);
        });

        it("refuse a parent of another room and an item of another phase", async () => {
            const other = await postRoom(fx.outsider, fx.otherRoomId, { content: "Other room" });
            assert.equal(other.status, 201);

            const foreignParent = await postRoom(fx.student, fx.ownRoomId, {
                content: "Reply elsewhere", parent_id: other.body.chat_message.id,
            });
            assert.equal(foreignParent.status, 400);
            const foreignItem = await postRoom(fx.student, fx.ownRoomId, {
                content: "About a later item", item_instance_id: fx.laterItemInstanceId,
            });
            assert.equal(foreignItem.status, 400);
            const badType = await postRoom(fx.student, fx.ownRoomId, {
                content: "HTML", content_type: "text/html",
            });
            assert.equal(badType.status, 400);
        });

        it("refuse Markdown from a participant and from the teacher, and store nothing", async () => {
            const countOwn = async () => (await query(
                "SELECT count(*)::int AS count FROM chat_messages WHERE chat_room_id = $1;",
                [fx.ownRoomId]
            ))[0].count;
            const before = await countOwn();

            for (const author of [fx.student, fx.teacher]) {
                const refused = await postRoom(author, fx.ownRoomId, {
                    content: "**Bold**", content_type: "text/markdown",
                });
                assert.equal(refused.status, 400);
                assert.equal(refused.body.code, "UNSUPPORTED_CONTENT_TYPE");
            }
            // No other path stores a person's Markdown either.
            assert.equal(await app.chatHelper.saveChatMessage({
                chatRoomId: fx.ownRoomId, userId: fx.student.uid, content: "**Direct**",
                contentType: "text/markdown",
            }), false);
            assert.equal(await countOwn(), before);
        });

        it("let a participant read a room of a phase that is not current, and refuse posting with 403",
            async () => {
                const laterGroupId = await createGroup(fx.sessionId, fx.laterPhaseId, [fx.student]);
                const laterRoomId = await openRoom(fx.sessionId, fx.laterPhaseId, laterGroupId);

                assert.equal((await readRoom(fx.student, laterRoomId)).status, 200);
                assert.equal((await postRoom(fx.student, laterRoomId, { content: "Not yet" })).status, 403);
                assert.equal((await readRoom(fx.outsider, laterRoomId)).status, 404);
                const stored = await query(
                    "SELECT count(*)::int AS count FROM chat_messages WHERE chat_room_id = $1;",
                    [laterRoomId]
                );
                assert.equal(stored[0].count, 0);
            });
    });

    describe("the legacy adapters", () => {
        const legacyRead = (session, groupId, questionId = fx.questionId) => requestRouter(app.groupMessagesRouter, {
            path: `/groups/${groupId}/question/${questionId}/chat_messages`,
            session,
        });
        const legacyPost = (session, groupId, body = {}, questionId = fx.questionId) =>
            requestRouter(app.groupMessagesRouter, {
                method: "POST",
                path:   `/phases/${fx.phaseId}/question/${questionId}/chat_messages`,
                body:   { group_id: groupId, content: `Legacy ${randomUUID()}`, ...body },
                session,
            });

        it("post to the group's open room and read it back in the legacy shape", async () => {
            const posted = await legacyPost(fx.groupmate, fx.ownGroupId, { content: "Legacy hello" });
            assert.equal(posted.status, 201);
            assert.equal(posted.body.chat_message.chatRoomId, fx.ownRoomId);
            assert.equal(posted.body.chat_message.questionId, fx.questionId);

            // Any question id addresses the same room.
            const read = await legacyRead(fx.student, fx.ownGroupId, fx.questionId + 1000);
            assert.equal(read.status, 200);
            assert.equal(read.body.chat_room_id, fx.ownRoomId);
            const last = read.body.chat_transcript.at(-1);
            assert.deepEqual(Object.keys(last).sort(), [
                "author_name", "author_role", "content", "content_type", "external_service_id", "id",
                "parent_id", "stime", "uid",
            ]);
            assert.equal(last.content, "Legacy hello");
            assert.equal(last.uid, fx.groupmate.uid);
            assert.equal(last.author_role, "A");
        });

        it("open the room of a group that never had one, and refuse another group's members", async () => {
            const empty = await legacyRead(fx.latecomer, fx.roomlessGroupId);
            assert.equal(empty.status, 200);
            assert.deepEqual(empty.body, { chat_transcript: [], chat_room_id: null });

            // Another group's chat is answered as an unknown group.
            assert.equal((await legacyPost(fx.student, fx.roomlessGroupId)).status, 404);
            assert.equal((await legacyRead(fx.student, fx.otherGroupId)).status, 404);

            const posted = await legacyPost(fx.latecomer, fx.roomlessGroupId, { content: "First message" });
            assert.equal(posted.status, 201);
            const rooms = await query(
                "SELECT id, session_id, closed_at FROM chat_rooms WHERE phase_id = $1 AND group_id = $2;",
                [fx.phaseId, fx.roomlessGroupId]
            );
            assert.equal(rooms.length, 1);
            assert.equal(rooms[0].session_id, fx.sessionId);
            assert.equal(posted.body.chat_message.chatRoomId, rooms[0].id);
        });
    });

    describe("message counts", () => {
        it("count each author's messages per room of the phase, for the activity's teacher", async () => {
            const response = await requestRouter(app.groupMessagesRouter, {
                path:    `/phases/${fx.phaseId}/message_count`,
                session: fx.teacher,
            });
            assert.equal(response.status, 200);

            const expected = await query(`
                SELECT m.chat_room_id, m.user_id, count(*)::int AS count
                FROM chat_messages AS m
                INNER JOIN chat_rooms AS r ON r.id = m.chat_room_id
                WHERE r.phase_id = $1
                GROUP BY m.chat_room_id, m.user_id;
            `, [fx.phaseId]);
            assert.equal(response.body.messageCount.length, expected.length);
            const own = response.body.messageCount.find(row =>
                row.chatRoomId === fx.ownRoomId && row.userId === fx.student.uid);
            assert.deepEqual(own, {
                chatRoomId:   fx.ownRoomId,
                phaseId:      fx.phaseId,
                groupId:      fx.ownGroupId,
                userId:       fx.student.uid,
                messageCount: 1,
            });
            // Each room's group is the room's own (#1378), not a question's.
            const rooms = await query(
                "SELECT id, group_id FROM chat_rooms WHERE phase_id = $1;", [fx.phaseId]);
            const roomGroups = new Map(rooms.map(room => [Number(room.id), Number(room.group_id)]));
            for (const row of response.body.messageCount) {
                assert.equal(row.groupId, roomGroups.get(row.chatRoomId));
                assert.equal("questionId" in row, false);
            }

            const refused = await requestRouter(app.groupMessagesRouter, {
                path:    `/phases/${fx.phaseId}/message_count`,
                session: fx.student,
            });
            assert.equal(refused.status, 403);
        });
    });

    describe("external agent messages", () => {
        it("go to the room of the callback's phase and group, linked to the callback result", async () => {
            const serviceId = `integration-agent-${randomUUID()}`;
            const [result] = await query(`
                INSERT INTO external_service_results (service_id, raw_payload)
                VALUES ($1, '{}'::jsonb)
                RETURNING id;
            `, [serviceId]);
            const registry = new app.ExternalServicesRegistry({ jobsService: {}, roomJobsService: {} });

            const published = await registry.publishGroupChatMessage(serviceId, {
                sessionId:        fx.sessionId,
                phaseId:          fx.phaseId,
                groupId:          fx.ownGroupId,
                agentDisplayName: "ConversationGuide",
                content:          "What would the other side say?",
                resultId:         result.id,
            });

            assert.ok(published?.savedMessage);
            assert.equal(published.notificationPayload.chatRoomId, fx.ownRoomId);
            assert.equal(published.notificationPayload.questionId, null);
            const [stored] = await query(`
                SELECT m.chat_room_id, m.user_id, m.external_service_result_id, esa.service_id
                FROM chat_messages AS m
                INNER JOIN external_service_agents AS esa ON esa.id = m.external_agent_id
                WHERE m.id = $1;
            `, [published.savedMessage.id]);
            assert.deepEqual(stored, {
                chat_room_id:               fx.ownRoomId,
                user_id:                    null,
                external_service_result_id: result.id,
                service_id:                 serviceId,
            });

            const read = await readRoom(fx.student, fx.ownRoomId);
            const agentRow = read.body.chat_messages.find(row => row.id === published.savedMessage.id);
            assert.equal(agentRow.author_role, "external_service");
            assert.equal(agentRow.author_name, "ConversationGuide");
            assert.equal(agentRow.external_service_id, serviceId);
        });

        it("go to the chat room the callback names, and nowhere else (#1376)", async () => {
            const serviceId = `integration-agent-${randomUUID()}`;
            const registry = new app.ExternalServicesRegistry({ jobsService: {}, roomJobsService: {} });

            const published = await registry.publishGroupChatMessage(serviceId, {
                chatRoomId:       fx.otherRoomId,
                agentDisplayName: "ConversationGuide",
                content:          "A question for this room.",
            });
            const originalWarn = console.warn;
            console.warn = () => {};
            let mismatched;
            try {
                // The room's group is not the one the payload names.
                mismatched = await registry.publishGroupChatMessage(serviceId, {
                    chatRoomId: fx.otherRoomId,
                    groupId:    fx.ownGroupId,
                    content:    "Wrong group.",
                });
            } finally {
                console.warn = originalWarn;
            }

            assert.equal(mismatched, null);
            assert.equal(published.notificationPayload.groupId, fx.otherGroupId);
            assert.equal(published.notificationPayload.phaseId, fx.phaseId);
            const rows = await query(`
                SELECT m.chat_room_id, m.user_id, esa.service_id
                FROM chat_messages AS m
                INNER JOIN external_service_agents AS esa ON esa.id = m.external_agent_id
                WHERE esa.service_id = $1;
            `, [serviceId]);
            assert.deepEqual(rows, [{ chat_room_id: fx.otherRoomId, user_id: null, service_id: serviceId }]);
        });

        it("keep Markdown, which only an agent may write", async () => {
            const [agent] = await query(`
                INSERT INTO external_service_agents (service_id, display_name)
                VALUES ($1, 'Markdown agent')
                RETURNING id;
            `, [`integration-markdown-agent-${randomUUID()}`]);

            const saved = await app.chatHelper.saveChatMessage({
                chatRoomId:      fx.ownRoomId,
                externalAgentId: agent.id,
                content:         "**Consider** the other side.",
                contentType:     "text/markdown",
            });

            assert.ok(saved);
            const [stored] = await query("SELECT user_id, content_type FROM chat_messages WHERE id = $1;",
                [saved.id]);
            assert.deepEqual(stored, { user_id: null, content_type: "text/markdown" });
        });
    });

    describe("the composing signal", () => {
        it("is accepted by chatRoomId for a member of the room's group", async () => {
            const writer = connect(fx.student);
            await writer.send({ chatRoomId: fx.ownRoomId, kind: "composing" });
            assert.deepEqual(writer.notices, [{
                groupId: fx.ownGroupId,
                notice:  {
                    groupId:    fx.ownGroupId,
                    chatRoomId: fx.ownRoomId,
                    questionId: null,
                    userId:     fx.student.uid,
                    role:       "A",
                    name:       "Integration student",
                    kind:       "composing",
                },
            }]);

            const outsider = connect(fx.outsider);
            await outsider.send({ chatRoomId: fx.ownRoomId, kind: "composing" });
            assert.deepEqual(outsider.notices, []);
        });

        it("is accepted by the legacy phase, question and group, which name the open room", async () => {
            const writer = connect(fx.groupmate);
            await writer.send({
                phaseId: fx.phaseId, questionId: fx.questionId, groupId: fx.ownGroupId, kind: "composing",
            });
            assert.equal(writer.notices.length, 1);
            assert.equal(writer.notices[0].notice.chatRoomId, fx.ownRoomId);
            assert.equal(writer.notices[0].notice.questionId, fx.questionId);

            const teacher = connect(fx.teacher);
            await teacher.send({ chatRoomId: fx.otherRoomId, kind: "stopped" });
            assert.equal(teacher.notices[0].notice.role, "P");
        });
    });

    // Runs last: it closes the group's room.
    describe("a closed room", () => {
        it("stays readable and refuses new messages, by every route", async () => {
            await query("UPDATE chat_rooms SET closed_at = now() WHERE id = $1;", [fx.ownRoomId]);
            const before = (await readRoom(fx.student, fx.ownRoomId)).body.chat_messages.length;

            const read = await readRoom(fx.student, fx.ownRoomId);
            assert.equal(read.status, 200);
            assert.equal(read.body.chat_room.closed, true);
            assert.ok(before > 0);

            assert.equal((await postRoom(fx.student, fx.ownRoomId, { content: "Too late" })).status, 403);
            const legacy = await requestRouter(app.groupMessagesRouter, {
                method:  "POST",
                path:    `/phases/${fx.phaseId}/question/${fx.questionId}/chat_messages`,
                body:    { group_id: fx.ownGroupId, content: "Too late" },
                session: fx.student,
            });
            assert.equal(legacy.status, 403, "a closed room is not reopened");

            // The insert itself refuses a closed room.
            assert.equal(await app.chatHelper.saveChatMessage({
                chatRoomId: fx.ownRoomId, userId: fx.student.uid, content: "Direct",
            }), false);

            // The legacy read serves the latest closed room.
            const legacyRead = await requestRouter(app.groupMessagesRouter, {
                path:    `/groups/${fx.ownGroupId}/question/${fx.questionId}/chat_messages`,
                session: fx.student,
            });
            assert.equal(legacyRead.body.chat_room_id, fx.ownRoomId);
            assert.equal(legacyRead.body.chat_transcript.length, before);

            const writer = connect(fx.student);
            await writer.send({ chatRoomId: fx.ownRoomId, kind: "composing" });
            assert.deepEqual(writer.notices, []);

            const after = (await readRoom(fx.student, fx.ownRoomId)).body.chat_messages.length;
            assert.equal(after, before);
        });
    });
});
