import assert from "node:assert/strict";
import test from "node:test";
import {
    CHAT_REQUEST_CODES,
    countPhaseMessages,
    getRoomTranscript,
    HUMAN_CHAT_CONTENT_TYPE,
    humanContentTypeRefusal,
    INSERT_CHAT_MESSAGE_SQL,
    normalizeExternalServiceResultId,
    PHASE_MESSAGE_COUNT_SQL,
    ROOM_TRANSCRIPT_SQL,
    saveChatMessage,
} from "../chat-helper.js";
import { LATEST_ROOM_SQL, SHOWN_ROOM_ORDER_SQL } from "../chat-rooms.js";
import { SESSION_CHAT_ROOMS_SQL } from "../teacher-activity-items.js";

// Chat messages of the rooms (#1373), with a fake execSQL and no database:
// the room a message goes to, the link from an agent message to the callback
// result it was published from (#947), its content type, and the counts and
// transcripts read by room.

const RESULT_ID = "6f1c2a4e-8b3d-4c5e-9f70-1a2b3c4d5e6f";

function createExecSQL(rows = [{ id: 1, chat_room_id: 88 }]) {
    const calls = [];
    const execSQL = async ({ sql, sqlParams }) => {
        calls.push({ sql, params: sqlParams });
        return rows;
    };
    return { calls, execSQL };
}

async function quietly(run) {
    const originals = { error: console.error, warn: console.warn };
    console.error = () => {};
    console.warn = () => {};
    try {
        return await run();
    } finally {
        console.error = originals.error;
        console.warn = originals.warn;
    }
}

test("saveChatMessage stores a participant's message in its room, as plain text", async () => {
    const { calls, execSQL } = createExecSQL();

    const saved = await saveChatMessage({
        chatRoomId: "88",
        userId:     5,
        content:    "  Hello  ",
    }, { execSQL });

    assert.deepEqual(saved, { id: 1, chat_room_id: 88 });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].sql, INSERT_CHAT_MESSAGE_SQL);
    // room, item instance, user, agent, result, parent, content, content type
    assert.deepEqual(calls[0].params, [88, null, 5, null, null, null, "Hello", "text/plain"]);
});

test("the insert writes chat_messages only, into an open room, with a parent and item of the room", () => {
    assert.match(INSERT_CHAT_MESSAGE_SQL, /INSERT INTO chat_messages \(/u);
    assert.doesNotMatch(INSERT_CHAT_MESSAGE_SQL, /differential_chat|INSERT INTO chat \(/u);
    assert.match(INSERT_CHAT_MESSAGE_SQL, /r\.closed_at IS NULL/u);
    assert.match(INSERT_CHAT_MESSAGE_SQL, /parent\.chat_room_id = r\.id/u);
    assert.match(INSERT_CHAT_MESSAGE_SQL, /ii\.phase_id = r\.phase_id/u);
});

test("saveChatMessage stores an agent message with its result id and an item instance", async () => {
    const { calls, execSQL } = createExecSQL();

    await saveChatMessage({
        chatRoomId:              88,
        itemInstanceId:          12,
        userId:                  null,
        externalAgentId:         9,
        externalServiceResultId: RESULT_ID,
        parentId:                40,
        content:                 "Which tradeoff matters most here?",
        contentType:             "text/markdown",
    }, { execSQL });

    assert.deepEqual(calls[0].params,
        [88, 12, null, 9, RESULT_ID, 40, "Which tradeoff matters most here?", "text/markdown"]);
});

test("saveChatMessage answers false when the room refuses the message", async () => {
    const { calls, execSQL } = createExecSQL([]);
    const saved = await quietly(() => saveChatMessage({ chatRoomId: 88, userId: 5, content: "Late" },
        { execSQL }));
    assert.equal(saved, false);
    assert.equal(calls.length, 1);
});

test("saveChatMessage refuses invalid messages before writing", async () => {
    for (const message of [
        { userId: 5, content: "No room" },
        { chatRoomId: 0, userId: 5, content: "Room 0" },
        { chatRoomId: 88, content: "No author" },
        { chatRoomId: 88, userId: 5, content: "   " },
        { chatRoomId: 88, userId: 5, content: "x".repeat(2001) },
        { chatRoomId: 88, userId: 5, content: "Hello", contentType: "text/html" },
        // People write plain text (decision of 2026-12-21).
        { chatRoomId: 88, userId: 5, content: "**Hello**", contentType: "text/markdown" },
        { chatRoomId: 88, userId: 5, externalAgentId: 9, content: "**Hello**", contentType: "text/markdown" },
        // Only a message with externalAgentId can link a callback result.
        { chatRoomId: 88, userId: 5, externalServiceResultId: RESULT_ID, content: "Hello" },
        { chatRoomId: 88, externalAgentId: 9, externalServiceResultId: "not-a-uuid", content: "Hello" },
    ]) {
        const { calls, execSQL } = createExecSQL();
        assert.equal(await quietly(() => saveChatMessage(message, { execSQL })), false,
            JSON.stringify(message).slice(0, 80));
        assert.equal(calls.length, 0);
    }
});

test("a person's message is text/plain, and an agent's may be text/markdown", async () => {
    assert.equal(HUMAN_CHAT_CONTENT_TYPE, "text/plain");

    const person = createExecSQL();
    await saveChatMessage({ chatRoomId: 88, userId: 5, content: "Plain", contentType: "text/plain" },
        { execSQL: person.execSQL });
    assert.equal(person.calls[0].params[7], "text/plain");

    const agent = createExecSQL();
    await saveChatMessage({ chatRoomId: 88, externalAgentId: 9, content: "**Bold**", contentType: "text/markdown" },
        { execSQL: agent.execSQL });
    assert.equal(agent.calls[0].params[7], "text/markdown");
});

test("humanContentTypeRefusal accepts only an absent or plain-text content type, with a localized refusal", () => {
    for (const contentType of [undefined, null, "text/plain"]) {
        assert.equal(humanContentTypeRefusal(contentType, "es_CL"), null, String(contentType));
    }
    for (const contentType of ["text/markdown", "text/html", "", "TEXT/PLAIN", 1, {}]) {
        const refusal = humanContentTypeRefusal(contentType);
        assert.equal(refusal.status, 400, String(contentType));
        assert.equal(refusal.code, CHAT_REQUEST_CODES.UNSUPPORTED_CONTENT_TYPE);
    }
    assert.equal(humanContentTypeRefusal("text/markdown", "en_US").error,
        "Chat messages can only be plain text.");
    assert.equal(humanContentTypeRefusal("text/markdown", "es_CL").error,
        "Los mensajes del chat solo pueden ser texto plano.");
    assert.equal(humanContentTypeRefusal("text/markdown", "fr_FR").error,
        "Chat messages can only be plain text.");
});

test("normalizeExternalServiceResultId accepts uuids only", () => {
    assert.equal(normalizeExternalServiceResultId(RESULT_ID), RESULT_ID);
    assert.equal(normalizeExternalServiceResultId(` ${RESULT_ID.toUpperCase()} `), RESULT_ID);
    assert.equal(normalizeExternalServiceResultId(null), null);
    assert.equal(normalizeExternalServiceResultId(undefined), null);
    assert.equal(normalizeExternalServiceResultId(42), null);
    assert.equal(normalizeExternalServiceResultId("not-a-uuid"), null);
    assert.equal(normalizeExternalServiceResultId(`${RESULT_ID}; DROP TABLE chat`), null);
});

test("countPhaseMessages counts per room and author, with the room's group (#1378)", async () => {
    const { calls, execSQL } = createExecSQL([
        { chat_room_id: 88, phase_id: 20, group_id: 9, user_id: 5, message_count: "3" },
        { chat_room_id: 88, phase_id: 20, group_id: 9, user_id: null, message_count: "1" },
        { chat_room_id: 89, phase_id: 20, group_id: 10, user_id: 6, message_count: "2" },
    ]);

    const counts = await countPhaseMessages("20", { query: execSQL });

    assert.equal(calls[0].sql, PHASE_MESSAGE_COUNT_SQL);
    assert.deepEqual(calls[0].params, [20]);
    assert.deepEqual(counts, [
        { chatRoomId: 88, phaseId: 20, groupId: 9, userId: 5, messageCount: 3 },
        { chatRoomId: 88, phaseId: 20, groupId: 9, userId: null, messageCount: 1 },
        { chatRoomId: 89, phaseId: 20, groupId: 10, userId: 6, messageCount: 2 },
    ]);
    assert.match(PHASE_MESSAGE_COUNT_SQL, /FROM chat_messages AS m/u);
    assert.match(PHASE_MESSAGE_COUNT_SQL, /WHERE r\.phase_id = \$1/u);
    assert.match(PHASE_MESSAGE_COUNT_SQL, /GROUP BY r\.id, r\.phase_id, r\.group_id, m\.user_id/u);
    // No phase writes `differential` any more: the counts do not read it.
    assert.doesNotMatch(PHASE_MESSAGE_COUNT_SQL, /differential|legacy_question_id/u);
});

test("countPhaseMessages counts only the room each group reads, as the teacher's APIs list it (#1421)", () => {
    // One room per group: the open one, else the latest closed one, in the
    // order of SESSION_CHAT_ROOMS_SQL and LATEST_ROOM_SQL.
    assert.match(PHASE_MESSAGE_COUNT_SQL,
        /WITH shown_rooms AS \(\s+SELECT DISTINCT ON \(r\.group_id\)[\s\S]*FROM chat_rooms AS r\s+WHERE r\.phase_id = \$1/u);
    assert.ok(PHASE_MESSAGE_COUNT_SQL.includes(`ORDER BY r.group_id, ${SHOWN_ROOM_ORDER_SQL}`));
    assert.equal(SHOWN_ROOM_ORDER_SQL, "(r.closed_at IS NULL) DESC, r.opened_at DESC, r.id DESC");
    assert.ok(LATEST_ROOM_SQL.includes(`ORDER BY ${SHOWN_ROOM_ORDER_SQL}`));
    assert.ok(SESSION_CHAT_ROOMS_SQL.includes(`ORDER BY r.phase_id, r.group_id, ${SHOWN_ROOM_ORDER_SQL}`));
    assert.match(PHASE_MESSAGE_COUNT_SQL, /FROM chat_messages AS m\s+INNER JOIN shown_rooms AS r\s+ON r\.id = m\.chat_room_id/u);
});

test("getRoomTranscript reads one room in order, with each message's content type", async () => {
    const { calls, execSQL } = createExecSQL([]);
    await getRoomTranscript("88", { query: execSQL });
    assert.equal(calls[0].sql, ROOM_TRANSCRIPT_SQL);
    assert.deepEqual(calls[0].params, [88]);
    assert.match(ROOM_TRANSCRIPT_SQL, /WHERE m\.chat_room_id = \$1/u);
    assert.match(ROOM_TRANSCRIPT_SQL, /m\.content_type/u);
    assert.match(ROOM_TRANSCRIPT_SQL, /ORDER BY m\.created_at ASC, m\.id ASC/u);
});
