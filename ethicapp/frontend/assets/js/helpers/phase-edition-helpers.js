// What the AngularJS design editor does to an `ethicapp-design/v2` document
// (epic #1321, #1329). Phases and items keep their keys when they move and
// when others are added or deleted; a copied phase or item gets new keys.
// References between keys stay valid, as the server requires
// (canonical-schemas/design/README.md, "Keys and references"):
//
// - `prevPhasesResponse` names earlier phases by key: deleting a phase removes
//   its key from the later phases, and moving phases keeps in each phase only
//   the phases that still come before it;
// - `externalServices.contextItemKeys` names items of the same phase
//   (helpers/context-items.js).
//
// Every phase keeps all its settings whatever its mode: an individual phase
// keeps `chat`, `anonymous` and `stdntAmount`, and has no grouping algorithm.
//
// A phase holds at most the limit of items of each type
// (common/modules/item-type-limits.js, #1397): adding or copying an item
// past it is refused, as the server would find the design incomplete.
import { newKey } from "../../../../common/modules/item-keys.js";
import { fitsAnotherItemOfType } from "../../../../common/modules/item-type-limits.js";
import {
    DEFAULT_TEAM_SIZE,
    newPhase,
} from "../../../../common/modules/design-templates/design-v2.template.js";
import {
    SEMANTIC_DIFFERENTIAL_TYPE,
    newSemanticDifferentialItem,
} from "../../../../common/modules/design-templates/sd.template.js";
import { forgetContextItem, remapContextItems, selectNewContextItem } from "./context-items.js";

function phasesOf(design) {
    if (!Array.isArray(design.phases)) {
        design.phases = [];
    }
    return design.phases;
}

function itemsOf(phase) {
    if (!Array.isArray(phase.items)) {
        phase.items = [];
    }
    return phase.items;
}

/** Adds a new phase with no items at the end of the design, and returns it. */
export function addPhase(design) {
    const phase = newPhase();
    phasesOf(design).push(phase);
    return phase;
}

/**
 * Copies the phase at `index` right after it, with a new key for the phase
 * and each of its items. The copy keeps the previous phases of its source,
 * which still come before it, and its context items name the copied items.
 * @returns {object|null} the copy
 */
export function duplicatePhaseAt(design, index) {
    const phases = phasesOf(design);
    const source = phases[index];
    if (!source) {
        return null;
    }
    const copy = structuredClone(source);
    copy.key = newKey();
    const newItemKeys = new Map();
    for (const item of itemsOf(copy)) {
        const key = newKey();
        newItemKeys.set(item.key, key);
        item.key = key;
    }
    remapContextItems(copy, newItemKeys);
    phases.splice(index + 1, 0, copy);
    return copy;
}

/**
 * Deletes the phase at `index` and removes its key from the later phases'
 * previous phases. Nothing else changes.
 * @returns {object|null} the deleted phase
 */
export function removePhaseAt(design, index) {
    const phases = phasesOf(design);
    const [removed] = index >= 0 ? phases.splice(index, 1) : [];
    if (!removed) {
        return null;
    }
    for (const phase of phases.slice(index)) {
        if (Array.isArray(phase.prevPhasesResponse)) {
            phase.prevPhasesResponse = phase.prevPhasesResponse.filter(key => key !== removed.key);
        }
    }
    return removed;
}

/**
 * After phases move, keeps in each phase's previous phases only the keys of
 * phases that come before it, in their order.
 */
export function keepEarlierPreviousPhases(design) {
    const earlier = [];
    for (const phase of phasesOf(design)) {
        const selected = Array.isArray(phase.prevPhasesResponse) ? phase.prevPhasesResponse : [];
        const kept = earlier.filter(key => selected.includes(key));
        if (kept.length !== selected.length || kept.some((key, index) => key !== selected[index])) {
            phase.prevPhasesResponse = kept;
        }
        earlier.push(phase.key);
    }
}

/** Swaps the phase at `fromIndex` with the one at `toIndex`. */
export function movePhase(design, fromIndex, toIndex) {
    const phases = phasesOf(design);
    if (fromIndex === toIndex || !phases[fromIndex] || !phases[toIndex]) {
        return;
    }
    [phases[fromIndex], phases[toIndex]] = [phases[toIndex], phases[fromIndex]];
    keepEarlierPreviousPhases(design);
}

/** Swaps the item at `fromIndex` with the one at `toIndex`. */
export function moveItem(phase, fromIndex, toIndex) {
    const items = itemsOf(phase);
    if (fromIndex === toIndex || !items[fromIndex] || !items[toIndex]) {
        return;
    }
    [items[fromIndex], items[toIndex]] = [items[toIndex], items[fromIndex]];
}

/** The type of the items addItem adds. */
export const NEW_ITEM_TYPE = SEMANTIC_DIFFERENTIAL_TYPE;

/** Whether the phase has room for the question addItem adds. */
export function canAddItem(phase) {
    return fitsAnotherItemOfType(phase, NEW_ITEM_TYPE);
}

/** Whether the phase has room for a copy of its item at `index`. */
export function canDuplicateItemAt(phase, index) {
    const source = itemsOf(phase)[index];
    return Boolean(source) && fitsAnotherItemOfType(phase, source.type);
}

/**
 * Adds a new semantic differential question at the end of the phase, selected
 * as context for the phase's agents, and returns it.
 * @returns {object|null} the question, or null when the phase already holds
 *   the limit of its type
 */
export function addItem(phase) {
    if (!canAddItem(phase)) {
        return null;
    }
    const item = newSemanticDifferentialItem();
    itemsOf(phase).push(item);
    selectNewContextItem(phase, item.key);
    return item;
}

/**
 * Copies the item at `index` right after it, with a new key, selected as
 * context for the phase's agents.
 * @returns {object|null} the copy, or null when there is no such item or the
 *   phase already holds the limit of its type
 */
export function duplicateItemAt(phase, index) {
    if (!canDuplicateItemAt(phase, index)) {
        return null;
    }
    const items = itemsOf(phase);
    const source = items[index];
    const copy = structuredClone(source);
    copy.key = newKey();
    items.splice(index + 1, 0, copy);
    selectNewContextItem(phase, copy.key);
    return copy;
}

/**
 * Deletes the item at `index` and removes its key from the phase's context
 * items. The other items keep their keys.
 * @returns {object|null} the deleted item
 */
export function removeItemAt(phase, index) {
    const [removed] = index >= 0 ? itemsOf(phase).splice(index, 1) : [];
    if (!removed) {
        return null;
    }
    forgetContextItem(phase, removed.key);
    return removed;
}

/**
 * Applies the phase's mode after the designer switches it. An individual
 * phase forms no groups, so it has no grouping algorithm; a team phase waits
 * for the designer to pick one. Every other setting stays, and a missing or
 * invalid team size becomes the default.
 */
export function updatePhaseMode(phase) {
    if (phase.mode !== "team") {
        phase.mode = "individual";
        phase.grouping_algorithm = null;
    }
    if (!Number.isInteger(phase.stdntAmount) || phase.stdntAmount < 1) {
        phase.stdntAmount = DEFAULT_TEAM_SIZE;
    }
    phase.chat = phase.chat !== false;
    phase.anonymous = phase.anonymous !== false;
}

/**
 * The phases the phase at `phaseIndex` may show the responses of: those
 * before it, numbered as the editor numbers them.
 * @returns {Array<{ key: string, number: number }>}
 */
export function previousPhaseChoices(design, phaseIndex) {
    const phases = Array.isArray(design?.phases) ? design.phases : [];
    return phases.slice(0, Math.max(0, phaseIndex))
        .map((phase, index) => ({ key: phase.key, number: index + 1 }));
}

export function isPreviousPhaseSelected(phase, phaseKey) {
    return Array.isArray(phase?.prevPhasesResponse) && phase.prevPhasesResponse.includes(phaseKey);
}

/**
 * Selects or unselects an earlier phase, keeping the previous phases in the
 * design's order.
 */
export function togglePreviousPhase(design, phase, phaseKey) {
    const current = Array.isArray(phase.prevPhasesResponse) ? phase.prevPhasesResponse : [];
    const selected = new Set(current);
    if (selected.has(phaseKey)) {
        selected.delete(phaseKey);
    } else {
        selected.add(phaseKey);
    }
    phase.prevPhasesResponse = phasesOf(design)
        .map(candidate => candidate.key)
        .filter(key => selected.has(key));
}

/**
 * Whether a team phase's group size is missing or not a whole number of at
 * least one: the server would refuse the document.
 */
export function hasInvalidGroupSize(phases) {
    return Array.isArray(phases) && phases.some(phase => phase?.mode === "team"
        && (!Number.isInteger(phase.stdntAmount) || phase.stdntAmount < 1));
}
