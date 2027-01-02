// The design-level completeness rules of an `ethicapp-design/v2` document
// (epic #1321, decision B): what a design of the right shape still needs
// before it can be launched or analysed. Each item's own rules (texts,
// scales, justification) are the item type registry's
// (services/item-types/); these rules look at the design around the items.
//
// The rules behind the v1 editor's `valid` flag that still apply to a v2
// document (the editor shows the server's completeness since #1329), and the
// title, which launch needs:
//
// - `empty-text` at `/title`: the design has a title (not only whitespace).
//   Launch sends it as the session's name, and POST /sessions refuses an
//   empty one (#1355);
// - `no-phases`: the design has at least one phase;
// - `phase-without-items`: each phase has at least one item;
// - `empty-text` at a phase's `instructions`: the instructions participants
//   read are written (not only whitespace), in a phase that has instructions.
//   A phase with `hasInstructions: false` (#1491,
//   common/modules/phase-instructions.js) has none, whatever text it keeps;
// - `grouping-algorithm-missing`: a team phase names how its groups form;
// - `preserve-without-earlier-team-phase`: a team phase that preserves groups
//   comes after a team phase that forms them (a team phase with a grouping
//   algorithm), as the editor required.
//
// And two that read the registry's entries:
//
// - `item-type-unavailable`: every item's type is available to launch
//   (decision D). A converted ranking design holds rankable-list items, which
//   are not available until the rankable list epic;
// - `too-many-items-of-type`: no phase holds more items of a type than the
//   type's `maxItemsPerPhase` (epic #1364, decision J; the limits are in
//   common/modules/item-type-limits.js). Reported once per phase and type,
//   at the phase's `items`, in the order each type first appears in the
//   phase. A type the registry does not know has no limit here: it is left
//   to `item-type-unavailable`. A converted v1 design with more than three
//   questions in a phase is saved and stays incomplete until the teacher
//   splits the phase.
//
// Grouping is checked on team phases only, as the v1 editor did: an
// individual phase forms no groups, so its `grouping_algorithm` is never
// read at runtime (helpers/groups-helper.js). Phase durations, modes and
// grouping names are shape, checked by the design v2 schema.
//
// The rules assume a document that matches the design v2 schema. Errors are
// `{ code, path }`, `path` a JSON Pointer (RFC 6901) into the document;
// `item-type-unavailable` adds the item's `type`, and
// `too-many-items-of-type` the `type` and its `limit`.
import { countItemsByType } from "../../common/modules/item-type-limits.js";
import { phaseHasInstructions } from "../../common/modules/phase-instructions.js";
import { COMPLETENESS_ERROR_CODES } from "../services/item-types/index.js";

export const DESIGN_COMPLETENESS_ERROR_CODES = Object.freeze({
    NO_PHASES:                           "no-phases",
    PHASE_WITHOUT_ITEMS:                 "phase-without-items",
    // The registry's code for a text that must be written.
    EMPTY_TEXT:                          COMPLETENESS_ERROR_CODES.EMPTY_TEXT,
    GROUPING_ALGORITHM_MISSING:          "grouping-algorithm-missing",
    PRESERVE_WITHOUT_EARLIER_TEAM_PHASE: "preserve-without-earlier-team-phase",
    ITEM_TYPE_UNAVAILABLE:               "item-type-unavailable",
    TOO_MANY_ITEMS_OF_TYPE:              "too-many-items-of-type",
});

const CODES = DESIGN_COMPLETENESS_ERROR_CODES;

function isBlank(text) {
    return text.trim() === "";
}

function groupingErrors(phase, phasePath, formsGroupsBefore) {
    if (phase.mode !== "team") {
        return [];
    }
    if (phase.grouping_algorithm === null) {
        return [{
            code: CODES.GROUPING_ALGORITHM_MISSING,
            path: `${phasePath}/grouping_algorithm`,
        }];
    }
    if (phase.grouping_algorithm === "preserve" && !formsGroupsBefore) {
        return [{
            code: CODES.PRESERVE_WITHOUT_EARLIER_TEAM_PHASE,
            path: `${phasePath}/grouping_algorithm`,
        }];
    }
    return [];
}

// One error per item type the phase holds more of than its limit.
function itemLimitErrors(phase, phasePath, maxItemsPerPhase) {
    const errors = [];
    for (const [type, count] of countItemsByType(phase)) {
        const limit = maxItemsPerPhase(type);
        if (Number.isInteger(limit) && count > limit) {
            errors.push({
                code: CODES.TOO_MANY_ITEMS_OF_TYPE,
                path: `${phasePath}/items`,
                type,
                limit,
            });
        }
    }
    return errors;
}

/**
 * The design-level completeness errors of a v2 design document of the right
 * shape, in document order.
 * @param {{ title: string, phases: Array<object> }} document
 * @param {{
 *   isAvailable: (type: string) => boolean,
 *   maxItemsPerPhase: (type: string) => number|null,
 * }} options
 *   `isAvailable` says whether launch accepts items of a type, and
 *   `maxItemsPerPhase` the most items of a type a phase may hold (null for a
 *   type without a limit).
 * @returns {Array<{ code: string, path: string, type?: string, limit?: number }>}
 */
export function designCompletenessErrors(document, { isAvailable, maxItemsPerPhase }) {
    const errors = [];
    if (isBlank(document.title)) {
        errors.push({ code: CODES.EMPTY_TEXT, path: "/title" });
    }
    if (document.phases.length === 0) {
        errors.push({ code: CODES.NO_PHASES, path: "/phases" });
        return errors;
    }

    let formsGroupsBefore = false;
    document.phases.forEach((phase, phaseIndex) => {
        const phasePath = `/phases/${phaseIndex}`;
        if (phaseHasInstructions(phase) && isBlank(phase.instructions)) {
            errors.push({ code: CODES.EMPTY_TEXT, path: `${phasePath}/instructions` });
        }
        errors.push(...groupingErrors(phase, phasePath, formsGroupsBefore));
        if (phase.items.length === 0) {
            errors.push({ code: CODES.PHASE_WITHOUT_ITEMS, path: `${phasePath}/items` });
        }
        errors.push(...itemLimitErrors(phase, phasePath, maxItemsPerPhase));
        phase.items.forEach((item, itemIndex) => {
            if (!isAvailable(item.type)) {
                errors.push({
                    code: CODES.ITEM_TYPE_UNAVAILABLE,
                    path: `${phasePath}/items/${itemIndex}/type`,
                    type: item.type,
                });
            }
        });
        if (phase.mode === "team" && phase.grouping_algorithm !== null) {
            formsGroupsBefore = true;
        }
    });
    return errors;
}
