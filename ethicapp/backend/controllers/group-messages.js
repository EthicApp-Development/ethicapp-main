"use strict";

import express from "express";
import { getActivityDesignByPhaseId } from "../helpers/activity-design.js";
import { dispatchPhaseHook } from "../helpers/external-service-dispatch.js";
import { resolveGroupChatAccessContext } from "../helpers/group-chat-access.js";
import {
    getLatestRoom,
    openRoomIfNone,
    resolveChatRoomAccess,
} from "../helpers/chat-rooms.js";
import { describeError } from "../helpers/log-safety.js";
import { JOB_SOURCE_KIND } from "../services/external-service-jobs.service.js";
import {
    countPhaseMessages,
    getRoomTranscript,
    humanContentTypeRefusal,
    legacyTranscriptRow,
    saveChatMessage,
} from "../helpers/chat-helper.js";
import { responseMessageLocale } from "../helpers/student-response-request.js";
import { studentNotifications, teacherNotifications } from "../config/socket.config.js";
import { requirePhaseOwner } from "../helpers/activity-owner-helper.js";
import { chatTranscriptForStudent, loadGroupMasks } from "../helpers/peer-names.js";

// Group chats (epic #1364, #1373). A group's chat in a phase is the phase's
// room for the group (helpers/chat-rooms.js): one conversation per group,
// whatever the number of items in the phase.
//
// - `GET /chat_rooms/:id/messages` and `POST /chat_rooms/:id/messages` read
//   and write a room by its id.
// - `GET /groups/:group_id/question/:question_id/chat_messages` and
//   `POST /phases/:id/question/:question_id/chat_messages` are the legacy
//   routes of the student app and the dashboard, kept as adapters until
//   #1377 and #1378 move them to the room routes; #1380 removes them. They
//   find the room from the phase and group, ignore the question, and keep
//   their response shapes.
//
// A room or group the requester may not read is answered like an unknown
// one, with 404 (#923, #926); 403 is kept for a chat the requester reads but
// may not write in right now (a closed room, a phase that is not current).
//
// People write plain text (decision of 2026-12-21): a participant's or a
// teacher's message is `text/plain`, and any other `content_type` is refused
// with 400 and a localized message (es_CL or en_US, from Accept-Language).
// Only an external agent's message, published through the external services
// registry, may be `text/markdown`.

const router = express.Router();

function positiveId(value) {
    const id = typeof value === "number" ? value : Number(String(value ?? "").trim());
    return Number.isSafeInteger(id) && id > 0 ? id : null;
}

/**
 * @route GET /phases/:id/message_count
 * @description The number of messages of each author in each room of the
 *     phase, for the activity's teacher.
 * @returns {{ messageCount: Array<{ chatRoomId, phaseId, teamId, userId,
 *     messageCount, questionId }> }} `questionId` is the phase's first
 *     legacy question, which the dashboard joins counts with until #1378.
 */
router.get("/phases/:id/message_count", async (req, res) => {
    const { id } = req.params;

    if (positiveId(id) === null) {
        return res.status(400).json({ error: "Invalid or missing required parameter: id." });
    }

    try {
        // Only the activity's teacher reads its message counts (#910).
        if (!await requirePhaseOwner(req, res, id)) {
            return;
        }
        res.status(200).json({ messageCount: await countPhaseMessages(id) });
    } catch (err) {
        console.error(`Error fetching message counts for phase ${id}:`, describeError(err));
        res.status(500).json({ error: "An internal server error occurred." });
    }
});

// The transcript as the requester may read it: every name for the teacher;
// for a student in an anonymous phase, peers by their masks (#1199).
async function transcriptFor(rows, { groupId, userId, role }) {
    if (role === "P" || rows.length === 0) {
        return rows;
    }
    const { phaseAnonymous, masksByUserId } = await loadGroupMasks(groupId);
    return chatTranscriptForStudent(rows, { viewerId: userId, phaseAnonymous, masksByUserId });
}

function roomSummary(room) {
    return {
        id:       room.id,
        phase_id: room.phaseId,
        group_id: room.groupId,
        closed:   room.closed,
    };
}

/**
 * @route GET /chat_rooms/:id/messages
 * @description A room's messages, oldest first, for a participant of the
 *     room's group or the activity's teacher. A closed room stays readable.
 *     A room the requester may not read is answered with 404, as an unknown
 *     one.
 * @returns {{ chat_room: { id, phase_id, group_id, closed },
 *     chat_messages: Array<{ id, uid, author_role, author_name,
 *     external_service_id, content, content_type, stime, parent_id,
 *     item_instance_id }> }}
 */
router.get("/chat_rooms/:id/messages", async (req, res) => {
    const chatRoomId = positiveId(req.params.id);
    const userId = req.session.uid;
    const role = req.session.role;
    if (chatRoomId === null) {
        return res.status(400).json({ error: "Invalid chat room id." });
    }

    try {
        const access = await resolveChatRoomAccess({ chatRoomId, userId, role });
        // A room the requester may not read is answered as an unknown one.
        if (!access?.canRead) {
            return res.status(404).json({ error: "Chat room not found." });
        }

        const rows = await getRoomTranscript(chatRoomId);
        res.status(200).json({
            chat_room:     roomSummary(access.room),
            chat_messages: await transcriptFor(rows, { groupId: access.groupId, userId, role }),
        });
    } catch (err) {
        console.error("Error fetching chat room messages:", describeError(err));
        res.status(500).json({ error: "Internal server error" });
    }
});

/**
 * @route POST /chat_rooms/:id/messages
 * @description Posts a message to a room: a participant of the room's group
 *     or the activity's teacher, while the room is open and its phase
 *     accepts messages. 404 for a room the requester may not read, as for an
 *     unknown one; 403 for a room they read but may not write in now.
 * @param {Object} body - `content` (required), `parent_id` (a message of the
 *     room), `item_instance_id` (an item of the room's phase) and
 *     `content_type`, which may only be `text/plain`, the default: people
 *     send plain text, and any other value is refused with 400 and the code
 *     `UNSUPPORTED_CONTENT_TYPE`.
 * @returns {{ status: "ok", chat_message: Object }} 201.
 */
router.post("/chat_rooms/:id/messages", async (req, res) => {
    const chatRoomId = positiveId(req.params.id);
    const userId = req.session.uid;
    const role = req.session.role;
    const {
        content,
        parent_id: parentId = null,
        item_instance_id: itemInstanceId = null,
        content_type: contentType,
    } = req.body ?? {};
    if (chatRoomId === null || typeof content !== "string" || !content.trim()) {
        return res.status(400).json({
            error: "Missing required parameters: chat room id or content.",
        });
    }
    // Checked before the room is read, so it tells nothing about the room.
    const refusedType = humanContentTypeRefusal(contentType,
        responseMessageLocale(req.acceptsLanguages()));
    if (refusedType) {
        return res.status(refusedType.status)
            .json({ error: refusedType.error, code: refusedType.code });
    }

    try {
        const access = await resolveChatRoomAccess({ chatRoomId, userId, role });
        // A room the requester may not read is answered as an unknown one.
        if (!access?.canRead) {
            return res.status(404).json({ error: "Chat room not found." });
        }
        if (!access.canPost) {
            return res.status(403).json({
                error: "Access denied or chat is read-only for this room.",
            });
        }

        const posted = await postRoomMessage({
            access,
            userId,
            role,
            content,
            parentId,
            itemInstanceId,
            legacyQuestionId: null,
        });
        if (!posted) {
            return res.status(400).json({ error: "Error saving the chat message" });
        }
        res.status(201).json({
            status:       "ok",
            message:      "Message posted successfully.",
            chat_message: posted,
        });
    } catch (err) {
        console.error("Error posting chat room message:", describeError(err));
        res.status(500).json({ error: "Internal server error" });
    }
});

/**
 * @route GET /groups/:group_id/question/:question_id/chat_messages
 * @deprecated Legacy adapter until #1377 and #1378; #1380 removes it.
 * @description The group's chat in its phase (`teams.stageid`): the phase's
 *     room for the group, or its latest closed room. The question is not
 *     used. A group without a room yet has an empty transcript. A group the
 *     requester may not read is answered with 404, as an unknown one.
 * @returns {{ chat_transcript: Array<{ id, uid, author_role, author_name,
 *     external_service_id, content, stime, parent_id, content_type }>,
 *     chat_room_id: number|null }}
 */
router.get("/groups/:group_id/question/:question_id/chat_messages", async (req, res) => {
    const groupId = positiveId(req.params.group_id);
    const questionId = positiveId(req.params.question_id);
    const userId = req.session.uid;
    const role = req.session.role;

    if (groupId === null || questionId === null) {
        return res.status(400).json({
            error: "Missing required parameters: group_id or question_id.",
        });
    }

    try {
        const access = await resolveGroupChatAccessContext({ groupId, userId, role });
        // A group the requester may not read is answered as an unknown one.
        if (!access?.canRead) {
            return res.status(404).json({
                error: "Group not found or not associated with any phase.",
            });
        }

        const room = await getLatestRoom(access.phaseId, access.groupId);
        const rows = room ? await getRoomTranscript(room.id) : [];
        const transcript = await transcriptFor(rows, { groupId: access.groupId, userId, role });
        res.status(200).json({
            chat_transcript: transcript.map(legacyTranscriptRow),
            chat_room_id:    room?.id ?? null,
        });
    } catch (err) {
        console.error("Error fetching chat transcript:", describeError(err));
        res.status(500).json({ error: "Internal server error" });
    }
});

/**
 * @route POST /phases/:id/question/:question_id/chat_messages
 * @deprecated Legacy adapter until #1377 and #1378; #1380 removes it.
 * @description Posts to the group's room in the phase (`group_id` in the
 *     body), opened if the group never had one. The question is not used
 *     to address the message; the socket notices echo it for the listeners
 *     that still filter by it. 404 for a group the requester may not read,
 *     as for an unknown one; 403 for a chat they read but may not write in.
 *     The message is plain text.
 * @param {Object} body - `content`, `group_id` (required) and `parent_id`.
 * @returns {{ status: "ok", chat_message: Object }} 201.
 */
router.post("/phases/:id/question/:question_id/chat_messages", async (req, res) => {
    const phaseId = positiveId(req.params.id);
    const questionId = positiveId(req.params.question_id);
    const { content, parent_id: parentId = null, group_id: rawGroupId } = req.body ?? {};
    const groupId = positiveId(rawGroupId);
    const userId = req.session.uid;
    const role = req.session.role;

    if (phaseId === null || questionId === null || groupId === null
        || typeof content !== "string" || !content.trim()) {
        return res.status(400).json({
            error: "Missing required parameters: phaseId, questionId, groupId, or content.",
        });
    }

    try {
        const access = await resolveGroupChatAccessContext({ groupId, phaseId, userId, role });
        // A group the requester may not read is answered as an unknown one.
        if (!access?.canRead) {
            return res.status(404).json({ error: "Group not found for this phase." });
        }
        // A group whose room was closed has no open room: its chat is
        // read-only, like a phase that no longer accepts messages.
        const room = access.canPost ? await openRoomIfNone(access.phaseId, access.groupId) : null;
        if (!room) {
            return res.status(403).json({
                error: "Access denied or chat is read-only for this phase.",
            });
        }

        const posted = await postRoomMessage({
            access:           { ...access, chatRoomId: room.id },
            userId,
            role,
            content,
            parentId,
            itemInstanceId:   null,
            legacyQuestionId: questionId,
        });
        if (!posted) {
            return res.status(400).json({ error: "Error saving the chat message" });
        }
        res.status(201).json({
            status:       "ok",
            message:      "Message posted successfully.",
            chat_message: posted,
        });
    } catch (err) {
        console.error("Error posting chat message:", describeError(err));
        res.status(500).json({ error: "Internal server error" });
    }
});

/**
 * Saves a message in the room `access` names, tells the sockets and
 * dispatches `chat-message-received`.
 *
 * @returns {Promise<Object|null>} The message as the response and the
 *     teacher's group socket carry it, or null when it was not saved.
 */
async function postRoomMessage({
    access, userId, role, content, parentId, itemInstanceId, legacyQuestionId,
}) {
    // A person's message: saveChatMessage() stores it as text/plain.
    const savedMessage = await saveChatMessage({
        chatRoomId: access.chatRoomId,
        itemInstanceId,
        userId,
        parentId,
        content,
    });
    if (!savedMessage) {
        return null;
    }

    const notificationPayload = chatNotificationPayload(savedMessage, {
        role,
        phaseId:    access.phaseId,
        groupId:    access.groupId,
        questionId: legacyQuestionId,
    });
    teacherNotifications?.chatMessage(access.sessionId, {
        phaseId:     access.phaseId,
        chatRoomId:  access.chatRoomId,
        questionId:  legacyQuestionId,
        groupId:     access.groupId,
        message:     savedMessage.content,
        contentType: savedMessage.content_type,
    });
    teacherNotifications?.groupChatMessage(access.groupId, notificationPayload);
    studentNotifications?.chatMessage(access.groupId, { chatRoomId: access.chatRoomId });
    dispatchIncomingChatMessageHook({
        sessionId:  access.sessionId,
        phaseId:    access.phaseId,
        // The hook keeps its v1 shape until #1376, which builds it with
        // buildChatMessageReceivedContext(); no legacy question addresses a
        // room's message, so `questionId` is null.
        questionId: null,
        groupId:    access.groupId,
        userId:     Number(userId),
        parentId:   savedMessage.parent_id ?? null,
        content:    savedMessage.content,
        savedMessage,
        notificationPayload,
        // The saved message, recorded on each hook job (#946).
        source:     chatMessageSource(savedMessage),
    });
    return notificationPayload;
}

// The hook's `source` for a saved message: its `chat_messages` row.
export function chatMessageSource(savedMessage) {
    const id = Number(savedMessage?.id);
    return Number.isSafeInteger(id) && id > 0
        ? { kind: JOB_SOURCE_KIND.CHAT_MESSAGE, id }
        : null;
}

// The v1 `designType` the hook still carries until #1376: the activity
// design's `type`, which an `ethicapp-design/v2` document does not have.
async function designTypeOfPhase(phaseId) {
    const located = await getActivityDesignByPhaseId(phaseId);
    return typeof located?.design?.type === "string" ? located.design.type : null;
}

async function dispatchIncomingChatMessageHook(context) {
    try {
        const designType = await designTypeOfPhase(context.phaseId);
        await dispatchPhaseHook("chat-message-received", { ...context, designType });
    } catch (error) {
        console.error("[external-services] Error dispatching incoming chat message hook.",
            describeError(error));
    }
}

/**
 * A saved message as the response and the teacher's group socket
 * (`onGroupChatMessage`) carry it. `questionId` is the question a legacy
 * route named, or null, for the dashboard's listeners until #1378.
 *
 * @param {Object} message - A `chat_messages` row.
 * @param {{ role: string, phaseId: number, groupId: number,
 *     questionId: number|null }} context
 * @returns {Object}
 */
export function chatNotificationPayload(message, { role, phaseId, groupId, questionId = null }) {
    return {
        id:               message.id,
        uid:              message.user_id ?? null,
        author_role:      role,
        chatRoomId:       Number(message.chat_room_id),
        groupId:          Number(groupId),
        phaseId:          Number(phaseId),
        questionId:       questionId ?? null,
        content:          message.content,
        content_type:     message.content_type,
        stime:            message.created_at,
        parent_id:        message.parent_id ?? null,
        item_instance_id: message.item_instance_id ?? null,
    };
}

export default router;
