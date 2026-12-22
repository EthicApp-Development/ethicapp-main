// The chat routes' refusals (epic #1364, wave 3 review): a room or group the
// requester may not read is answered like an unknown one, with 404 (#923,
// #926), and 403 is kept for a chat they read but may not write in now; and
// people send plain text only (decision of 2026-12-21): any other
// `content_type` is refused with 400 and a localized message, before the room
// is read. PostgreSQL is replaced by a fake pg pool, so nothing here needs a
// database; no refusal reaches the insert.
import assert from "node:assert/strict";
import { after, beforeEach, describe, it } from "node:test";

import groupMessagesRouter from "../group-messages.js";
import { GROUP_CHAT_ACCESS_SQL } from "../../helpers/group-chat-access.js";
import { CHAT_ROOM_ACCESS_SQL } from "../../helpers/chat-rooms.js";
import { INSERT_CHAT_MESSAGE_SQL, ROOM_TRANSCRIPT_SQL } from "../../helpers/chat-helper.js";
import { installFakePgPool, requestRouter } from "./fake-pg-pool.mjs";

const OWNER = Object.freeze({ uid: 5, role: "P" });
const OTHER_TEACHER = Object.freeze({ uid: 6, role: "P" });
const STUDENT = Object.freeze({ uid: 9, role: "A" });
const OUTSIDER = Object.freeze({ uid: 11, role: "A" });

const SESSION_ID = 10;
const CURRENT_PHASE_ID = 100;
const EARLIER_PHASE_ID = 90;
const UNKNOWN_ROOM_ID = 999999;
const UNKNOWN_GROUP_ID = 9999;
const QUESTION_ID = 1;

// Groups by id: the phase and the members. The student is in group 31 of
// the current phase and was in group 33 of an earlier phase; the outsider is
// in group 32. Each group's room is the group's id plus 1000.
const GROUPS = new Map([
    [31, { phaseId: CURRENT_PHASE_ID, members: [STUDENT.uid] }],
    [32, { phaseId: CURRENT_PHASE_ID, members: [OUTSIDER.uid] }],
    [33, { phaseId: EARLIER_PHASE_ID, members: [STUDENT.uid] }],
]);
const OWN_ROOM_ID = 1031;
const EARLIER_ROOM_ID = 1033;

function accessRow(groupId, userId) {
    const group = GROUPS.get(groupId);
    return {
        session_id:      SESSION_ID,
        phase_id:        group.phaseId,
        group_id:        groupId,
        creator:         OWNER.uid,
        current_stage:   CURRENT_PHASE_ID,
        status:          2,
        chat:            true,
        is_group_member: group.members.includes(userId),
    };
}

function rowsFor(sql, params = []) {
    const [first, second, third] = params.map(Number);
    if (sql === CHAT_ROOM_ACCESS_SQL) {
        const groupId = first - 1000;
        return GROUPS.has(groupId)
            ? [{ id: first, opened_at: null, closed_at: null, ...accessRow(groupId, second) }]
            : [];
    }
    if (sql === GROUP_CHAT_ACCESS_SQL) {
        const group = GROUPS.get(first);
        if (!group || (params[1] !== null && second !== group.phaseId)) {
            return [];
        }
        return [accessRow(first, third)];
    }
    if (sql === ROOM_TRANSCRIPT_SQL) {
        return [];
    }
    return [];
}

const db = installFakePgPool(rowsFor);

after(() => {
    db.restore();
});

beforeEach(() => {
    db.reset();
});

function noInsert() {
    assert.ok(!db.queries.some(({ sql }) => sql === INSERT_CHAT_MESSAGE_SQL), "nothing is inserted");
}

const readRoom = (session, roomId) => requestRouter(groupMessagesRouter, {
    path: `/chat_rooms/${roomId}/messages`,
    session,
});
const postRoom = (session, roomId, body, headers = {}) => requestRouter(groupMessagesRouter, {
    method: "POST",
    path:   `/chat_rooms/${roomId}/messages`,
    body,
    session,
    headers,
});
const legacyRead = (session, groupId) => requestRouter(groupMessagesRouter, {
    path: `/groups/${groupId}/question/${QUESTION_ID}/chat_messages`,
    session,
});
const legacyPost = (session, groupId, phaseId = CURRENT_PHASE_ID, extraBody = {}, headers = {}) =>
    requestRouter(groupMessagesRouter, {
        method: "POST",
        path:   `/phases/${phaseId}/question/${QUESTION_ID}/chat_messages`,
        body:   { group_id: groupId, content: "Hello", ...extraBody },
        session,
        headers,
    });

describe("the room routes hide the rooms the requester may not read", () => {
    it("reads a room for its group's member and the activity's teacher", async () => {
        for (const reader of [STUDENT, OWNER]) {
            assert.equal((await readRoom(reader, OWN_ROOM_ID)).status, 200);
        }
    });

    it("answers another group's member and another teacher as for an unknown room", async () => {
        const unknown = await readRoom(STUDENT, UNKNOWN_ROOM_ID);
        assert.deepEqual(unknown, { status: 404, body: { error: "Chat room not found." } });

        for (const requester of [OUTSIDER, OTHER_TEACHER]) {
            assert.deepEqual(await readRoom(requester, OWN_ROOM_ID), unknown);
            assert.deepEqual(await postRoom(requester, OWN_ROOM_ID, { content: "Intruder" }), unknown);
        }
        assert.deepEqual(await postRoom(STUDENT, UNKNOWN_ROOM_ID, { content: "Nobody" }), unknown);
        noInsert();
    });

    it("keeps 403 for a room the requester reads but may not write in now", async () => {
        assert.equal((await readRoom(STUDENT, EARLIER_ROOM_ID)).status, 200);

        const posted = await postRoom(STUDENT, EARLIER_ROOM_ID, { content: "Too late" });
        assert.equal(posted.status, 403);
        noInsert();
    });
});

describe("the legacy group chat routes hide the groups the requester may not read", () => {
    it("answers another group's member and another teacher as for an unknown group", async () => {
        const unknownRead = await legacyRead(STUDENT, UNKNOWN_GROUP_ID);
        assert.equal(unknownRead.status, 404);
        const unknownPost = await legacyPost(STUDENT, UNKNOWN_GROUP_ID);
        assert.equal(unknownPost.status, 404);

        for (const requester of [OUTSIDER, OTHER_TEACHER]) {
            assert.deepEqual(await legacyRead(requester, 31), unknownRead);
            assert.deepEqual(await legacyPost(requester, 31), unknownPost);
        }
        noInsert();
    });

    it("keeps 403 for a group chat the requester reads but may not write in now", async () => {
        assert.equal((await legacyRead(STUDENT, 33)).status, 200);
        assert.equal((await legacyPost(STUDENT, 33, EARLIER_PHASE_ID)).status, 403);
        noInsert();
    });
});

describe("people send plain text only", () => {
    it("refuses text/markdown from a participant and from the teacher, before reading the room", async () => {
        for (const author of [STUDENT, OWNER]) {
            db.reset();
            const posted = await postRoom(author, OWN_ROOM_ID,
                { content: "**Bold**", content_type: "text/markdown" });
            assert.deepEqual(posted, {
                status: 400,
                body:   { error: "Chat messages can only be plain text.", code: "UNSUPPORTED_CONTENT_TYPE" },
            });
            assert.equal(db.queries.length, 0);
        }
    });

    it("answers in Spanish for a Spanish request, and refuses any other type the same way", async () => {
        const spanish = await postRoom(STUDENT, OWN_ROOM_ID,
            { content: "**Negrita**", content_type: "text/markdown" },
            { "Accept-Language": "es-CL,es;q=0.9,en;q=0.8" });
        assert.equal(spanish.status, 400);
        assert.equal(spanish.body.error, "Los mensajes del chat solo pueden ser texto plano.");

        // The refusal is the same for a room the requester may not read.
        const html = await postRoom(OUTSIDER, OWN_ROOM_ID, { content: "<b>x</b>", content_type: "text/html" });
        assert.equal(html.status, 400);
        assert.equal(html.body.code, "UNSUPPORTED_CONTENT_TYPE");
        noInsert();
    });

    it("refuses text/markdown on the legacy POST route too, localized, before reading the group", async () => {
        for (const author of [STUDENT, OWNER]) {
            db.reset();
            const posted = await legacyPost(author, 31, CURRENT_PHASE_ID, { content_type: "text/markdown" });
            assert.deepEqual(posted, {
                status: 400,
                body:   { error: "Chat messages can only be plain text.", code: "UNSUPPORTED_CONTENT_TYPE" },
            });
            assert.equal(db.queries.length, 0);
        }

        const spanish = await legacyPost(STUDENT, 31, CURRENT_PHASE_ID, { content_type: "text/markdown" },
            { "Accept-Language": "es-CL,es;q=0.9" });
        assert.equal(spanish.status, 400);
        assert.equal(spanish.body.error, "Los mensajes del chat solo pueden ser texto plano.");

        // The same for a group the requester may not read.
        const outsider = await legacyPost(OUTSIDER, 31, CURRENT_PHASE_ID, { content_type: "text/html" });
        assert.equal(outsider.status, 400);
        assert.equal(outsider.body.code, "UNSUPPORTED_CONTENT_TYPE");
        noInsert();
    });
});
