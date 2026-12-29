// The teacher's side of a group's chat in a phase (#1378, epic #1364): one
// chat room per group and phase (#1373). It reads and posts through the room
// routes, `GET` and `POST /chat_rooms/:id/messages`, and follows the room's
// new messages on the teacher socket's `onGroupChatMessage`, which goes to
// the group's socket room; the messages of another room are left out.
//
// How a message reads and the content type the teacher sends live in
// helpers/group-chat-messages.js, which the React dashboard reuses (#1531).

import {
    TEACHER_MESSAGE_CONTENT_TYPE,
    normalizeChatMessage,
    rendersAsMarkdown,
} from "../helpers/group-chat-messages.js";

export { TEACHER_MESSAGE_CONTENT_TYPE, normalizeChatMessage, rendersAsMarkdown };

function positiveId(value) {
    const id = Number(value);
    return Number.isInteger(id) && id > 0 ? id : null;
}

let TeacherGroupChatService = function($http, TeacherSocketService) {
    const service = {
        normalizeMessage: normalizeChatMessage,

        /**
         * A room's messages, oldest first, without empty ones.
         * @param {number} chatRoomId
         */
        loadMessages: async function(chatRoomId) {
            const response = await $http.get(`/chat_rooms/${chatRoomId}/messages`);
            const transcript = Array.isArray(response?.data?.chat_messages)
                ? response.data.chat_messages
                : [];

            return transcript
                .map(normalizeChatMessage)
                .filter((message) => message.content.length > 0);
        },

        /**
         * Posts the teacher's message, as plain text, to a room.
         * @param {{ chatRoomId: number, content: string, parentId?: number|null }} message
         */
        sendMessage: async function({ chatRoomId, content, parentId = null }) {
            const response = await $http.post(`/chat_rooms/${chatRoomId}/messages`, {
                content,
                parent_id:    parentId,
                content_type: TEACHER_MESSAGE_CONTENT_TYPE,
            });

            return normalizeChatMessage(response?.data?.chat_message);
        },

        /**
         * Follows a room's new messages. The socket room is the group's; a
         * message of any other chat room is left out.
         * @param {{ groupId: number, chatRoomId: number }} target
         * @param {(message: Object) => void} onMessage
         * @returns {() => void} Stops following it.
         */
        subscribeToRoom: function({ groupId, chatRoomId }, onMessage) {
            TeacherSocketService.joinGroupChat(groupId);
            const subscription = TeacherSocketService.fromEvent("onGroupChatMessage").subscribe({
                next: (message) => {
                    const normalizedMessage = normalizeChatMessage(message);
                    if (normalizedMessage.chatRoomId !== positiveId(chatRoomId)) {
                        return;
                    }

                    onMessage(normalizedMessage);
                },
                error: (error) => {
                    console.error(`Websocket error for teacher chat room ${chatRoomId}:`, error);
                },
            });

            return function unsubscribe() {
                subscription.unsubscribe();
                TeacherSocketService.leaveGroupChat(groupId);
            };
        },
    };

    return service;
};

export { TeacherGroupChatService };
