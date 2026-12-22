// What the design editor says about the limit of items per phase by type
// (#1397, epic #1364, decision J; the limits are in
// common/modules/item-type-limits.js):
//
// - the server's `too-many-items-of-type` completeness error, `{ code, path,
//   type, limit }`, which names the type and its limit;
// - the note beside "Add question" and "Duplicate" once a phase holds the
//   limit of a type, and the editor stops offering it.
//
// Each type has its own translation keys, so the message can name it; a type
// without its own keys gets a message that names only the limit.
import { itemLimitPerPhase } from "../../../../common/modules/item-type-limits.js";

const TOO_MANY_ITEMS_MESSAGES = Object.freeze({
    "semantic-differential": "design_error_too_many_semantic_differentials",
    "rankable-list":         "design_error_too_many_rankable_lists",
});
const TOO_MANY_ITEMS_MESSAGE = "design_error_too_many_items_of_type";

// Only types the editor can add or copy need a note.
const LIMIT_REACHED_NOTES = Object.freeze({
    "semantic-differential": "design_item_limit_semantic_differential",
});
const LIMIT_REACHED_NOTE = "design_item_limit_reached";

function ownValue(map, type) {
    return typeof type === "string" && Object.hasOwn(map, type) ? map[type] : null;
}

/**
 * The translation key and parameters of a `too-many-items-of-type` error.
 * `limit` is the error's, or the shared module's for its type when the error
 * has none.
 * @param {{ type?: string, limit?: number }} error
 * @returns {{ key: string, params: { limit: number|null } }}
 */
export function tooManyItemsMessage(error) {
    const limit = Number.isInteger(error?.limit) ? error.limit : itemLimitPerPhase(error?.type);
    return {
        key:    ownValue(TOO_MANY_ITEMS_MESSAGES, error?.type) ?? TOO_MANY_ITEMS_MESSAGE,
        params: { limit },
    };
}

/**
 * The note shown once a phase holds the limit of `type`, or null for a type
 * without a limit.
 * @param {string} type
 * @returns {{ key: string, params: { limit: number } }|null}
 */
export function itemLimitReachedNote(type) {
    const limit = itemLimitPerPhase(type);
    if (limit === null) {
        return null;
    }
    return { key: ownValue(LIMIT_REACHED_NOTES, type) ?? LIMIT_REACHED_NOTE, params: { limit } };
}
