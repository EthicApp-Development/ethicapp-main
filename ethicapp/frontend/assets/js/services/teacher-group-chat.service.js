// The teacher's side of a group's chat in a phase (#1378, epic #1364): one
// chat room per group and phase (#1373). It reads and posts through the room
// routes, `GET` and `POST /chat_rooms/:id/messages`, and follows the room's
// new messages on the teacher socket's `onGroupChatMessage`, which goes to
// the group's socket room; the messages of another room are left out.
//
// People write plain text (decision I of epic #1364): the teacher's
// messages go out as `text/plain`. An AI agent's message may be
// `text/markdown`, which `contentType` tells.

export const TEACHER_MESSAGE_CONTENT_TYPE = "text/plain";

function positiveId(value) {
    const id = Number(value);
    return Number.isInteger(id) && id > 0 ? id : null;
}

/**
 * A message of a room's transcript, of the post's answer or of the socket,
 * as the chat shows it.
 * @param {Object} message
 * @returns {{ id: number, uid: number|null, authorRole: string|null,
 *     authorName: string, content: string, contentType: string, stime: string|null,
 *     parentId: number|null, chatRoomId: number|null, groupId: number|null,
 *     phaseId: number|null }}
 */
export function normalizeChatMessage(message) {
    const id = Number(message?.id);
    const uid = Number(message?.uid ?? message?.user_id);
    const parentId = Number(message?.parent_id ?? message?.parentId);
    const contentType = message?.content_type ?? message?.contentType;

    return {
        id:          Number.isInteger(id) ? id : Date.now() + Math.random(),
        uid:         Number.isInteger(uid) ? uid : null,
        authorRole:  message?.author_role || message?.authorRole || null,
        authorName:  message?.author_name || message?.authorName || "",
        content:     typeof message?.content === "string" ? message.content.trim() : "",
        contentType: typeof contentType === "string" && contentType !== ""
            ? contentType
            : TEACHER_MESSAGE_CONTENT_TYPE,
        stime:      message?.stime || message?.created_at || message?.createdAt || null,
        parentId:   Number.isInteger(parentId) ? parentId : null,
        chatRoomId: positiveId(message?.chatRoomId ?? message?.chat_room_id),
        groupId:    positiveId(message?.groupId ?? message?.group_id),
        phaseId:    positiveId(message?.phaseId ?? message?.phase_id),
    };
}

/**
 * Whether the chat renders a message as Markdown: only an AI agent's
 * `text/markdown` message. Participants' and teachers' messages are plain
 * text, whatever they hold.
 * @param {{ authorRole?: string|null, contentType?: string }} message
 */
export function rendersAsMarkdown(message) {
    return message?.authorRole === "external_service" && message?.contentType === "text/markdown";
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
