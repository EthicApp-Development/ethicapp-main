/**
 * Classifies a correction of one phase of an activity's design snapshot
 * (epic #1414): the phase as the snapshot holds it (`before`) against the
 * phase the teacher wants (`after`), both phases of an `ethicapp-design/v2`
 * document. A pure module: it reads no database and validates no design.
 * Whether the corrected phase is a valid, complete phase is for design
 * validation (`helpers/design-validation.js`, `phaseDesignProblem`).
 *
 * The rules:
 *
 * - `instructions`, `instructionsContentType` and `hasInstructions` are text
 *   (a missing content type means text/plain and a missing `hasInstructions`
 *   means true, #1491, so writing either out is no change). Turning a phase's
 *   instructions on or off is then a text correction; whether the phase
 *   stays complete, with written instructions when they are on, is for
 *   design validation;
 * - items match by key. A matched item whose definition changed is classified
 *   by its type in the item type registry (`classifyDefinitionChange`), so it
 *   is text or structural;
 * - adding, removing or reordering items is structural;
 * - refused: a matched item whose type or definition schema changed, an item
 *   that kept its content at the same position under a new key (keys are the
 *   identity responses and analyses follow, so a new key is not a
 *   correction), a phase key that changed, and every other phase setting
 *   (mode, team size, grouping, chat, anonymity, previous phases' responses,
 *   AI services, duration), which epic #1414 leaves out of scope;
 * - the AI services' context items (`externalServices.contextItemKeys`) are
 *   compared on both sides with only the keys of the corrected phase's
 *   items (#1420, wave 3 contract 12): a removed item's key may be dropped,
 *   since design validation refuses a key that names no item of its phase,
 *   while naming an added item, or any other change of the list, stays a
 *   refused setting. The services' context changes only when the teacher
 *   edits it, which is out of scope.
 *
 * The phase is `refused` when anything is refused, else `structural` when any
 * item change is structural, else `text` when any text changed, else `none`.
 */
import { CORRECTION_ERROR_CODES, ItemTypeRuntimeError, getItemTypeRegistry } from
    "../item-types/index.js";
import { changedFields, isPlainObject, sameValue } from "../item-types/correction-values.js";
import { phaseHasInstructions } from "../../../common/modules/phase-instructions.js";

/** The phase fields a teacher may correct without restarting the phase. */
export const PHASE_TEXT_FIELDS = Object.freeze([
    "instructions",
    "instructionsContentType",
    "hasInstructions",
]);

const PHASE_DEFAULTS = Object.freeze({ instructionsContentType: "text/plain", hasInstructions: true });

/**
 * A phase's instructions as an instructions correction records them before
 * and after it, and as carrying it to the design compares them: a missing
 * text is empty, a missing content type is text/plain, and a missing
 * `hasInstructions` is true (#1491).
 * @param {Object} phase
 * @returns {{ instructions: string, instructionsContentType: string,
 *     hasInstructions: boolean }}
 */
export function phaseInstructionsOf(phase) {
    return {
        instructions:            typeof phase?.instructions === "string" ? phase.instructions : "",
        instructionsContentType: phase?.instructionsContentType ?? PHASE_DEFAULTS.instructionsContentType,
        hasInstructions:         phaseHasInstructions(phase),
    };
}

const ITEM_FIELDS = new Set(["key", "type", "definitionSchema", "definition"]);

/**
 * Machine codes of the refusals, `{ code, path, ...details }`. Paths name the
 * value in the corrected phase, such as `mode` or `items.1.type`; a problem of
 * the phase being corrected is reported under `before`, such as
 * `before.items.0`. The registry's codes (`unknown-type`, `unavailable-type`,
 * `corrections-not-accepted`, `invalid-definition`) come through at the
 * item's path.
 */
export const PHASE_CORRECTION_ERROR_CODES = Object.freeze({
    // A phase is not an object, or its items are not an array.
    INVALID_PHASE:              "invalid-phase",
    // An item is not an object with a string key.
    INVALID_ITEM:               "invalid-item",
    // Two items of one phase share a key.
    DUPLICATE_ITEM_KEY:         "duplicate-item-key",
    // The phase's key changed (detail: `expected`).
    PHASE_KEY_CHANGED:          "phase-key-changed",
    // A phase setting other than the instructions changed.
    SETTING_NOT_CORRECTABLE:    "phase-setting-not-correctable",
    // A field of an item other than its key, type, definition schema and
    // definition changed.
    ITEM_FIELD_NOT_CORRECTABLE: "item-field-not-correctable",
    // A matched item's type changed (detail: `expected`).
    ITEM_TYPE_CHANGED:          CORRECTION_ERROR_CODES.ITEM_TYPE_CHANGED,
    // A matched item's definition schema changed (detail: `expected`).
    DEFINITION_SCHEMA_CHANGED:  CORRECTION_ERROR_CODES.DEFINITION_SCHEMA_CHANGED,
    // The item at this position kept its type and definition under a new key
    // (detail: `expected`, the old key).
    ITEM_KEY_CHANGED:           CORRECTION_ERROR_CODES.ITEM_KEY_CHANGED,
});

const CODES = PHASE_CORRECTION_ERROR_CODES;

// The refusals that make the phases unreadable: not objects, items that are
// not an array, items without a string key, or repeated keys.
function readabilityRefusals(phase, prefix) {
    const at = path => [prefix, path].filter(Boolean).join(".");
    if (!isPlainObject(phase) || !Array.isArray(phase.items)) {
        return [{ code: CODES.INVALID_PHASE, path: prefix }];
    }
    const refusals = [];
    const seen = new Set();
    phase.items.forEach((item, index) => {
        if (!isPlainObject(item) || typeof item.key !== "string") {
            refusals.push({ code: CODES.INVALID_ITEM, path: at(`items.${index}`) });
        } else if (seen.has(item.key)) {
            refusals.push({ code: CODES.DUPLICATE_ITEM_KEY, path: at(`items.${index}.key`) });
        } else {
            seen.add(item.key);
        }
    });
    return refusals;
}

// The registry's error paths name its arguments; here they name the item.
const REGISTRY_PATHS = Object.freeze({
    itemType: "type",
    before:   "definition",
    after:    "definition",
});

// A matched item: its refusals, or its change from the registry.
function compareMatchedItem(before, after, path, registry) {
    const refusals = [];
    for (const field of new Set([...Object.keys(before), ...Object.keys(after)])) {
        if (!ITEM_FIELDS.has(field) && !sameValue(before[field], after[field])) {
            refusals.push({ code: CODES.ITEM_FIELD_NOT_CORRECTABLE, path: `${path}.${field}` });
        }
    }
    if (after.type !== before.type) {
        refusals.push({
            code:     CODES.ITEM_TYPE_CHANGED,
            path:     `${path}.type`,
            expected: before.type,
        });
    }
    if (after.definitionSchema !== before.definitionSchema) {
        refusals.push({
            code:     CODES.DEFINITION_SCHEMA_CHANGED,
            path:     `${path}.definitionSchema`,
            expected: before.definitionSchema,
        });
    }
    if (refusals.length > 0 || sameValue(before.definition, after.definition)) {
        return { refusals, change: null };
    }
    try {
        const change = registry.classifyDefinitionChange(
            before.type,
            before.definition,
            after.definition,
        );
        return { refusals, change: change.kind === "none" ? null : change };
    } catch (error) {
        if (!(error instanceof ItemTypeRuntimeError)) {
            throw error;
        }
        return {
            refusals: error.errors.map(({ path: registryPath, ...rest }) => ({
                ...rest,
                path: `${path}.${REGISTRY_PATHS[registryPath] ?? registryPath}`,
            })),
            change: null,
        };
    }
}

// The same item under a new key at the same position: neither key is on the
// other side, and the type, schema and definition are the same.
function rekeyedPositions(beforeItems, afterItems, beforeKeys, afterKeys) {
    const positions = [];
    const length = Math.min(beforeItems.length, afterItems.length);
    for (let index = 0; index < length; index += 1) {
        const before = beforeItems[index];
        const after = afterItems[index];
        if (
            !afterKeys.has(before.key)
            && !beforeKeys.has(after.key)
            && before.type === after.type
            && before.definitionSchema === after.definitionSchema
            && sameValue(before.definition, after.definition)
        ) {
            positions.push(index);
        }
    }
    return positions;
}

function compareItems(beforeItems, afterItems, registry) {
    const beforeByKey = new Map(beforeItems.map(item => [item.key, item]));
    const afterKeys = new Set(afterItems.map(item => item.key));
    const refusals = [];
    const changed = [];

    const beforeKeys = new Set(beforeByKey.keys());
    const rekeyed = rekeyedPositions(beforeItems, afterItems, beforeKeys, afterKeys);
    const rekeyedBefore = new Set(rekeyed.map(index => beforeItems[index].key));
    const rekeyedAfter = new Set(rekeyed.map(index => afterItems[index].key));
    for (const index of rekeyed) {
        refusals.push({
            code:     CODES.ITEM_KEY_CHANGED,
            path:     `items.${index}.key`,
            expected: beforeItems[index].key,
        });
    }

    afterItems.forEach((after, index) => {
        const before = beforeByKey.get(after.key);
        if (!before) {
            return;
        }
        const result = compareMatchedItem(before, after, `items.${index}`, registry);
        refusals.push(...result.refusals);
        if (result.change) {
            changed.push({ key: after.key, ...result.change });
        }
    });

    const added = afterItems
        .map(item => item.key)
        .filter(key => !beforeByKey.has(key) && !rekeyedAfter.has(key));
    const removed = beforeItems
        .map(item => item.key)
        .filter(key => !afterKeys.has(key) && !rekeyedBefore.has(key));
    const keptOrderBefore = beforeItems.map(item => item.key).filter(key => afterKeys.has(key));
    const keptOrderAfter = afterItems.map(item => item.key).filter(key => beforeByKey.has(key));
    const reordered = !sameValue(keptOrderBefore, keptOrderAfter);

    return { refusals, items: { added, removed, reordered, changed } };
}

// The phase with its services' context item keys restricted to `itemKeys`,
// in their order; the phase itself when it names none.
function withContextItemKeysIn(phase, itemKeys) {
    const services = phase.externalServices;
    if (!isPlainObject(services) || !Array.isArray(services.contextItemKeys)) {
        return phase;
    }
    return {
        ...phase,
        externalServices: {
            ...services,
            contextItemKeys: services.contextItemKeys.filter(key => itemKeys.has(key)),
        },
    };
}

function emptyItems() {
    return { added: [], removed: [], reordered: false, changed: [] };
}

/**
 * Classifies a correction of a snapshot phase.
 * @param {object} before the phase as the activity's design snapshot holds it
 * @param {object} after the corrected phase
 * @param {object} [options]
 * @param {{ classifyDefinitionChange: Function }} [options.registry] the item
 *   type registry, the default one when omitted
 * @returns {{
 *   kind: "none"|"text"|"structural"|"refused",
 *   changedFields: string[],
 *   refusedFields: string[],
 *   refusals: Array<{code: string, path: string}>,
 *   items: {
 *     added: string[],
 *     removed: string[],
 *     reordered: boolean,
 *     changed: Array<{ key: string, kind: "text"|"structural", changedFields: string[] }>,
 *   },
 * }} `changedFields` lists the phase fields that differ, sorted, with
 *   `items` when any item was added, removed, reordered, rekeyed or changed;
 *   `refusedFields` the phase settings out of scope among them; `items.added`
 *   and `items.removed` list keys in their phase's order, and `items.changed`
 *   the matched items whose definition changed, in the corrected order.
 */
export function classifyPhaseChange(before, after, { registry = getItemTypeRegistry() } = {}) {
    const unreadable = [
        ...readabilityRefusals(before, "before"),
        ...readabilityRefusals(after, ""),
    ];
    if (unreadable.length > 0) {
        return {
            kind:          "refused",
            changedFields: [],
            refusedFields: [],
            refusals:      unreadable,
            items:         emptyItems(),
        };
    }

    const { refusals: itemRefusals, items } = compareItems(before.items, after.items, registry);
    const itemsChanged = itemRefusals.length > 0
        || items.added.length > 0
        || items.removed.length > 0
        || items.reordered
        || items.changed.length > 0;
    const correctedKeys = new Set(after.items.map(item => item.key));
    const phaseFields = changedFields(
        withContextItemKeysIn(before, correctedKeys),
        withContextItemKeysIn(after, correctedKeys),
        PHASE_DEFAULTS,
    ).filter(field => field !== "items");
    const refusedFields = phaseFields
        .filter(field => field !== "key" && !PHASE_TEXT_FIELDS.includes(field));
    const refusals = [
        ...(phaseFields.includes("key")
            ? [{ code: CODES.PHASE_KEY_CHANGED, path: "key", expected: before.key }]
            : []),
        ...refusedFields.map(field => ({ code: CODES.SETTING_NOT_CORRECTABLE, path: field })),
        ...itemRefusals,
    ];
    const changed = [...phaseFields, ...(itemsChanged ? ["items"] : [])].sort();

    let kind = "none";
    if (refusals.length > 0) {
        kind = "refused";
    } else if (
        items.added.length > 0
        || items.removed.length > 0
        || items.reordered
        || items.changed.some(item => item.kind === "structural")
    ) {
        kind = "structural";
    } else if (changed.length > 0) {
        kind = "text";
    }
    return { kind, changedFields: changed, refusedFields, refusals, items };
}
