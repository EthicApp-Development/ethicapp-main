// The server's errors about a design, placed on the editor's phases and items
// (epic #1321, #1325, #1329). Every error is `{ code, path, phaseKey?,
// itemKey?, ...details }` (backend/helpers/design-validation.js):
//
// - completeness errors, stored with the design on every save and returned by
//   GET /designs/:id as `completenessErrors`: the design is saved, but cannot
//   be launched or analysed until they are fixed;
// - shape errors, in a 400 INVALID_DESIGN_DOCUMENT: the save was refused.
//
// An error goes to the item its `itemKey` names, else to the phase its
// `phaseKey` names. An error without keys falls back to its JSON Pointer
// `path` (`/phases/<n>/items/<m>/...`) on the document as it is now, and
// otherwise belongs to the design. An error that names a phase or an item the
// design no longer has is dropped: what it was about is gone.
//
// Codes come from backend/helpers/design-completeness-rules.js,
// backend/helpers/design-key-rules.js and
// backend/services/item-types/item-type-errors.js. Each maps to a translation
// key; an unknown code gets a generic message. An error at the design's
// `/title` is also listed apart, for the title field. A
// `too-many-items-of-type` error names its type and limit
// (helpers/item-type-limit-messages.js).
import { tooManyItemsMessage } from "../../model/itemTypeLimitMessages.js";

const EMPTY_TEXT_MESSAGES = Object.freeze({
    // The design's title, which launch sends as the session's name.
    title:        "design_error_empty_title",
    instructions: "error_phase_instructions_required",
    q_text:       "edit_error_sd_missing_question_text",
    l_pole:       "edit_error_sd_missing_value_left_pole",
    r_pole:       "edit_error_sd_missing_value_right_pole",
});

const CODE_MESSAGES = Object.freeze({
    "no-phases":                            "error_no_phases_defined",
    "phase-without-items":                  "error_no_items_defined",
    "grouping-algorithm-missing":           "error_must_select_grouping_algorithm",
    "preserve-without-earlier-team-phase":  "error_no_previous_grouping",
    "item-type-unavailable":                "design_error_item_type_unavailable",
    "too-few-points":                       "design_error_too_few_points",
    "minimum-length-without-justification": "design_error_minimum_length_without_justification",
    "minimum-length-too-short":             "edit_error_sd_min_justification_length",
    "too-few-elements":                     "design_error_too_few_elements",
    "unique-key":                           "design_error_unique_key",
    "previous-phase-not-earlier":           "design_error_previous_phase_not_earlier",
    "context-item-not-in-phase":            "design_error_context_item_not_in_phase",
});

const OTHER_MESSAGE = "design_error_other";
const EMPTY_TEXT_MESSAGE = "design_error_empty_text";

const MINIMUMS = Object.freeze({
    "too-few-points":   2,
    "too-few-elements": 2,
});

const NO_ERRORS = Object.freeze([]);

function pathSegments(path) {
    return typeof path === "string" && path.startsWith("/") ? path.slice(1).split("/") : [];
}

function isIndex(segment) {
    return /^(?:0|[1-9][0-9]*)$/u.test(segment ?? "");
}

/**
 * The translation key and parameters of an error's message.
 * @param {{ code: string, path?: string, minimum?: number, type?: string,
 *   limit?: number }} error
 * @returns {{ key: string, params: object }}
 */
export function designErrorMessage(error) {
    const code = error?.code;
    if (code === "empty-text") {
        const field = pathSegments(error.path).at(-1);
        return { key: EMPTY_TEXT_MESSAGES[field] ?? EMPTY_TEXT_MESSAGE, params: {} };
    }
    if (code === "too-many-items-of-type") {
        return tooManyItemsMessage(error);
    }
    const key = CODE_MESSAGES[code] ?? OTHER_MESSAGE;
    if (Object.hasOwn(MINIMUMS, code)) {
        const minimum = Number.isInteger(error.minimum) ? error.minimum : MINIMUMS[code];
        return { key, params: { minimum } };
    }
    return { key, params: {} };
}

function documentIndex(document) {
    const phases = new Map();
    const items = new Map();
    (Array.isArray(document?.phases) ? document.phases : []).forEach((phase, phaseIndex) => {
        phases.set(phase?.key, { phase, number: phaseIndex + 1 });
        (Array.isArray(phase?.items) ? phase.items : []).forEach((item, itemIndex) => {
            items.set(item?.key, { phaseKey: phase?.key, number: itemIndex + 1 });
        });
    });
    return { phases, items };
}

function hasKey(value) {
    return typeof value === "string" && value !== "";
}

// Where the error goes on the document as it is now: `{ phaseKey, itemKey }`,
// `{}` for the design, or null to drop it.
function errorLocation(error, document, index) {
    if (hasKey(error.itemKey)) {
        const item = index.items.get(error.itemKey);
        return item ? { phaseKey: item.phaseKey, itemKey: error.itemKey } : null;
    }
    if (hasKey(error.phaseKey)) {
        return index.phases.has(error.phaseKey) ? { phaseKey: error.phaseKey } : null;
    }
    const [root, phaseIndex, items, itemIndex] = pathSegments(error.path);
    if (root !== "phases" || !isIndex(phaseIndex)) {
        return {};
    }
    const phase = document?.phases?.[Number(phaseIndex)];
    if (!hasKey(phase?.key)) {
        return {};
    }
    const item = items === "items" && isIndex(itemIndex) ? phase.items?.[Number(itemIndex)] : null;
    return hasKey(item?.key) ? { phaseKey: phase.key, itemKey: item.key } : { phaseKey: phase.key };
}

/**
 * The errors placed on the document: those of the design, by phase key and by
 * item key, and a summary in the document's order.
 * @param {Array<object>|null} errors
 * @param {object|null} document - The v2 document as the editor holds it.
 * @returns {{
 *   count: number,
 *   design: Array<{ code: string, key: string, params: object }>,
 *   title: Array<object>,
 *   byPhaseKey: Object<string, Array<object>>,
 *   byItemKey: Object<string, Array<object>>,
 *   phases: Array<{ key: string, number: number, errors: Array<object>,
 *     items: Array<{ key: string, number: number, errors: Array<object> }> }>,
 *   list: Array<{ code: string, key: string, params: object,
 *     phaseNumber: number|null, itemNumber: number|null }>,
 * }}
 */
export function designErrorView(errors, document) {
    const index = documentIndex(document);
    const view = {
        count:      0,
        design:     [],
        title:      [],
        byPhaseKey: {},
        byItemKey:  {},
        phases:     [],
        list:       [],
    };
    const located = [];

    for (const error of Array.isArray(errors) ? errors : []) {
        const location = error && typeof error === "object"
            ? errorLocation(error, document, index)
            : null;
        if (location === null) {
            continue;
        }
        const entry = { code: error.code, ...designErrorMessage(error) };
        if (location.itemKey) {
            (view.byItemKey[location.itemKey] ??= []).push(entry);
        } else if (location.phaseKey) {
            (view.byPhaseKey[location.phaseKey] ??= []).push(entry);
        } else {
            view.design.push(entry);
            if (error.path === "/title") {
                view.title.push(entry);
            }
        }
        located.push({ entry, location });
        view.count += 1;
    }

    // Every error in one list, numbered where it lies now: design errors
    // first, then by phase and item in the document's order.
    const order = location => {
        if (!location.phaseKey) {
            return [0, 0];
        }
        const phaseNumber = index.phases.get(location.phaseKey).number;
        return [phaseNumber, location.itemKey ? index.items.get(location.itemKey).number : 0];
    };
    view.list = located
        .map(({ entry, location }) => {
            const [phaseNumber, itemNumber] = order(location);
            return { ...entry, phaseNumber: phaseNumber || null, itemNumber: itemNumber || null };
        })
        .sort((a, b) => (a.phaseNumber ?? 0) - (b.phaseNumber ?? 0)
            || (a.itemNumber ?? 0) - (b.itemNumber ?? 0));

    for (const [phaseKey, { phase, number }] of index.phases) {
        const items = (Array.isArray(phase?.items) ? phase.items : [])
            .map((item, itemIndex) => ({
                key:    item?.key,
                number: itemIndex + 1,
                errors: view.byItemKey[item?.key] ?? NO_ERRORS,
            }))
            .filter(item => item.errors.length > 0);
        const phaseErrors = view.byPhaseKey[phaseKey] ?? NO_ERRORS;
        if (phaseErrors.length > 0 || items.length > 0) {
            view.phases.push({ key: phaseKey, number, errors: phaseErrors, items });
        }
    }
    return view;
}

/** The view of no errors. */
export function emptyDesignErrorView() {
    return designErrorView([], null);
}

/** The errors placed on a phase, or an empty list (always the same one). */
export function phaseErrorsOf(view, phase) {
    return view?.byPhaseKey?.[phase?.key] ?? NO_ERRORS;
}

/** The errors placed on an item, or an empty list (always the same one). */
export function itemErrorsOf(view, item) {
    return view?.byItemKey?.[item?.key] ?? NO_ERRORS;
}
