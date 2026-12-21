// Whether a design can be opened in the editor and launched (epic #1321,
// decision D, #1331): a design is available when every item type it uses is
// available in the item type registry (services/item-types/). A converted
// ranking design holds rankable-list items, which are not available until the
// rankable list epic, so it stays in the teacher's library, marked "not
// available yet": it can be duplicated, archived and deleted, but not edited
// or launched.
//
// Availability is read from the stored document, so the designs list, the
// design detail and launch agree. It is not completeness: an unavailable
// design is also incomplete (the `item-type-unavailable` completeness error),
// but launch refuses it first with its own code, so the teacher gets the
// specific reason. Saving still accepts unavailable types (decision B).
import { DESIGN_V2_SCHEMA_VERSION } from "../services/design-upgrade/design-v2-contract.js";
import { getItemTypeRegistry } from "../services/item-types/index.js";

/** The refusal code of a launch with a design that is not available. */
export const ITEM_TYPE_NOT_AVAILABLE_CODE = "ITEM_TYPE_NOT_AVAILABLE";

const NOT_AVAILABLE_MESSAGE =
    "This design uses an item type that is not available yet and cannot be launched.";

function isPlainObject(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
}

function arrayOrEmpty(value) {
    return Array.isArray(value) ? value : [];
}

/**
 * The item types of a v2 design document that are not available, each once,
 * in document order. An item without a type, or with a type the registry does
 * not know, counts under its `type` value as given (null when missing).
 * @param {unknown} document
 * @param {{ registry?: { isAvailable: (type: unknown) => boolean } }} [options]
 *   `registry` is the item type registry (default: the one over
 *   `canonical-schemas/items/`).
 * @returns {Array<string|null>|null} null when the document is not an
 *   `ethicapp-design/v2` document, such as a v1 design the cutover has not
 *   converted yet.
 */
export function unavailableItemTypes(document, { registry } = {}) {
    if (!isPlainObject(document) || document.schemaVersion !== DESIGN_V2_SCHEMA_VERSION) {
        return null;
    }
    // The default registry reads its schemas on first use, so it is not
    // built for a document that is not v2.
    const { isAvailable } = registry ?? getItemTypeRegistry();
    const types = new Set();
    for (const phase of arrayOrEmpty(document.phases)) {
        for (const item of arrayOrEmpty(phase?.items)) {
            const type = typeof item?.type === "string" ? item.type : null;
            if (!isAvailable(type)) {
                types.add(type);
            }
        }
    }
    return [...types];
}

/**
 * Whether the design can be edited and launched: true when every item type it
 * uses is available, a design without items included (it is only
 * incomplete); false when some is not; null when the document is not a v2
 * document.
 * @param {unknown} document
 * @param {object} [options] as for unavailableItemTypes
 * @returns {boolean|null}
 */
export function isDesignAvailable(document, options) {
    const types = unavailableItemTypes(document, options);
    return types === null ? null : types.length === 0;
}

/**
 * The 409 answer of a launch with a design that is not available.
 * @param {Array<string|null>} itemTypes from unavailableItemTypes
 * @returns {{ status: number, body: object }}
 */
export function itemTypeNotAvailableRefusal(itemTypes) {
    return {
        status: 409,
        body:   {
            error: NOT_AVAILABLE_MESSAGE,
            code:  ITEM_TYPE_NOT_AVAILABLE_CODE,
            itemTypes,
        },
    };
}
