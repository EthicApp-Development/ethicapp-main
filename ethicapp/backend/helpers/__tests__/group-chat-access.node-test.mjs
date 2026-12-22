// Group chat access (epic #601, #655) and chat rooms (#1373): the rules of
// the room routes, shared with the composing signal handlers. Read with a
// fake query on every call. Nothing opens a room on demand any more, and a
// chat is named by its room only (#1380).
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { getStatusCode } from "../../../common/modules/session-status.js";
import * as groupChatAccess from "../group-chat-access.js";
import * as chatRooms from "../chat-rooms.js";

const { chatAccessOf } = groupChatAccess;
const {
    CHAT_ROOM_ACCESS_SQL,
    getLatestRoom,
    getOpenRoom,
    getParticipantOpenRoom,
    LATEST_ROOM_SQL,
    OPEN_ROOM_SQL,
    PARTICIPANT_OPEN_ROOM_SQL,
    resolveChatRoomAccess,
    resolveOpenChatRoomContext,
} = chatRooms;

const IN_PROGRESS = getStatusCode("in_progress");

// Group 9 of phase 20, the current phase of session 57 (created by teacher 7),
// with chat; student 44 is a member.
function row(overrides = {}) {
    return {
        group_id:        9,
        phase_id:        20,
        session_id:      57,
        creator:         7,
        current_stage:   20,
        status:          IN_PROGRESS,
        chat:            true,
        is_group_member: true,
        ...overrides,
    };
}

// Room 88 of group 9 in phase 20, open unless overridden.
function roomRow(overrides = {}) {
    return {
        id:         88,
        session_id: 57,
        phase_id:   20,
        group_id:   9,
        opened_at:  new Date("2026-12-21T10:00:00Z"),
        closed_at:  null,
        ...overrides,
    };
}

// A fake query answering each statement from `answers`, keyed by SQL.
function dependencies(answers = {}) {
    const queries = [];
    return {
        queries,
        query: async (request) => {
            queries.push(request);
            const answer = answers[request.sql];
            if (answer === undefined) {
                throw new Error(`Unexpected statement: ${request.sql.slice(0, 60)}`);
            }
            return typeof answer === "function" ? answer(request) : answer;
        },
    };
}

describe("legacy chat access (#1380)", () => {
    it("is gone: no group chat access by group, no room opened on demand", () => {
        for (const name of ["GROUP_CHAT_ACCESS_SQL", "resolveGroupChatAccessContext"]) {
            assert.equal(Object.hasOwn(groupChatAccess, name), false, name);
        }
        for (const name of ["OPEN_ROOM_IF_NONE_SQL", "openRoomIfNone", "resolveGroupPostingRoom"]) {
            assert.equal(Object.hasOwn(chatRooms, name), false, name);
        }
    });
});

describe("chatAccessOf", () => {
    it("lets members and the activity's teacher read, and nobody else", () => {
        const nonMember = chatAccessOf(row({ is_group_member: false }), { userId: 44, role: "A" });
        assert.deepEqual(nonMember, { canRead: false, canPost: false });

        assert.equal(chatAccessOf(row({ is_group_member: false }), { userId: 7, role: "P" }).canPost, true);
        assert.equal(chatAccessOf(row(), { userId: 8, role: "P" }).canRead, false);
        assert.equal(chatAccessOf(row(), { userId: 44, role: "P" }).canRead, false,
            "membership counts for role A only");
        assert.equal(chatAccessOf(row(), { userId: 44, role: "S" }).canRead, false);
    });

    it("lets nobody post when the phase has no chat, is not current or the session is not in progress", () => {
        for (const overrides of [
            { chat: false },
            { current_stage: 21 },
            { status: getStatusCode("finished") },
        ]) {
            const access = chatAccessOf(row(overrides), { userId: 44, role: "A" });
            assert.equal(access.canRead, true);
            assert.equal(access.canPost, false, JSON.stringify(overrides));
        }
    });
});

describe("room lookups", () => {
    it("getOpenRoom reads the open room of a phase and group", async () => {
        const deps = dependencies({ [OPEN_ROOM_SQL]: [roomRow()] });
        const room = await getOpenRoom("20", 9, deps);
        assert.deepEqual(room, {
            id:        88,
            sessionId: 57,
            phaseId:   20,
            groupId:   9,
            openedAt:  new Date("2026-12-21T10:00:00Z"),
            closedAt:  null,
            closed:    false,
        });
        assert.deepEqual(deps.queries[0].sqlParams, [20, 9]);
        assert.match(OPEN_ROOM_SQL, /closed_at IS NULL/u);
    });

    it("getOpenRoom answers null without a room and reads nothing for invalid ids", async () => {
        assert.equal(await getOpenRoom(20, 9, dependencies({ [OPEN_ROOM_SQL]: [] })), null);
        const deps = dependencies();
        assert.equal(await getOpenRoom(0, 9, deps), null);
        assert.equal(await getOpenRoom(20, "x", deps), null);
        assert.equal(deps.queries.length, 0);
    });

    it("getLatestRoom reads the open room first, then the latest closed one", async () => {
        const closedAt = new Date("2026-12-21T11:00:00Z");
        const room = await getLatestRoom(20, 9, dependencies({
            [LATEST_ROOM_SQL]: [roomRow({ closed_at: closedAt })],
        }));
        assert.equal(room.closed, true);
        assert.match(LATEST_ROOM_SQL, /ORDER BY \(r\.closed_at IS NULL\) DESC/u);
    });

    it("getParticipantOpenRoom reads the room of the participant's group", async () => {
        const deps = dependencies({ [PARTICIPANT_OPEN_ROOM_SQL]: [roomRow()] });
        assert.equal((await getParticipantOpenRoom(20, 44, deps)).id, 88);
        assert.deepEqual(deps.queries[0].sqlParams, [20, 44]);
    });
});

describe("resolveChatRoomAccess", () => {
    const access = overrides => ({ [CHAT_ROOM_ACCESS_SQL]: [{ ...roomRow(), ...row(), ...overrides }] });

    it("reads the room with its group's membership and its phase's state", async () => {
        const deps = dependencies(access());
        const context = await resolveChatRoomAccess({ chatRoomId: "88", userId: 44, role: "A" }, deps);
        assert.equal(context.chatRoomId, 88);
        assert.equal(context.sessionId, 57);
        assert.equal(context.phaseId, 20);
        assert.equal(context.groupId, 9);
        assert.equal(context.canRead, true);
        assert.equal(context.canPost, true);
        assert.deepEqual(deps.queries[0].sqlParams, [88, 44]);
    });

    it("keeps a closed room readable and refuses posting in it", async () => {
        const context = await resolveChatRoomAccess({ chatRoomId: 88, userId: 44, role: "A" },
            dependencies(access({ closed_at: new Date() })));
        assert.equal(context.canRead, true);
        assert.equal(context.canPost, false);
    });

    it("refuses a participant of another group, and answers null for an unknown room", async () => {
        const other = await resolveChatRoomAccess({ chatRoomId: 88, userId: 45, role: "A" },
            dependencies(access({ is_group_member: false })));
        assert.equal(other.canRead, false);
        assert.equal(other.canPost, false);

        assert.equal(await resolveChatRoomAccess({ chatRoomId: 88, userId: 44, role: "A" },
            dependencies({ [CHAT_ROOM_ACCESS_SQL]: [] })), null);
        const deps = dependencies();
        assert.equal(await resolveChatRoomAccess({ chatRoomId: "x", userId: 44, role: "A" }, deps), null);
        assert.equal(deps.queries.length, 0);
    });
});

describe("resolveOpenChatRoomContext", () => {
    it("accepts a room the writer may post in now, by its id", async () => {
        const deps = dependencies({ [CHAT_ROOM_ACCESS_SQL]: [{ ...roomRow(), ...row() }] });
        const context = await resolveOpenChatRoomContext({ chatRoomId: 88, userId: 44, role: "A" }, deps);
        assert.equal(context.chatRoomId, 88);
        assert.equal(context.groupId, 9);
    });

    it("refuses a closed room or a phase that accepts no messages", async () => {
        for (const overrides of [{ closed_at: new Date() }, { current_stage: 21 }]) {
            assert.equal(await resolveOpenChatRoomContext({ chatRoomId: 88, userId: 44, role: "A" },
                dependencies({ [CHAT_ROOM_ACCESS_SQL]: [{ ...roomRow(), ...row(), ...overrides }] })), null);
        }
    });

    it("refuses a request that names no room, before any query", async () => {
        const deps = dependencies();
        for (const request of [
            { groupId: 9, phaseId: 20, userId: 44, role: "A" },
            { chatRoomId: null, groupId: 9, phaseId: 20, questionId: 999, userId: 44, role: "A" },
        ]) {
            assert.equal(await resolveOpenChatRoomContext(request, deps), null);
        }
        assert.equal(deps.queries.length, 0);
    });
});
