import {
    CHAT_COMPOSING_PAYLOAD_FIELDS,
    CHAT_COMPOSING_ROOM_PAYLOAD_FIELDS,
    COMPOSING_RATE_WINDOW_MS,
    COMPOSING_SIGNALS_PER_WINDOW,
    isComposingKind,
} from "./composing-signal.js";
import { createSlidingWindowThrottle } from "./sliding-window-throttle.js";

// The parts of receiving a composing signal (epic #601) that do not depend on
// who sends it: the per-socket rate limit, the payload check and the group
// notice. The student socket (#655) and the teacher socket (#1200) share them.

// Each accepted payload shape: its fields, and those that are ids.
const PAYLOAD_SHAPES = Object.freeze([
    { fields: CHAT_COMPOSING_ROOM_PAYLOAD_FIELDS, ids: ["chatRoomId"] },
    { fields: CHAT_COMPOSING_PAYLOAD_FIELDS, ids: ["phaseId", "questionId", "groupId"] },
]);

function isPositiveId(value) {
    return Number.isSafeInteger(value) && value > 0;
}

function isPlainObject(value) {
    if (value === null || typeof value !== "object" || Array.isArray(value)) {
        return false;
    }
    const prototype = Object.getPrototypeOf(value);
    return prototype === Object.prototype || prototype === null;
}

/**
 * The rate limit of one socket's composing signals: at most
 * COMPOSING_SIGNALS_PER_WINDOW within COMPOSING_RATE_WINDOW_MS. Create one per
 * socket; it is dropped with the socket.
 *
 * @param {{ now?: () => number }} [options]
 * @returns {{ tryAcquire: () => boolean }} `tryAcquire()` counts a signal and
 *     tells whether it is within the limit.
 */
export function createComposingRateLimit({ now = () => Date.now() } = {}) {
    const throttle = createSlidingWindowThrottle({
        limit:    COMPOSING_SIGNALS_PER_WINDOW,
        windowMs: COMPOSING_RATE_WINDOW_MS,
        now,
    });
    return {
        tryAcquire: () => throttle.tryAcquire("chatComposing").allowed,
    };
}

function hasExactly(fields, expected) {
    return fields.length === expected.length && fields.every(field => expected.includes(field));
}

/**
 * A `chatComposing` payload as the server accepts it: an object with exactly
 * CHAT_COMPOSING_ROOM_PAYLOAD_FIELDS (`{ chatRoomId, kind }`) or exactly the
 * legacy CHAT_COMPOSING_PAYLOAD_FIELDS (`{ phaseId, questionId, groupId,
 * kind }`), positive integer ids and a known `kind`. Anything else, such as
 * a payload with `content`, `text` or `length`, or one that mixes both
 * shapes, is refused whole.
 *
 * @param {unknown} payload
 * @returns {Readonly<{ chatRoomId: number|null, phaseId: number|null,
 *     questionId: number|null, groupId: number|null,
 *     kind: "composing"|"stopped" }> | null} null for a refused payload. A
 *     room payload has the other ids null, a legacy one `chatRoomId` null.
 */
export function parseChatComposingPayload(payload) {
    if (!isPlainObject(payload)) {
        return null;
    }

    const fields = Object.keys(payload);
    const shape = PAYLOAD_SHAPES.find(candidate => hasExactly(fields, candidate.fields));
    if (!shape || !shape.ids.every(field => isPositiveId(payload[field]))) {
        return null;
    }
    if (!isComposingKind(payload.kind)) {
        return null;
    }

    return Object.freeze({
        chatRoomId: payload.chatRoomId ?? null,
        phaseId:    payload.phaseId ?? null,
        questionId: payload.questionId ?? null,
        groupId:    payload.groupId ?? null,
        kind:       payload.kind,
    });
}

/**
 * The `onChatComposing` notice for a group: the room, the group, the legacy
 * question (null for a signal that named its room) and the kind, with the
 * writer's label (helpers/chat-author-label.js), and nothing else.
 *
 * @param {{ userId: number, role: "A"|"P", name: string|null }} label
 * @param {{ groupId: number, chatRoomId: number, questionId: number|null,
 *     kind: "composing"|"stopped" }} signal
 * @returns {{ groupId: number, chatRoomId: number, questionId: number|null,
 *     userId: number, role: "A"|"P", name: string|null,
 *     kind: "composing"|"stopped" }}
 */
export function chatComposingNotice(label, { groupId, chatRoomId, questionId = null, kind }) {
    return {
        groupId,
        chatRoomId,
        questionId: questionId ?? null,
        userId:     label.userId,
        role:       label.role,
        name:       label.name,
        kind,
    };
}
