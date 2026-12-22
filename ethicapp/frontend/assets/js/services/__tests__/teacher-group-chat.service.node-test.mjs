// The teacher's group chat by chat room (#1378, epic #1364): it reads and
// posts through /chat_rooms/:id/messages, posts plain text, and follows only
// its room's messages on the group's socket room.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
    TeacherGroupChatService,
    normalizeChatMessage,
    rendersAsMarkdown,
} from "../teacher-group-chat.service.js";

function fakeSocket() {
    const calls = [];
    let next = null;
    return {
        calls,
        joinGroupChat:  groupId => calls.push(["join", groupId]),
        leaveGroupChat: groupId => calls.push(["leave", groupId]),
        fromEvent(name) {
            calls.push(["listen", name]);
            return {
                subscribe(observer) {
                    next = observer.next;
                    return { unsubscribe: () => calls.push(["unsubscribe", name]) };
                },
            };
        },
        fire: message => next(message),
    };
}

function fakeHttp(answers = {}) {
    const requests = [];
    return {
        requests,
        get: async (url) => {
            requests.push(["GET", url]);
            return { data: answers[url] };
        },
        post: async (url, body) => {
            requests.push(["POST", url, body]);
            return { data: answers[url] };
        },
    };
}

describe("TeacherGroupChatService (#1378)", () => {
    it("reads a room's transcript, without empty messages", async () => {
        const $http = fakeHttp({
            "/chat_rooms/88/messages": {
                chat_room:     { id: 88, phase_id: 41, group_id: 7, closed: false },
                chat_messages: [
                    { id: 1, uid: 5, author_role: "A", author_name: "Ana", content: " Hola ",
                        content_type: "text/plain", stime: "t1", parent_id: null, item_instance_id: null },
                    { id: 2, uid: null, author_role: "external_service", author_name: "Tutor",
                        content: "**Ojo**", content_type: "text/markdown", stime: "t2", parent_id: 1 },
                    { id: 3, uid: 5, author_role: "A", content: "  " },
                ],
            },
        });
        const service = TeacherGroupChatService($http, fakeSocket());
        const messages = await service.loadMessages(88);

        assert.deepEqual($http.requests, [["GET", "/chat_rooms/88/messages"]]);
        assert.deepEqual(messages.map(message => [message.id, message.content, message.contentType,
            message.parentId]), [[1, "Hola", "text/plain", null], [2, "**Ojo**", "text/markdown", 1]]);
        assert.equal(rendersAsMarkdown(messages[1]), true);
        assert.equal(rendersAsMarkdown(messages[0]), false);
    });

    it("posts the teacher's message to the room as plain text", async () => {
        const $http = fakeHttp({
            "/chat_rooms/88/messages": {
                status:       "ok",
                chat_message: { id: 9, uid: 50, author_role: "P", chatRoomId: 88, groupId: 7,
                    phaseId: 41, content: "Bien", content_type: "text/plain", stime: "t" },
            },
        });
        const service = TeacherGroupChatService($http, fakeSocket());
        const sent = await service.sendMessage({ chatRoomId: 88, content: "Bien", parentId: 1 });

        assert.deepEqual($http.requests, [["POST", "/chat_rooms/88/messages",
            { content: "Bien", parent_id: 1, content_type: "text/plain" }]]);
        assert.deepEqual([sent.id, sent.chatRoomId, sent.groupId, sent.phaseId], [9, 88, 7, 41]);
    });

    it("follows only its room's messages on the group's socket room", () => {
        const socket = fakeSocket();
        const service = TeacherGroupChatService(fakeHttp(), socket);
        const received = [];
        const stop = service.subscribeToRoom({ groupId: 7, chatRoomId: 88 }, message =>
            received.push(message.id));

        socket.fire({ id: 1, chatRoomId: 88, groupId: 7, questionId: null, content: "a" });
        socket.fire({ id: 2, chatRoomId: 89, groupId: 7, content: "b" });
        // A legacy payload without its room is left out, whatever its question.
        socket.fire({ id: 3, groupId: 7, questionId: 90, content: "c" });
        stop();

        assert.deepEqual(received, [1]);
        assert.deepEqual(socket.calls, [
            ["join", 7], ["listen", "onGroupChatMessage"], ["unsubscribe", "onGroupChatMessage"],
            ["leave", 7],
        ]);
    });

    it("reads no legacy id of a message", () => {
        const message = normalizeChatMessage({ id: 4, did: 90, tmid: 7, stageid: 41, questionId: 90 });
        assert.deepEqual([message.chatRoomId, message.groupId, message.phaseId], [null, null, null]);
        assert.equal("questionId" in message, false);
    });
});
