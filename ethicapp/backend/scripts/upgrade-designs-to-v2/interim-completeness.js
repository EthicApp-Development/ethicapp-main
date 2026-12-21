// The completeness of a v2 design as the cutover script reports it on `main`
// (epic #1321, sub-issue #1327), until design validation on save (#1325)
// brings `validateDesign`. At the cutover release the script switches to
// `validateDesign`, whose completeness also covers the key rules, and writes
// the stored completeness columns that #1325 adds.
//
// Until then a design is incomplete when:
//
// - it has no phase (`no-phases`, at `/phases`);
// - a phase has no item (`phase-without-items`, at `/phases/<n>/items`);
// - an item's type is not available to the editor and launch
//   (`item-type-unavailable`, at `/phases/<n>/items/<m>/type`), as converted
//   ranking designs are (decision D);
// - an item breaks its type's completeness rules (the registry's
//   COMPLETENESS_ERROR_CODES, at the item's path).
//
// It runs only on a document with no shape errors, so it can rely on the v2
// shape. Paths are JSON Pointers into the v2 document.
import { getItemTypeRegistry } from "../../services/item-types/index.js";
import { pointer } from "../../services/design-upgrade/upgrade-warnings.js";

export const INTERIM_COMPLETENESS_CODES = Object.freeze({
    NO_PHASES:             "no-phases",
    PHASE_WITHOUT_ITEMS:   "phase-without-items",
    ITEM_TYPE_UNAVAILABLE: "item-type-unavailable",
});

// The registry writes item paths as dot-separated segments.
function itemPointer(prefix, dotPath) {
    return pointer([...prefix, ...(dotPath === "" ? [] : dotPath.split("."))]);
}

/**
 * @param {object} document A v2 design document with no shape errors.
 * @param {{ registry?: { validateItemDefinition: Function } }} [options]
 *   `registry` defaults to the item type registry over
 *   `canonical-schemas/items/`.
 * @returns {Array<{ code: string, path: string }>} Empty when the design is
 *   complete.
 */
export function computeInterimCompleteness(document, { registry = getItemTypeRegistry() } = {}) {
    const errors = [];
    if (document.phases.length === 0) {
        errors.push({ code: INTERIM_COMPLETENESS_CODES.NO_PHASES, path: "/phases" });
    }
    document.phases.forEach((phase, phaseIndex) => {
        if (phase.items.length === 0) {
            errors.push({
                code: INTERIM_COMPLETENESS_CODES.PHASE_WITHOUT_ITEMS,
                path: pointer(["phases", phaseIndex, "items"]),
            });
        }
        phase.items.forEach((item, itemIndex) => {
            const prefix = ["phases", phaseIndex, "items", itemIndex];
            const result = registry.validateItemDefinition(item);
            if (!result.available) {
                errors.push({
                    code: INTERIM_COMPLETENESS_CODES.ITEM_TYPE_UNAVAILABLE,
                    path: pointer([...prefix, "type"]),
                });
            }
            for (const error of result.completenessErrors) {
                errors.push({ code: error.code, path: itemPointer(prefix, error.path) });
            }
        });
    });
    return errors;
}
