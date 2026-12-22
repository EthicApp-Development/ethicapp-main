// How many items of each type one phase of a design may hold (roadmap #1294,
// decision "Items per phase", 2026-12-21; epic #1364, decision J). A phase
// may mix item types, each up to its limit. A phase over a limit leaves the
// design incomplete (`too-many-items-of-type`, see
// backend/helpers/design-completeness-rules.js): it is saved as a draft and
// cannot be launched. The editor stops offering a type once the phase holds
// its limit.
//
// This module is the only place the limits are written: the item type
// registry's entries read them (backend/services/item-types/), and the
// editor reads them here. Open response and multiple choice add their limit
// (one each) with their own epics. It has no imports, so it runs unchanged
// in Node and in the teacher bundle built by esbuild.

/** The most items of each type a phase may hold, by item type. */
export const ITEM_LIMITS_PER_PHASE = Object.freeze({
    "semantic-differential": 3,
    "rankable-list":         1,
});

/**
 * The most items of `type` a phase may hold, or null for a type without a
 * limit here (an unknown type: whether it may be used at all is the
 * registry's availability, not a limit).
 * @param {unknown} type
 * @returns {number|null}
 */
export function itemLimitPerPhase(type) {
    return typeof type === "string" && Object.hasOwn(ITEM_LIMITS_PER_PHASE, type)
        ? ITEM_LIMITS_PER_PHASE[type]
        : null;
}

function itemsOf(phase) {
    return Array.isArray(phase?.items) ? phase.items : [];
}

/**
 * How many items of each type a phase holds, in the order each type first
 * appears. Items without a string `type` are not counted.
 * @param {{ items?: Array<{ type?: unknown }> }} phase
 * @returns {Map<string, number>}
 */
export function countItemsByType(phase) {
    const counts = new Map();
    for (const item of itemsOf(phase)) {
        if (typeof item?.type === "string") {
            counts.set(item.type, (counts.get(item.type) ?? 0) + 1);
        }
    }
    return counts;
}

/**
 * Whether one more item of `type` fits in the phase: the phase holds fewer
 * than the type's limit, or the type has no limit here.
 * @param {{ items?: Array<{ type?: unknown }> }} phase
 * @param {unknown} type
 * @returns {boolean}
 */
export function fitsAnotherItemOfType(phase, type) {
    const limit = itemLimitPerPhase(type);
    return limit === null || (countItemsByType(phase).get(type) ?? 0) < limit;
}
