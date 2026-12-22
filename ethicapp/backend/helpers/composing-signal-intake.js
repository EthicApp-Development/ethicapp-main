import {
    CHAT_COMPOSING_ROOM_PAYLOAD_FIELDS,
    COMPOSING_RATE_WINDOW_MS,
    COMPOSING_SIGNALS_PER_WINDOW,
    isComposingKind,
} from "./composing-signal.js";
import { createSlidingWindowThrottle } from "./sliding-window-throttle.js";

// The parts of receiving a composing signal (epic #601) that do not depend on
// who sends it: the per-socket rate limit, the payload check and the group
// notice. The student socket (#655) and the teacher socket (#1200) share them.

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
 * CHAT_COMPOSING_ROOM_PAYLOAD_FIELDS (`{ chatRoomId, kind }`), a positive
 * integer room id and a known `kind`. Anything else, such as a payload with
 * `content`, `text` or `length`, or the former `{ phaseId, questionId,
 * groupId, kind }`, is refused whole.
 *
 * @param {unknown} payload
 * @returns {Readonly<{ chatRoomId: number, kind: "composing"|"stopped" }> | null}
 *     null for a refused payload.
 */
export function parseChatComposingPayload(payload) {
    if (!isPlainObject(payload)) {
        return null;
    }
    if (!hasExactly(Object.keys(payload), CHAT_COMPOSING_ROOM_PAYLOAD_FIELDS)
        || !isPositiveId(payload.chatRoomId)
        || !isComposingKind(payload.kind)) {
        return null;
    }
    return Object.freeze({
        chatRoomId: payload.chatRoomId,
        kind:       payload.kind,
    });
}

/**
 * The `onChatComposing` notice for a group: the room, the group and the
 * kind, with the writer's label (helpers/chat-author-label.js), and nothing
 * else.
 *
 * @param {{ userId: number, role: "A"|"P", name: string|null }} label
 * @param {{ groupId: number, chatRoomId: number,
 *     kind: "composing"|"stopped" }} signal
 * @returns {{ groupId: number, chatRoomId: number,
 *     userId: number, role: "A"|"P", name: string|null,
 *     kind: "composing"|"stopped" }}
 */
export function chatComposingNotice(label, { groupId, chatRoomId, kind }) {
    return {
        groupId,
        chatRoomId,
        userId:     label.userId,
        role:       label.role,
        name:       label.name,
        kind,
    };
}
