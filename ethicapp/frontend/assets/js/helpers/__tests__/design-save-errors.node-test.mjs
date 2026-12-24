import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
    designSaveErrorMessageKey,
    invalidDesignDocumentErrors,
    isCaseNotAvailableError,
    isDesignCaseLockedError,
    isDesignChangedError,
    isInvalidDesignDocumentError,
    isMissingCaseInputsSaveError,
} from "../design-save-errors.js";

describe("designSaveErrorMessageKey (#730)", () => {
    // A launched design is saved like any other (#1368): no save answers
    // DESIGN_LOCKED, and a stray one is a generic failure.
    it("has no message of its own for DESIGN_LOCKED", () => {
        const rejection = { status: 409, data: { status: "err", code: "DESIGN_LOCKED" } };

        assert.equal(designSaveErrorMessageKey(rejection), "save_design_failure");
    });

    it("explains a save that would change the case or language of a design in use (epic #1364)", () => {
        const rejection = { status: 409, data: { status: "err", code: "DESIGN_CASE_LOCKED" } };

        assert.equal(designSaveErrorMessageKey(rejection), "save_design_case_locked");
        assert.equal(isDesignCaseLockedError(rejection), true);
        assert.equal(isDesignCaseLockedError({ status: 409, data: { code: "DESIGN_IN_USE" } }), false);
        assert.equal(isDesignCaseLockedError({ status: 400, data: { code: "DESIGN_CASE_LOCKED" } }), false);
    });

    it("explains a save refused because the design changed since it was loaded (#1438)", () => {
        const rejection = {
            status: 409,
            data:   { error: "The design changed…", code: "DESIGN_CHANGED", contentRevision: 5 },
        };

        assert.equal(designSaveErrorMessageKey(rejection), "save_design_changed");
        assert.equal(isDesignChangedError(rejection), true);
        assert.equal(isDesignChangedError({ status: 409, data: { code: "DESIGN_CASE_LOCKED" } }), false);
        assert.equal(isDesignChangedError({ status: 400, data: { code: "DESIGN_CHANGED" } }), false);
        assert.equal(isDesignChangedError(undefined), false);
    });

    it("explains a save refused because of external service settings (#731)", () => {
        const rejection = {
            status: 400,
            data:   { status: "err", code: "INVALID_SERVICE_CONFIGURATION" },
        };

        assert.equal(designSaveErrorMessageKey(rejection), "save_design_invalid_service_settings");
    });

    it("explains a save refused because the document is not a v2 document (#1325)", () => {
        const rejection = { status: 400, data: { status: "err", code: "INVALID_DESIGN_DOCUMENT" } };

        assert.equal(designSaveErrorMessageKey(rejection), "save_design_invalid_document");
    });

    it("no longer maps INVALID_PHASE_DURATION, which the server stopped sending (#1325)", () => {
        const rejection = { status: 400, data: { status: "err", code: "INVALID_PHASE_DURATION" } };

        assert.equal(designSaveErrorMessageKey(rejection), "save_design_failure");
    });

    it("explains a save refused because the case is not available (#924)", () => {
        const rejection = { status: 404, data: { status: "err", code: "CASE_NOT_AVAILABLE" } };

        assert.equal(designSaveErrorMessageKey(rejection), "save_design_case_not_available");
    });

    it("explains a save refused because a case analysis is not ready (#1220)", () => {
        const rejection = { status: 400, data: { status: "err", code: "MISSING_CASE_INPUTS" } };

        assert.equal(designSaveErrorMessageKey(rejection), "save_design_missing_case_inputs");
        assert.equal(isMissingCaseInputsSaveError(rejection), true);
        assert.equal(isMissingCaseInputsSaveError({ status: 422, data: { code: "MISSING_CASE_INPUTS" } }), false);
        assert.equal(isMissingCaseInputsSaveError(undefined), false);
    });

    it("falls back to the generic failure otherwise", () => {
        const errors = [
            { status: 409, data: { code: "CASE_VISIBILITY_REQUIRED" } },
            { status: 500, data: { code: "DESIGN_LOCKED" } },
            { status: 409, data: { code: "INVALID_SERVICE_CONFIGURATION" } },
            { status: 409, data: { code: "CASE_NOT_AVAILABLE" } },
            { status: 409, data: { code: "INVALID_DESIGN_DOCUMENT" } },
            { status: 422, data: { code: "MISSING_CASE_INPUTS" } },
            { status: 404, data: { status: "err", message: "Design not found" } },
            { status: -1, data: null },
            new Error("Cannot save a null design"),
            undefined,
        ];

        for (const error of errors) {
            assert.equal(designSaveErrorMessageKey(error), "save_design_failure",
                String(error?.status));
        }
    });
});

describe("isCaseNotAvailableError (#924)", () => {
    it("is true only for the 404 CASE_NOT_AVAILABLE refusal", () => {
        assert.equal(isCaseNotAvailableError({ status: 404, data: { code: "CASE_NOT_AVAILABLE" } }),
            true);

        const others = [
            { status: 404, data: { message: "Design not found" } },
            { status: 409, data: { code: "CASE_NOT_AVAILABLE" } },
            { status: 409, data: { code: "CASE_VISIBILITY_REQUIRED" } },
            { status: -1, data: null },
            new Error("Cannot save a null design"),
            undefined,
        ];
        for (const error of others) {
            assert.equal(isCaseNotAvailableError(error), false, String(error?.status));
        }
    });
});

describe("invalidDesignDocumentErrors (#1329)", () => {
    it("returns the shape errors of a refused save", () => {
        const errors = [{ code: "unique-key", path: "/phases/1/key", phaseKey: null }];
        const rejection = { status: 400, data: { code: "INVALID_DESIGN_DOCUMENT", errors } };

        assert.equal(isInvalidDesignDocumentError(rejection), true);
        assert.equal(invalidDesignDocumentErrors(rejection), errors);
    });

    it("returns no errors for any other failure", () => {
        const others = [
            { status: 400, data: { code: "INVALID_DESIGN_DOCUMENT" } },
            { status: 400, data: { code: "INVALID_SERVICE_CONFIGURATION", errors: [{}] } },
            { status: 409, data: { code: "INVALID_DESIGN_DOCUMENT", errors: [{}] } },
            undefined,
        ];
        for (const error of others) {
            assert.deepEqual(invalidDesignDocumentErrors(error), []);
        }
        assert.equal(isInvalidDesignDocumentError(others[2]), false);
    });
});
