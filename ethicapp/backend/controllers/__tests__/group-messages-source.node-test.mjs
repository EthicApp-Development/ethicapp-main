// saveChatMessage() returns the inserted `chat_messages` row (#1373), or
// false when the room refused it. The response and the teacher's group
// socket carry the message with its room and content type. The
// chat-message-received hook's v2 context, whose `source` names the saved
// message (#946, #1376), is tested with its builder
// (helpers/__tests__/hook-dispatch-contexts.node-test.mjs).
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { chatNotificationPayload } from "../group-messages.js";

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

    it("carries the room, the group, the phase and the content type, and no question", () => {
        assert.deepEqual(chatNotificationPayload(message, { role: "A", phaseId: 20, groupId: 9 }), {
            id:               77,
            uid:              9,
            author_role:      "A",
            chatRoomId:       88,
            groupId:          9,
            phaseId:          20,
            content:          "Hello",
            content_type:     "text/plain",
            stime:            "2026-12-21T10:00:00.000Z",
            parent_id:        null,
            item_instance_id: null,
        });
    });

    it("never carries a question, even when one is passed (#1380)", () => {
        assert.equal(Object.hasOwn(chatNotificationPayload(message,
            { role: "P", phaseId: 20, groupId: 9, questionId: 30 }), "questionId"), false);
    });
});
