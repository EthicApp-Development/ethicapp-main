// The endpoints of a group's chat in a phase (#1531, epic #1502), over the
// teacher app's API client (src/api/apiClient.js): what the AngularJS
// TeacherGroupChatService and ActivityStateService.getGroupResponses read
// and post. A group has one chat room per phase (#1373); the messages are
// read as the shared helper reads them (helpers/group-chat-messages.js).
import {
  TEACHER_MESSAGE_CONTENT_TYPE,
  normalizeChatMessage
} from '@ethicapp/teacher-helpers/group-chat-messages.js';
import { teacherApi } from '../../api/teacherApi.js';

function positiveId(value) {
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : null;
}

/**
 * @param {{ get: Function, post: Function }} api - An API client
 *     (createApiClient), such as the page's `teacherApi`.
 */
export function createGroupChatApi(api) {
  return {
    /**
     * The group's chat room in the phase as the server names it (GET
     * /groups/:group_id/responses), for a room opened after the descriptor
     * was read; null when it names none.
     */
    async chatRoomId(groupId, phaseId) {
      const body = await api.get(`/groups/${Number(groupId)}/responses?phase_id=${Number(phaseId)}`);
      return positiveId(body?.chatRoomId);
    },

    /** A room's messages, oldest first, without empty ones. */
    async messages(chatRoomId) {
      const body = await api.get(`/chat_rooms/${Number(chatRoomId)}/messages`);
      const transcript = Array.isArray(body?.chat_messages) ? body.chat_messages : [];
      return transcript.map(normalizeChatMessage).filter((message) => message.content.length > 0);
    },

    /** Posts the teacher's message, as plain text; the message as saved. */
    async send({ chatRoomId, content, parentId = null }) {
      const body = await api.post(`/chat_rooms/${Number(chatRoomId)}/messages`, {
        content,
        parent_id: parentId,
        content_type: TEACHER_MESSAGE_CONTENT_TYPE
      });
      return normalizeChatMessage(body?.chat_message);
    }
  };
}

export const groupChatApi = createGroupChatApi(teacherApi);
