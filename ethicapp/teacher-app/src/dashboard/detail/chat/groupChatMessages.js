// The messages of a group's chat in a phase as the teacher's dashboard shows
// them (#1378, epic #1364): one chat room per group and phase (#1373). Plain
// functions with no AngularJS, shared by `TeacherGroupChatService` and the
// React dashboard of #904 (ethicapp/teacher-app/src/dashboard/detail/).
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
