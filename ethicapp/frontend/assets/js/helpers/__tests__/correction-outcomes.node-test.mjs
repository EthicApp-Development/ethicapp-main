// What the correction and restart dialogs say about the server's answers
// (epic #1414, #1423, wave 4 contract 26): every route-level code of the
// correction, structural correction and restart routes has a message in both
// locales, an unknown one gets the generic message, and the carry to the
// library design is described by reason.
/* global URL */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import {
    CORRECTION_ERROR_KEYS,
    DESIGN_ERROR_KEYS,
    DESIGN_SKIP_REASON_KEYS,
    DIALOG_STEPS,
    GENERIC_ERROR_KEY,
    REFUSAL_STEPS,
    correctionErrorDetails,
    correctionRefusalStep,
    correctionErrorView,
    correctionResult,
    correctionSavedKey,
    designCarryView,
    designEditUrl,
    designTargetLabel,
    requestFailure,
    restartRefusal,
} from "../correction-outcomes.js";

const locale = name => JSON.parse(readFileSync(new URL(`../../../locales/${name}.json`, import.meta.url), "utf8"));

// The correction routes' codes (CORRECTION_CODES in
// backend/controllers/activities/corrections.js, #1433).
const CORRECTION_CODES = ["INVALID_REQUEST", "ACTIVITY_NOT_FOUND", "PHASE_NOT_FOUND", "ITEM_NOT_FOUND",
    "ACTIVITY_FINISHED", "ACTIVITY_ARCHIVED", "ITEM_SUPERSEDED", "PHASE_FINISHED", "PHASE_STARTED",
    "INVALID_CORRECTION", "STRUCTURAL_CHANGE", "INVALID_CONTENT_TYPE", "RESTART_REQUIRED",
    "MISSING_CASE_INPUTS", "CONTEXT_ITEMS_REMOVED"];
// The restart route's codes (controllers/activities/phase-start.js,
// restartRefusal) and contract 19's ITEM_SUPERSEDED.
const RESTART_CODES = ["PHASE_NOT_FOUND", "ACTIVITY_NOT_FOUND", "ACTIVITY_FINISHED", "ACTIVITY_ARCHIVED",
    "PHASE_NOT_CURRENT", "PHASE_RESTARTED", "INVALID_PHASE_DESIGN", "INVALID_REQUEST", "ITEM_SUPERSEDED"];

const PHASES = [
    { key: "p1", items: [{ key: "i1", definition: { q_text: "¿Es **justo**?", q_text_content_type: "text/markdown" } }] },
    { key: "p2", items: [{ key: "i2", definition: { q_text: "Second" } }, { key: "i3", definition: {} }] },
];

describe("correction errors", () => {
    it("map every route-level code of the correction and restart routes", () => {
        for (const code of [...CORRECTION_CODES, ...RESTART_CODES]) {
            assert.equal(typeof CORRECTION_ERROR_KEYS[code], "string", code);
            assert.notEqual(correctionErrorView({ status: 409, code }).key, GENERIC_ERROR_KEY, code);
        }
    });

    it("have every message in both locales", () => {
        const keys = [...Object.values(CORRECTION_ERROR_KEYS), GENERIC_ERROR_KEY,
            ...Object.values(DESIGN_ERROR_KEYS), ...Object.values(DESIGN_SKIP_REASON_KEYS),
            "corrections_design_error_generic", "corrections_design_skipped_other",
            "corrections_design_target_item", "corrections_design_target_new_item",
            "corrections_design_target_instructions", "corrections_design_target_order",
            "corrections_saved", "corrections_saved_restarted", "corrections_saved_unchanged"];
        for (const name of ["es_CL", "en_US"]) {
            const catalog = locale(name);
            for (const key of keys) {
                assert.equal(typeof catalog[key], "string", `${name} ${key}`);
            }
        }
    });

    it("give an unknown code, a 500 and an unreachable server the generic message", () => {
        assert.equal(correctionErrorView({ status: 409, code: "SOMETHING_NEW" }).key, GENERIC_ERROR_KEY);
        assert.equal(correctionErrorView({ status: 500, code: null }).key, GENERIC_ERROR_KEY);
        assert.equal(correctionErrorView({ status: 0, code: null }).key, GENERIC_ERROR_KEY);
        assert.equal(correctionErrorView(null).key, GENERIC_ERROR_KEY);
        assert.equal(correctionErrorView({ status: 404, code: null }).key,
            CORRECTION_ERROR_KEYS.ACTIVITY_NOT_FOUND, "another teacher's activity");
    });

    it("list an invalid correction's item errors with the editor's messages, once each", () => {
        const view = correctionErrorView({ status: 422, code: "INVALID_CORRECTION", data: { errors: [
            { code: "empty-text", path: "definition.q_text" },
            { code: "empty-text", path: "items.0.definition.q_text" },
            { code: "too-few-points", path: "definition.points", minimum: 2 },
            { code: "phase-design-problem", path: "" },
        ] } });
        assert.equal(view.key, CORRECTION_ERROR_KEYS.INVALID_CORRECTION);
        assert.deepEqual(view.details.map(detail => detail.key), [
            "edit_error_sd_missing_question_text", "design_error_too_few_points", "design_error_other",
        ]);
        assert.deepEqual(correctionErrorDetails(null), []);
    });

    it("passes the phase number of a missing case input", () => {
        assert.deepEqual(correctionErrorView({ status: 422, code: "MISSING_CASE_INPUTS",
            data: { phaseNumber: 2, missing: [] } }).params, { number: 2 });
    });

    it("read an $http rejection", () => {
        assert.deepEqual(requestFailure({ status: 409, data: { code: "PHASE_RESTARTED", startedAt: "x" } }),
            { ok: false, status: 409, code: "PHASE_RESTARTED", data: { code: "PHASE_RESTARTED", startedAt: "x" } });
        assert.deepEqual(requestFailure({ status: -1, data: null }),
            { ok: false, status: 0, code: null, data: null });
    });
});

describe("the carry to the library design", () => {
    it("is absent without applyToDesign", () => {
        assert.equal(designCarryView(undefined), null);
    });

    it("links design-changed to the design editor, to be corrected by hand", () => {
        const view = designCarryView({ error: "design-changed" }, { designId: 7 });
        assert.equal(view.status, "error");
        assert.equal(view.errorKey, DESIGN_ERROR_KEYS["design-changed"]);
        assert.equal(view.editUrl, "#!/designs/7/edit");
    });

    it("gives the other errors their own messages, without a link", () => {
        for (const error of ["design-not-editable", "design-save-failed", "design-not-found"]) {
            const view = designCarryView({ error }, { designId: 7 });
            assert.equal(view.errorKey, DESIGN_ERROR_KEYS[error], error);
            assert.equal(view.editUrl, null);
        }
        assert.equal(designCarryView({ error: "new-error" }).errorKey, "corrections_design_error_generic");
    });

    it("lists the skipped parts by reason", () => {
        const view = designCarryView({
            applied: [{ phaseKey: "p1", itemKey: "i1" }],
            skipped: [
                { phaseKey: "p2", itemKey: "i2", reason: "item-changed" },
                { phaseKey: "p2", instructions: true, reason: "item-changed" },
                { phaseKey: "p2", order: true, reason: "phase-changed" },
                { phaseKey: "p9", itemKey: "x", reason: "phase-missing" },
            ],
        }, { designId: 7, phases: PHASES });
        assert.equal(view.status, "partial");
        assert.equal(view.appliedCount, 1);
        assert.deepEqual(view.skipped.map(group => [group.reason, group.key, group.targets.length]), [
            ["item-changed", DESIGN_SKIP_REASON_KEYS["item-changed"], 2],
            ["phase-changed", DESIGN_SKIP_REASON_KEYS["phase-changed"], 1],
            ["phase-missing", DESIGN_SKIP_REASON_KEYS["phase-missing"], 1],
        ]);
        assert.deepEqual(view.skipped[0].targets[0],
            { key: "corrections_design_target_item", params: { phase: 2, item: 1 }, text: "Second" });
        assert.deepEqual(view.skipped[0].targets[1],
            { key: "corrections_design_target_instructions", params: { phase: 2 }, text: null });
    });

    it("says applied, skipped or nothing", () => {
        assert.equal(designCarryView({ applied: [{ phaseKey: "p1", itemKey: "i1" }], skipped: [] }).status,
            "applied");
        assert.equal(designCarryView({ applied: [], skipped: [{ phaseKey: "p1", itemKey: "i1",
            reason: "item-missing" }] }).status, "skipped");
        assert.equal(designCarryView({ applied: [], skipped: [] }).status, "nothing");
    });

    it("names a question by its number and its text on one line, apart from the parameters", () => {
        assert.deepEqual(designTargetLabel({ phaseKey: "p1", itemKey: "i1" }, PHASES),
            { key: "corrections_design_target_item", params: { phase: 1, item: 1 }, text: "¿Es justo?" });
        assert.equal(designTargetLabel({ phaseKey: "p1", itemKey: "new" }, PHASES).key,
            "corrections_design_target_new_item");
        assert.equal(designEditUrl("x"), null);
    });
});

describe("a saved correction", () => {
    it("says no change for an unchanged answer, and the restart of a restarting one", () => {
        assert.equal(correctionSavedKey({ status: "unchanged", restarted: false }), "corrections_saved_unchanged");
        assert.equal(correctionSavedKey({ status: "corrected", restarted: true }), "corrections_saved_restarted");
        assert.equal(correctionSavedKey({ status: "corrected" }), "corrections_saved");
    });

    it("reports what the dashboard must read again", () => {
        assert.deepEqual(correctionResult({ status: "corrected", restarted: true, phaseId: 41, phaseNumber: 2 }),
            { status: "corrected", restarted: true, phaseId: 41, phaseNumber: 2,
                savedKey: "corrections_saved_restarted" });
        assert.deepEqual(correctionResult({ status: "unchanged", phaseId: null, phaseNumber: 3 },
            { number: 3, stageId: null }),
        { status: "unchanged", restarted: false, phaseId: null, phaseNumber: 3,
            savedKey: "corrections_saved_unchanged" });
        assert.deepEqual(Object.values(DIALOG_STEPS), ["edit", "confirm-restart", "result"]);
    });
});

describe("a refused correction", () => {
    const refused = (code, data = null) => ({ ok: false, status: 409, code, data });

    it("confirms the restart of the phase in progress when a text correction is structural", () => {
        assert.deepEqual(correctionRefusalStep({ outcome: refused("STRUCTURAL_CHANGE"),
            action: "text-instance", restart: false, phaseStatus: "current" }),
        { step: REFUSAL_STEPS.CONFIRM_RESTART, phaseId: null });
    });

    it("sends a later phase's text correction again as structural", () => {
        assert.deepEqual(correctionRefusalStep({ outcome: refused("STRUCTURAL_CHANGE"),
            action: "text-snapshot", restart: false, phaseStatus: "pending" }),
        { step: REFUSAL_STEPS.RETRY_STRUCTURAL });
    });

    it("says a finished phase's structural change, and a structural one's refusal", () => {
        assert.equal(correctionRefusalStep({ outcome: refused("STRUCTURAL_CHANGE"),
            action: "text-instance", restart: false, phaseStatus: "finished" }).error.key,
        "corrections_error_structural_change");
        assert.equal(correctionRefusalStep({ outcome: refused("STRUCTURAL_CHANGE"),
            action: "structural", restart: false, phaseStatus: "pending" }).step, REFUSAL_STEPS.ERROR);
    });

    it("confirms a restart the server asks for, naming its phase, unless it was sent", () => {
        assert.deepEqual(correctionRefusalStep({ outcome: refused("RESTART_REQUIRED", { phaseId: 42 }),
            action: "structural", restart: false, phaseStatus: "pending" }),
        { step: REFUSAL_STEPS.CONFIRM_RESTART, phaseId: 42 });
        assert.equal(correctionRefusalStep({ outcome: refused("RESTART_REQUIRED"),
            action: "structural", restart: true, phaseStatus: "current" }).error.key,
        "corrections_error_restart_required");
    });

    it("says a restart refused with PHASE_RESTARTED was not applied", () => {
        assert.equal(correctionRefusalStep({ outcome: refused("PHASE_RESTARTED"),
            action: "structural", restart: true, phaseStatus: "current" }).error.key,
        "corrections_error_restarted_not_applied");
        assert.equal(correctionRefusalStep({ outcome: refused("PHASE_RESTARTED"),
            action: "structural", restart: false, phaseStatus: "current" }).error.key,
        "corrections_error_phase_restarted");
        assert.deepEqual(restartRefusal(refused("ITEM_SUPERSEDED")), refused("ITEM_SUPERSEDED"));
    });
});
