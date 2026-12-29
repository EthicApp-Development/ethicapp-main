// What the correction and restart dialogs of the dashboard say about the
// server's answers (epic #1414, #1423, wave 4 contract 26).
//
// - A refusal: each route-level code of the correction routes
//   (controllers/activities/corrections.js), of the restart route
//   (controllers/activities/phase-start.js) and of contract 19 has its own
//   message; an unknown code, a failed request and a server error get a
//   generic one. The item-level codes of INVALID_CORRECTION's `errors[]`
//   (kebab-case) are listed with the design editor's messages.
// - The carry to the library design (`design` in a 200 answer, with
//   `applyToDesign`): what was applied, what was skipped and why, or why the
//   design was left as it is. `design-changed` links to the design editor,
//   since the teacher must correct the design by hand.
//
// Plain ES module with no AngularJS.

import { designErrorMessage } from "@ethicapp/teacher-helpers/design-error-view.js";
import {
    CORRECTION_ACTIONS,
    PHASE_STATUS,
    structureEditable,
} from "@ethicapp/teacher-helpers/item-corrections.js";
import { toPlainText } from "@ethicapp/teacher-helpers/rich-text.js";

/** The steps of a correction dialog: editing, confirming a restart, the result. */
export const DIALOG_STEPS = Object.freeze({
    EDIT:            "edit",
    CONFIRM_RESTART: "confirm-restart",
    RESULT:          "result",
});

/** The message of each route-level code. */
export const CORRECTION_ERROR_KEYS = Object.freeze({
    INVALID_REQUEST:       "corrections_error_invalid_request",
    ACTIVITY_NOT_FOUND:    "corrections_error_activity_not_found",
    PHASE_NOT_FOUND:       "corrections_error_phase_not_found",
    ITEM_NOT_FOUND:        "corrections_error_item_not_found",
    ACTIVITY_FINISHED:     "corrections_error_activity_finished",
    ACTIVITY_ARCHIVED:     "corrections_error_activity_archived",
    ITEM_SUPERSEDED:       "corrections_error_item_superseded",
    PHASE_FINISHED:        "corrections_error_phase_finished",
    PHASE_STARTED:         "corrections_error_phase_started",
    INVALID_CORRECTION:    "corrections_error_invalid_correction",
    STRUCTURAL_CHANGE:     "corrections_error_structural_change",
    INVALID_CONTENT_TYPE:  "corrections_error_invalid_content_type",
    RESTART_REQUIRED:      "corrections_error_restart_required",
    MISSING_CASE_INPUTS:   "corrections_error_missing_case_inputs",
    CONTEXT_ITEMS_REMOVED: "corrections_error_context_items_removed",
    PHASE_NOT_CURRENT:     "corrections_error_phase_not_current",
    PHASE_RESTARTED:       "corrections_error_phase_restarted",
    INVALID_PHASE_DESIGN:  "corrections_error_invalid_phase_design",
    NO_PHASE_CLOCK:        "corrections_error_no_phase_clock",
    // Client-side: the phase restarted while a structural dialog was open,
    // seen before sending, so nothing was sent.
    RESTARTED_MEANWHILE:   "corrections_error_restarted_meanwhile",
    // A structural dialog's restart refused with 409 PHASE_RESTARTED: the
    // request was sent, and nothing was applied (#1440).
    RESTARTED_NOT_APPLIED: "corrections_error_restarted_not_applied",
});

export const GENERIC_ERROR_KEY = "corrections_error_generic";
// A 404 without a code: an unknown session or another teacher's activity.
export const NOT_FOUND_ERROR_KEY = "corrections_error_activity_not_found";

/** Why a carry left the design as it is. */
export const DESIGN_ERROR_KEYS = Object.freeze({
    "design-not-found":    "corrections_design_error_not_found",
    "design-not-editable": "corrections_design_error_not_editable",
    "design-save-failed":  "corrections_design_error_save_failed",
    "design-changed":      "corrections_design_error_changed",
});
export const DESIGN_GENERIC_ERROR_KEY = "corrections_design_error_generic";

/** Why a carry skipped part of a correction. */
export const DESIGN_SKIP_REASON_KEYS = Object.freeze({
    "item-missing":  "corrections_design_skipped_item_missing",
    "item-changed":  "corrections_design_skipped_item_changed",
    "phase-missing": "corrections_design_skipped_phase_missing",
    "phase-changed": "corrections_design_skipped_phase_changed",
});
export const DESIGN_SKIP_OTHER_KEY = "corrections_design_skipped_other";

function ownValue(map, key) {
    return typeof key === "string" && Object.hasOwn(map, key) ? map[key] : null;
}

/**
 * A failed request as the services report it: `{ status, code, data }`,
 * `status` 0 when the request did not reach the server.
 * @param {Object} error An $http rejection.
 * @returns {{ ok: false, status: number, code: string|null, data: Object|null }}
 */
export function requestFailure(error) {
    const status = Number.isInteger(error?.status) && error.status > 0 ? error.status : 0;
    const data = error?.data && typeof error.data === "object" ? error.data : null;
    return {
        ok:   false,
        status,
        code: typeof data?.code === "string" ? data.code : null,
        data,
    };
}

// The registry's dot-separated paths as the design editor's JSON pointers.
function pointerOf(path) {
    if (typeof path !== "string" || path === "") {
        return "";
    }
    return path.startsWith("/") ? path : `/${path.replaceAll(".", "/")}`;
}

/**
 * The messages of INVALID_CORRECTION's item-level errors, without repeats.
 * @param {Array<{ code: string, path?: string }>} errors
 * @returns {Array<{ key: string, params: object }>}
 */
export function correctionErrorDetails(errors) {
    const seen = new Set();
    return (Array.isArray(errors) ? errors : [])
        .filter(error => error && typeof error.code === "string")
        .map(error => designErrorMessage({ ...error, path: pointerOf(error.path) }))
        .filter(message => {
            const signature = `${message.key}|${JSON.stringify(message.params)}`;
            if (seen.has(signature)) {
                return false;
            }
            seen.add(signature);
            return true;
        });
}

/**
 * What a dialog says about a refusal: the translation key of its message,
 * its parameters, and the item-level details of an invalid correction.
 * @param {{ status?: number, code?: string|null, data?: Object|null }} failure
 * @returns {{ key: string, params: object, details: Array<{ key: string, params: object }> }}
 */
export function correctionErrorView(failure) {
    const code = failure?.code ?? null;
    const data = failure?.data ?? null;
    const known = ownValue(CORRECTION_ERROR_KEYS, code);
    if (known) {
        const params = {};
        if (Number.isInteger(data?.phaseNumber)) {
            params.number = data.phaseNumber;
        }
        return {
            key:     known,
            params,
            details: code === "INVALID_CORRECTION" ? correctionErrorDetails(data?.errors) : [],
        };
    }
    if (failure?.status === 404 && !code) {
        return { key: NOT_FOUND_ERROR_KEY, params: {}, details: [] };
    }
    return { key: GENERIC_ERROR_KEY, params: {}, details: [] };
}

/**
 * A refusal of a correction sent with `restart: true`, as the dialog says
 * it: the server found the phase restarted since the start the dialog sent
 * (409 PHASE_RESTARTED), so the request was sent and nothing was applied
 * (RESTARTED_NOT_APPLIED, #1440). Any other refusal is kept.
 * @param {{ code?: string|null }} outcome
 */
export function restartRefusal(outcome) {
    return outcome?.code === "PHASE_RESTARTED"
        ? { ...outcome, code: "RESTARTED_NOT_APPLIED" }
        : outcome;
}

/** What a correction dialog does after a refusal (correctionRefusalStep). */
export const REFUSAL_STEPS = Object.freeze({
    // Ask the teacher to confirm the restart of the phase in progress.
    CONFIRM_RESTART:  "confirm-restart",
    // Send the same correction again as a structural one, without a restart.
    RETRY_STRUCTURAL: "retry-structural",
    // Stay on the edit step and say why.
    ERROR:            "error",
});

/**
 * What a correction dialog does once the server refused a correction
 * (wave 4 contract 26):
 *
 * - STRUCTURAL_CHANGE on a text correction: the server found more than a
 *   text change. For the phase in progress the restart is confirmed first;
 *   for a later phase the correction is sent again as structural.
 * - RESTART_REQUIRED on a correction sent without `restart`: the phase is in
 *   progress (it may have started meanwhile), so the restart is confirmed;
 *   `phaseId` is the phase the server names.
 * - Anything else is said (correctionErrorView), a refusal of a restart as
 *   restartRefusal() says it.
 *
 * @param {{ outcome: Object, action: string, restart: boolean, phaseStatus: string }} refusal
 * @returns {{ step: string, phaseId?: number|null, error?: Object }}
 */
export function correctionRefusalStep({ outcome, action, restart, phaseStatus }) {
    if (outcome?.code === "STRUCTURAL_CHANGE" && action !== CORRECTION_ACTIONS.STRUCTURAL) {
        if (phaseStatus === PHASE_STATUS.CURRENT) {
            return { step: REFUSAL_STEPS.CONFIRM_RESTART, phaseId: null };
        }
        if (structureEditable(phaseStatus)) {
            return { step: REFUSAL_STEPS.RETRY_STRUCTURAL };
        }
    }
    if (outcome?.code === "RESTART_REQUIRED" && !restart) {
        const phaseId = Number(outcome.data?.phaseId);
        return {
            step:    REFUSAL_STEPS.CONFIRM_RESTART,
            phaseId: Number.isInteger(phaseId) && phaseId > 0 ? phaseId : null,
        };
    }
    return {
        step:  REFUSAL_STEPS.ERROR,
        error: correctionErrorView(restart ? restartRefusal(outcome) : outcome),
    };
}

/** The design editor's address of a design, for the teacher to correct it by hand. */
export function designEditUrl(designId) {
    const id = Number(designId);
    return Number.isInteger(id) && id > 0 ? `#!/designs/${id}/edit` : null;
}

function phaseIndexByKey(phases) {
    const index = new Map();
    (Array.isArray(phases) ? phases : []).forEach((phase, phaseIndex) => {
        index.set(phase?.key, { phase, number: phaseIndex + 1 });
    });
    return index;
}

/**
 * What a skipped or applied part of a carry refers to, by the activity's
 * design phases before the correction: a question (with its phase number,
 * its number in the phase and its text on one line), the instructions or the
 * question order of a phase.
 *
 * @param {{ phaseKey: string, itemKey?: string, instructions?: boolean,
 *   order?: boolean }} entry
 * @param {Array<Object>} phases The snapshot's phases before the correction.
 * The question's text is apart from the parameters: the translations escape
 * their parameters (sanitizeParameters), which would show its accents as
 * HTML entities.
 *
 * @returns {{ key: string, params: object, text: string|null }}
 */
export function designTargetLabel(entry, phases) {
    const found = phaseIndexByKey(phases).get(entry?.phaseKey);
    const phase = found?.number ?? "?";
    if (entry?.instructions === true) {
        return { key: "corrections_design_target_instructions", params: { phase }, text: null };
    }
    if (entry?.order === true) {
        return { key: "corrections_design_target_order", params: { phase }, text: null };
    }
    const items = Array.isArray(found?.phase?.items) ? found.phase.items : [];
    const itemIndex = items.findIndex(item => item?.key === entry?.itemKey);
    if (itemIndex < 0) {
        return { key: "corrections_design_target_new_item", params: { phase }, text: null };
    }
    const definition = items[itemIndex].definition;
    const text = toPlainText(definition?.q_text ?? "", definition?.q_text_content_type ?? null)
        .replace(/\s+/gu, " ")
        .trim();
    return {
        key:    "corrections_design_target_item",
        params: { phase, item: itemIndex + 1 },
        text:   text || null,
    };
}

/**
 * What the dialog says about a carry to the library design, or null when the
 * request did not ask for one (no `design` in the answer).
 *
 * - `status` "error": the design was left as it is, `errorKey` says why;
 *   for `design-changed`, `editUrl` opens the design editor.
 * - `status` "applied" (all of it), "partial" (some skipped), "skipped"
 *   (nothing applied) or "nothing" (the correction changed nothing), with
 *   `appliedCount` and the skipped parts grouped by reason, each with its
 *   targets.
 *
 * @param {Object|undefined} design The answer's `design`.
 * @param {{ designId?: number, phases?: Array<Object> }} [context]
 */
export function designCarryView(design, { designId = null, phases = [] } = {}) {
    if (!design || typeof design !== "object") {
        return null;
    }
    if (typeof design.error === "string") {
        return {
            status:       "error",
            error:        design.error,
            errorKey:     ownValue(DESIGN_ERROR_KEYS, design.error) ?? DESIGN_GENERIC_ERROR_KEY,
            editUrl:      design.error === "design-changed" ? designEditUrl(designId) : null,
            appliedCount: 0,
            skipped:      [],
        };
    }
    const applied = Array.isArray(design.applied) ? design.applied : [];
    const skippedEntries = Array.isArray(design.skipped) ? design.skipped : [];
    const groups = new Map();
    skippedEntries.forEach(entry => {
        const reason = typeof entry?.reason === "string" ? entry.reason : "";
        if (!groups.has(reason)) {
            groups.set(reason, {
                reason,
                key:     ownValue(DESIGN_SKIP_REASON_KEYS, reason) ?? DESIGN_SKIP_OTHER_KEY,
                targets: [],
            });
        }
        groups.get(reason).targets.push(designTargetLabel(entry, phases));
    });

    let status = "nothing";
    if (applied.length > 0) {
        status = skippedEntries.length > 0 ? "partial" : "applied";
    } else if (skippedEntries.length > 0) {
        status = "skipped";
    }
    return {
        status,
        error:        null,
        errorKey:     null,
        editUrl:      null,
        appliedCount: applied.length,
        skipped:      [...groups.values()],
    };
}

/**
 * The notice of a correction the server accepted (200): "no change" for an
 * `unchanged` answer (contract 26), the restart for a structural correction
 * that restarted the phase, else saved.
 * @param {{ status?: string, restarted?: boolean }} data
 * @returns {string}
 */
export function correctionSavedKey(data) {
    if (data?.status === "unchanged") {
        return "corrections_saved_unchanged";
    }
    return data?.restarted === true ? "corrections_saved_restarted" : "corrections_saved";
}

/**
 * What a dialog reports once the server accepted a correction, for the
 * dashboard to read the activity again and say so.
 *
 * @param {Object} data The 200 answer.
 * @param {{ number?: number, stageId?: number|null }} [phase] The dialog's phase.
 * @returns {{ status: "corrected"|"unchanged", restarted: boolean,
 *   phaseId: number|null, phaseNumber: number|null, savedKey: string }}
 */
export function correctionResult(data, phase = {}) {
    const phaseId = Number(data?.phaseId);
    const phaseNumber = Number(data?.phaseNumber ?? phase?.number);
    return {
        status:      data?.status === "unchanged" ? "unchanged" : "corrected",
        restarted:   data?.restarted === true,
        phaseId:     Number.isInteger(phaseId) && phaseId > 0 ? phaseId : (phase?.stageId ?? null),
        phaseNumber: Number.isInteger(phaseNumber) && phaseNumber > 0 ? phaseNumber : null,
        savedKey:    correctionSavedKey(data),
    };
}
