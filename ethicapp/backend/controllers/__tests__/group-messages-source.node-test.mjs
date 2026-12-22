// The chat-message-received hook names the saved message as its `source`, so
// each of its jobs records the message it processed (#946, epic #620).
// saveChatMessage() returns the inserted `chat_messages` row (#1373), or
// false when the room refused it. The response and the teacher's group
// socket carry the message with its room and content type.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { chatMessageSource, chatNotificationPayload } from "../group-messages.js";

describe("chatMessageSource", () => {
    it("names the saved message by its id", () => {
        assert.deepEqual(chatMessageSource({ id: 77, user_id: 9, content: "Hello" }),
            { kind: "chat_message", id: 77 });
        assert.deepEqual(chatMessageSource({ id: "78" }), { kind: "chat_message", id: 78 });
    });

    it("names no source when the saved message has no usable id", () => {
        for (const savedMessage of [true, false, null, undefined, {}, { id: 0 }, { id: "x" }]) {
            assert.equal(chatMessageSource(savedMessage), null);
        }
    });
});

describe("chatNotificationPayload", () => {
    const message = Object.freeze({
        id:                         77,
        chat_room_id:               88,
        item_instance_id:           null,
        user_id:                    9,
        external_agent_id:          null,
        external_service_result_id: null,
        parent_id:                  null,
        content:                    "Hello",
        content_type:               "text/plain",
        created_at:                 "2026-12-21T10:00:00.000Z",
    });

    it("carries the room, the group, the phase and the content type", () => {
        assert.deepEqual(chatNotificationPayload(message, { role: "A", phaseId: 20, groupId: 9 }), {
            id:               77,
            uid:              9,
            author_role:      "A",
            chatRoomId:       88,
            groupId:          9,
            phaseId:          20,
            questionId:       null,
            content:          "Hello",
            content_type:     "text/plain",
            stime:            "2026-12-21T10:00:00.000Z",
            parent_id:        null,
            item_instance_id: null,
        });
    });

    it("echoes the question a legacy route named", () => {
        assert.equal(chatNotificationPayload(message,
            { role: "P", phaseId: 20, groupId: 9, questionId: 30 }).questionId, 30);
    });
});
