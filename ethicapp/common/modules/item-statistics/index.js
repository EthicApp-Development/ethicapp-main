// The response statistics of each item type (#1525, epic #1502), one pure
// module per type, read by the item type registry (backend/services/
// item-types/) and by the teacher dashboards. Each item type epic of #1294
// adds its module here; a type without one has no statistics, and callers
// show their fallback.
import { semanticDifferentialStatistics } from "./semantic-differential.js";

/** The statistics function of each item type, by item type. */
export const ITEM_STATISTICS = Object.freeze({
    "semantic-differential": semanticDifferentialStatistics,
});

/**
 * The statistics function of an item type, `(definition, responses, groups)`
 * (see semantic-differential.js), or null for a type without one.
 * @param {unknown} itemType
 * @returns {Function|null}
 */
export function itemTypeStatistics(itemType) {
    return typeof itemType === "string" && Object.hasOwn(ITEM_STATISTICS, itemType)
        ? ITEM_STATISTICS[itemType]
        : null;
}

export { semanticDifferentialStatistics };
