// What the teacher may correct in a running activity from the dashboard
// (epic #1414, #1423), and which request a correction takes.
//
// The item type registry on the server decides (backend/services/item-types/,
// each type's `corrections`): a correction that changes only an item's text
// fields is a text correction, answered with a new revision and no restart;
// any other change of the definition is structural. This module mirrors those
// rules for the dialog, so it can say before sending whether a correction
// restarts the phase; the server classifies again and refuses a mismatch
// (STRUCTURAL_CHANGE, RESTART_REQUIRED), which the dialog then follows.
//
// Values compare as JSON stores them (backend correction-values.js): key
// order does not matter, a property holding `undefined` is a missing one, and
// a missing field equals its default (a missing content type is text/plain).
//
// Plain ES module with no AngularJS.

import {
    MIN_JUSTIFICATION_LENGTH,
    SEMANTIC_DIFFERENTIAL_TYPE,
} from "../../../../common/modules/design-templates/sd.template.js";

/** The scale a semantic differential's `points` may take, as the design editor offers. */
export const SCALE_POINTS = Object.freeze({ MIN: 2, MAX: 10 });

const TEXT_PLAIN = "text/plain";
const TEXT_MARKDOWN = "text/markdown";

/**
 * The correction rules of each item type the dashboard can correct, as the
 * server's registry declares them (SEMANTIC_DIFFERENTIAL_CORRECTIONS):
 * `textFields` may change without a restart; every other definition field is
 * structural. `defaults` stand for missing fields.
 */
export const ITEM_CORRECTION_RULES = Object.freeze({
    [SEMANTIC_DIFFERENTIAL_TYPE]: Object.freeze({
        textFields: Object.freeze(["q_text", "l_pole", "r_pole"]),
        defaults:   Object.freeze({ q_text_content_type: TEXT_PLAIN }),
    }),
});

/** Where a phase stands for a correction. */
export const PHASE_STATUS = Object.freeze({
    FINISHED: "finished",
    CURRENT:  "current",
    PENDING:  "pending",
});

/** The request a correction takes (see correctionPlan). */
export const CORRECTION_ACTIONS = Object.freeze({
    NONE:          "none",
    TEXT_INSTANCE: "text-instance",
    TEXT_SNAPSHOT: "text-snapshot",
    STRUCTURAL:    "structural",
    REFUSED:       "refused",
});

function isPlainObject(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
}

function definedKeys(object) {
    return Object.keys(object).filter(key => object[key] !== undefined);
}

/**
 * Whether two JSON-like values are the same, as the server compares them.
 * @param {unknown} left
 * @param {unknown} right
 * @returns {boolean}
 */
export function sameValue(left, right) {
    if (Object.is(left, right)) {
        return true;
    }
    if (Array.isArray(left) || Array.isArray(right)) {
        return Array.isArray(left) && Array.isArray(right) && left.length === right.length
            && left.every((value, index) => sameValue(value, right[index]));
    }
    if (isPlainObject(left) && isPlainObject(right)) {
        const leftKeys = definedKeys(left);
        const rightKeys = definedKeys(right);
        return leftKeys.length === rightKeys.length
            && leftKeys.every(key => Object.hasOwn(right, key) && sameValue(left[key], right[key]));
    }
    return false;
}

/**
 * The correction rules of an item type, or null for a type the dashboard
 * cannot correct (an unknown type, or one without a view yet).
 * @param {unknown} itemType
 */
export function correctionRules(itemType) {
    return typeof itemType === "string" && Object.hasOwn(ITEM_CORRECTION_RULES, itemType)
        ? ITEM_CORRECTION_RULES[itemType]
        : null;
}

/** Whether the dashboard can correct an item of this type. */
export function isCorrectableType(itemType) {
    return correctionRules(itemType) !== null;
}

function valueOf(object, field, defaults) {
    const value = object?.[field];
    return value === undefined && Object.hasOwn(defaults, field) ? defaults[field] : value;
}

/**
 * The top-level definition fields whose values differ, sorted by name.
 * @param {object} before
 * @param {object} after
 * @param {Readonly<Record<string, unknown>>} [defaults]
 * @returns {string[]}
 */
export function changedDefinitionFields(before, after, defaults = {}) {
    const fields = new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})]);
    return [...fields]
        .filter(field => !sameValue(valueOf(before, field, defaults),
            valueOf(after, field, defaults)))
        .sort();
}

/**
 * How a corrected definition differs from the item's: `kind` is "none",
 * "text" (only text fields changed) or "structural", with the changed fields
 * split by rule. An item type without rules is always structural once it
 * changes.
 *
 * @param {string} itemType
 * @param {object} before The item's definition.
 * @param {object} after The corrected definition.
 * @returns {{ kind: "none"|"text"|"structural", changedFields: string[],
 *   textFields: string[], structuralFields: string[] }}
 */
export function classifyDefinitionChange(itemType, before, after) {
    const rules = correctionRules(itemType);
    const changedFields = changedDefinitionFields(before, after, rules?.defaults ?? {});
    const textFields = changedFields.filter(field => rules?.textFields.includes(field));
    const structuralFields = changedFields.filter(field => !textFields.includes(field));
    let kind = "none";
    if (structuralFields.length > 0) {
        kind = "structural";
    } else if (textFields.length > 0) {
        kind = "text";
    }
    return { kind, changedFields, textFields, structuralFields };
}

function phaseNumberOf(value) {
    const number = Number(value);
    return Number.isInteger(number) && number > 0 ? number : null;
}

/**
 * Whether the activity still takes corrections: not finished and not
 * archived (the server answers ACTIVITY_FINISHED or ACTIVITY_ARCHIVED).
 * @param {{ status?: string, archived?: boolean }|null} descriptor
 */
export function activityTakesCorrections(descriptor) {
    return Boolean(descriptor) && descriptor.status !== "finished" && descriptor.archived !== true;
}

/**
 * Where design phase `phaseNumber` stands: finished (an earlier started
 * phase, or any started phase of a finished activity), current (the phase in
 * progress) or pending (not started yet).
 * @param {number} phaseNumber From 1.
 * @param {{ status?: string, currentPhase?: { number: number }|null }|null} descriptor
 * @returns {"finished"|"current"|"pending"}
 */
export function phaseCorrectionStatus(phaseNumber, descriptor) {
    const number = phaseNumberOf(phaseNumber);
    const current = phaseNumberOf(descriptor?.currentPhase?.number);
    if (number === null || current === null || number > current) {
        return PHASE_STATUS.PENDING;
    }
    // A finished activity has no phase in progress.
    return number === current && descriptor?.status !== "finished"
        ? PHASE_STATUS.CURRENT
        : PHASE_STATUS.FINISHED;
}

/**
 * Whether a phase's structure may still change: the phase in progress (with
 * a restart) or a later one. A finished phase only takes text corrections.
 */
export function structureEditable(phaseStatus) {
    return phaseStatus === PHASE_STATUS.CURRENT || phaseStatus === PHASE_STATUS.PENDING;
}

/**
 * The request a correction takes:
 * - none: nothing changed;
 * - text-instance: a text correction of a started phase's item instance
 *   (PATCH /activities/:sid/items/:item_instance_id), with a new revision;
 * - text-snapshot: a text correction of a phase not started yet
 *   (PATCH .../phases/:phase_id/items/:item_key), in the snapshot only;
 * - structural: the phase's whole item list
 *   (PUT .../phases/:phase_id/items), with `restart` true for the phase in
 *   progress, which the teacher must confirm first;
 * - refused: a structural correction of a finished phase.
 *
 * @param {{ phaseStatus: string, kind: string }} correction
 * @returns {{ action: string, restart: boolean }}
 */
export function correctionPlan({ phaseStatus, kind }) {
    if (kind === "text") {
        return {
            action: phaseStatus === PHASE_STATUS.PENDING
                ? CORRECTION_ACTIONS.TEXT_SNAPSHOT
                : CORRECTION_ACTIONS.TEXT_INSTANCE,
            restart: false,
        };
    }
    if (kind === "structural") {
        if (!structureEditable(phaseStatus)) {
            return { action: CORRECTION_ACTIONS.REFUSED, restart: false };
        }
        return {
            action:  CORRECTION_ACTIONS.STRUCTURAL,
            restart: phaseStatus === PHASE_STATUS.CURRENT,
        };
    }
    return { action: CORRECTION_ACTIONS.NONE, restart: false };
}

/**
 * How the dialog edits a text: with the rich text editor for Markdown, or as
 * plain text. The rich text editor reports every change as Markdown, and a
 * change of content type is structural, so a plain text stays plain.
 * @param {unknown} contentType
 * @returns {"markdown"|"plain"}
 */
export function textEditorKind(contentType) {
    return contentType === TEXT_MARKDOWN ? "markdown" : "plain";
}

/**
 * A semantic differential definition with its justification settings made
 * consistent, as the design editor keeps them: without a justification
 * there is no minimum length; with one, a minimum that is turned on starts
 * at MIN_JUSTIFICATION_LENGTH words, and one that is off is 0. Returns a
 * copy; the other fields are kept.
 * @param {object} definition
 * @returns {object}
 */
export function normalizeJustification(definition) {
    const normalized = { ...(definition ?? {}) };
    if (!normalized.just_required) {
        normalized.justification_minimum_length_required = false;
        normalized.min_just_length = 0;
        return normalized;
    }
    if (!normalized.justification_minimum_length_required) {
        normalized.min_just_length = 0;
    } else if (!(Number.isInteger(normalized.min_just_length)
        && normalized.min_just_length >= MIN_JUSTIFICATION_LENGTH)) {
        normalized.min_just_length = MIN_JUSTIFICATION_LENGTH;
    }
    return normalized;
}

/**
 * A phase's items in the snapshot's form (`{ key, type, definitionSchema,
 * definition }`), copied, with item `itemKey`'s definition replaced: the
 * body of a structural correction of one item.
 * @param {Array<Object>} snapshotItems
 * @param {string} itemKey
 * @param {object} definition
 * @returns {Array<Object>}
 */
export function itemsWithDefinition(snapshotItems, itemKey, definition) {
    return (Array.isArray(snapshotItems) ? snapshotItems : []).map(item => (
        item?.key === itemKey
            ? { ...structuredClone(item), definition: structuredClone(definition) }
            : structuredClone(item)
    ));
}
