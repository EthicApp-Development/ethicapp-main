// "Import my data" (#1466, epic #1460): the section's pure helpers, and the
// guard that every code the import API can show has a translation in both
// locales.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { URL } from "node:url";

import {
    IMPORT_ERROR_CODES,
    ITEM_OUTCOME_CODES,
    ITEM_REASON_CODES,
} from "../../../../../backend/services/takeout-import/import-codes.js";
import { TAKEOUT_IMPORT_STAGES as BACKEND_STAGES }
    from "../../../../../backend/services/takeout-import/import-store.js";
import {
    TAKEOUT_IMPORT_ERROR_CODES,
    TAKEOUT_IMPORT_NETWORK_ERROR_KEY,
    TAKEOUT_IMPORT_OUTCOME_CODES,
    TAKEOUT_IMPORT_REASON_CODES,
    TAKEOUT_IMPORT_REFUSED_TOO_LARGE_KEY,
    TAKEOUT_IMPORT_STAGES,
    TAKEOUT_IMPORT_STATE,
    TAKEOUT_IMPORT_UNKNOWN_ERROR_KEY,
    TAKEOUT_IMPORT_UPLOAD_ERROR_KEY,
    takeoutImportErrorKey,
    takeoutImportFileProblem,
    takeoutImportLinkedKinds,
    takeoutImportOutcomeKey,
    takeoutImportProgress,
    takeoutImportReasonKey,
    takeoutImportStageKey,
    takeoutImportState,
    takeoutImportSummaryView,
    takeoutImportTotalKey,
    takeoutImportUploadFailure,
    uploadPercent,
} from "../takeout-import.js";

const LOCALES = Object.fromEntries(["es_CL", "en_US"].map(language => [language,
    JSON.parse(readFileSync(new URL(`../../../locales/${language}.json`, import.meta.url), "utf8"))]));

const TEMPLATE = readFileSync(new URL(
    "../../../static/views/teacher/fragments/takeout-import-section.template.html",
    import.meta.url), "utf8");

const sorted = list => [...list].sort();

function assertTranslated(key, what) {
    for (const [language, strings] of Object.entries(LOCALES)) {
        assert.equal(typeof strings[key], "string", `${language} has no ${key} for ${what}`);
        assert.notEqual(strings[key].trim(), "", `${language} ${key} is empty`);
    }
}

describe("takeout import codes", () => {
    it("are the backend's closed lists", () => {
        assert.deepEqual(sorted(TAKEOUT_IMPORT_ERROR_CODES), sorted(IMPORT_ERROR_CODES));
        assert.deepEqual(sorted(TAKEOUT_IMPORT_OUTCOME_CODES), sorted(ITEM_OUTCOME_CODES));
        assert.deepEqual(sorted(TAKEOUT_IMPORT_REASON_CODES), sorted(ITEM_REASON_CODES));
        assert.deepEqual(TAKEOUT_IMPORT_STAGES, BACKEND_STAGES);
    });

    it("each have a translation in es_CL and en_US", () => {
        for (const code of IMPORT_ERROR_CODES) {
            const key = takeoutImportErrorKey(code);
            assert.notEqual(key, TAKEOUT_IMPORT_UNKNOWN_ERROR_KEY, code);
            assertTranslated(key, code);
        }
        for (const code of ITEM_OUTCOME_CODES) {
            for (const key of [takeoutImportOutcomeKey(code), takeoutImportTotalKey(code)]) {
                assert.notEqual(key, "takeout_import_outcome_unknown", code);
                assertTranslated(key, code);
            }
        }
        for (const code of ITEM_REASON_CODES) {
            const key = takeoutImportReasonKey(code);
            assert.notEqual(key, "takeout_import_reason_unknown", code);
            assertTranslated(key, code);
        }
        for (const stage of [...BACKEND_STAGES, null]) {
            assertTranslated(takeoutImportStageKey(stage), `stage ${stage}`);
        }
    });

    it("fall back to translated keys for a code the page does not know", () => {
        for (const key of [
            takeoutImportErrorKey("CROSS_ORIGIN_REQUEST"),
            takeoutImportOutcomeKey("moved"),
            takeoutImportReasonKey("too-blue"),
            takeoutImportTotalKey("moved"),
            TAKEOUT_IMPORT_UPLOAD_ERROR_KEY,
            TAKEOUT_IMPORT_NETWORK_ERROR_KEY,
            TAKEOUT_IMPORT_REFUSED_TOO_LARGE_KEY,
        ]) {
            assertTranslated(key, "fallback");
        }
        assert.equal(takeoutImportErrorKey(null), TAKEOUT_IMPORT_UNKNOWN_ERROR_KEY);
        assert.equal(takeoutImportErrorKey("toString"), TAKEOUT_IMPORT_UNKNOWN_ERROR_KEY);
    });

    it("name the limit in the messages that need it", () => {
        for (const key of ["takeout_import_error_package_too_large", "takeout_import_notice_limit",
            "takeout_import_upload_network_error", "takeout_import_file_too_large"]) {
            for (const [language, strings] of Object.entries(LOCALES)) {
                assert.match(strings[key], /\{\{maxSize\}\}/u, `${language} ${key}`);
            }
        }
        // An edge's refusal: its limit is not the page's.
        for (const [language, strings] of Object.entries(LOCALES)) {
            assert.doesNotMatch(strings[TAKEOUT_IMPORT_REFUSED_TOO_LARGE_KEY], /\{\{|\d/u, language);
        }
    });

    it("leave no key of the template untranslated", () => {
        const keys = [...TEMPLATE.matchAll(/'([a-z0-9_]+)' \| translate/gu)].map(([, key]) => key);
        assert.ok(keys.length > 20);
        for (const key of keys) {
            assertTranslated(key, "the template");
        }
    });

    it("say participants, never students, in the section's texts", () => {
        for (const [language, strings] of Object.entries(LOCALES)) {
            for (const [key, text] of Object.entries(strings)) {
                if (key.startsWith("takeout_import_")) {
                    assert.doesNotMatch(text, /students?|estudiantes?|alumnos?/iu, `${language} ${key}`);
                }
            }
        }
    });
});

describe("takeoutImportState", () => {
    it("reads uploaded and processing as in progress", () => {
        assert.equal(takeoutImportState(null), TAKEOUT_IMPORT_STATE.NONE);
        assert.equal(takeoutImportState({ status: "uploaded" }), TAKEOUT_IMPORT_STATE.IN_PROGRESS);
        assert.equal(takeoutImportState({ status: "processing" }), TAKEOUT_IMPORT_STATE.IN_PROGRESS);
        assert.equal(takeoutImportState({ status: "completed" }), TAKEOUT_IMPORT_STATE.COMPLETED);
        assert.equal(takeoutImportState({ status: "failed" }), TAKEOUT_IMPORT_STATE.FAILED);
        assert.equal(takeoutImportState({ status: "archived" }), TAKEOUT_IMPORT_STATE.NONE);
    });
});

describe("takeoutImportProgress", () => {
    it("gives items done out of the total and the bar's percentage", () => {
        assert.deepEqual(takeoutImportProgress({ processedItems: 3, totalItems: 8 }),
            { processed: 3, total: 8, percent: 38 });
        assert.deepEqual(takeoutImportProgress({ processedItems: 9, totalItems: 8 }),
            { processed: 9, total: 8, percent: 100 });
    });

    it("has no percentage while the total is unknown or zero", () => {
        assert.deepEqual(takeoutImportProgress({ processedItems: 0, totalItems: null }),
            { processed: 0, total: null, percent: null });
        assert.deepEqual(takeoutImportProgress({ processedItems: 0, totalItems: 0 }),
            { processed: 0, total: 0, percent: null });
        assert.deepEqual(takeoutImportProgress(null), { processed: 0, total: null, percent: null });
    });
});

describe("uploadPercent", () => {
    it("reads a progress event", () => {
        assert.equal(uploadPercent({ loaded: 25, total: 100, lengthComputable: true }), 25);
        assert.equal(uploadPercent({ loaded: 150, total: 100 }), 100);
        assert.equal(uploadPercent({ loaded: 5, total: 0, lengthComputable: true }), null);
        assert.equal(uploadPercent({ loaded: 5, total: 10, lengthComputable: false }), null);
        assert.equal(uploadPercent(null), null);
    });
});

describe("takeoutImportFileProblem", () => {
    const MAX = 100 * 1024 * 1024;

    it("accepts a .zip within the limit", () => {
        assert.equal(takeoutImportFileProblem({ name: "takeout.ZIP", size: MAX }, MAX), null);
        assert.equal(takeoutImportFileProblem(null, MAX), null);
        assert.equal(takeoutImportFileProblem({ name: "a.zip", size: MAX + 1 }, null), null,
            "no limit known yet: the server checks it");
    });

    it("refuses another kind of file, and a file over the limit", () => {
        assert.equal(takeoutImportFileProblem({ name: "takeout.tar.gz", size: 1 }, MAX), "not_zip");
        assert.equal(takeoutImportFileProblem({ name: "takeout.zip", size: MAX + 1 }, MAX), "too_large");
    });
});

describe("takeoutImportUploadFailure", () => {
    const MAX = 1000;

    it("reads PACKAGE_TOO_LARGE with its limit, and drops the file", () => {
        const failure = takeoutImportUploadFailure(
            { status: 413, data: { error: "x", code: "PACKAGE_TOO_LARGE", maxBytes: 2000 } }, MAX);
        assert.equal(failure.key, "takeout_import_error_package_too_large");
        assert.equal(failure.maxBytes, 2000);
        assert.equal(failure.type, "danger");
        assert.equal(failure.expected, true);
        assert.equal(failure.clearFile, true);
    });

    it("reads a 413 without a code as a refusal with no limit named", () => {
        for (const data of ["<html><body>413 Request Entity Too Large</body></html>", null, {}]) {
            const failure = takeoutImportUploadFailure({ status: 413, data }, MAX);
            assert.equal(failure.key, TAKEOUT_IMPORT_REFUSED_TOO_LARGE_KEY);
            assert.equal(failure.code, null);
            assert.equal(failure.expected, true, "an expected refusal, not logged");
            assert.equal(failure.clearFile, true);
        }
    });

    it("names a size or connection problem when no answer came, and keeps the file", () => {
        for (const status of [-1, 0]) {
            const failure = takeoutImportUploadFailure({ status, data: null, xhrStatus: "error" }, MAX);
            assert.equal(failure.key, TAKEOUT_IMPORT_NETWORK_ERROR_KEY);
            assert.equal(failure.maxBytes, MAX);
            assert.equal(failure.expected, false);
            assert.equal(failure.clearFile, false);
        }
    });

    it("carries the import already in progress", () => {
        const running = { id: "i-1", status: "processing" };
        const failure = takeoutImportUploadFailure(
            { status: 409, data: { code: "IMPORT_IN_PROGRESS", import: running } }, MAX);
        assert.equal(failure.key, "takeout_import_error_import_in_progress");
        assert.equal(failure.import, running);
        assert.equal(failure.type, "warning");
    });

    it("translates the other refusals and falls back for the rest", () => {
        assert.deepEqual(
            takeoutImportUploadFailure({ status: 403, data: { code: "IMPERSONATION_NOT_ALLOWED" } }, MAX),
            { key: "takeout_import_error_impersonation_not_allowed", code: "IMPERSONATION_NOT_ALLOWED",
                maxBytes: MAX, import: null, type: "warning", expected: true, clearFile: true });
        const wrongType = takeoutImportUploadFailure(
            { status: 400, data: { code: "INVALID_FILE_TYPE" } }, MAX);
        assert.equal(wrongType.key, "takeout_import_error_invalid_file_type");
        assert.equal(wrongType.clearFile, true);
        const internal = takeoutImportUploadFailure(
            { status: 500, data: { code: "INTERNAL_ERROR" } }, MAX);
        assert.equal(internal.key, "takeout_import_error_internal_error");
        assert.equal(internal.clearFile, false, "the same file may work later");
        assert.equal(internal.expected, true);
        for (const rejection of [{ status: 403, data: { code: "CROSS_ORIGIN_REQUEST" } },
            new Error("boom")]) {
            const failure = takeoutImportUploadFailure(rejection, MAX);
            assert.equal(failure.key, TAKEOUT_IMPORT_UPLOAD_ERROR_KEY);
            assert.equal(failure.expected, false);
        }
    });
});

const SUMMARY = Object.freeze({
    schemaVersion: "takeout-import-summary/v1",
    format:        "ethicapp-takeout/v2",
    counts:        { cases: 2, designs: 3, leftOutDesigns: 1, activities: 4 },
    cases:         [
        { sourceUuid: "c1", uuid: "c1", title: "Dilemma", outcome: "imported",
            reasons: ["tags-dropped"],
            droppedTags: [{ taxonomyCode: "topic", categoryCode: "area", tagCode: "x",
                reason: "tag-unknown" }] },
        { sourceUuid: "c2", uuid: null, title: "Broken", outcome: "failed",
            reasons: ["license-unknown"], droppedTags: [] },
    ],
    designs: [
        { sourceUuid: "d1", uuid: "d9", title: "Copy", outcome: "imported-as-copy",
            reasons: ["case-missing", "incomplete"], droppedTags: [], caseUuid: null,
            missingCase: { caseUuid: "c2", title: "Broken", included: true },
            upgradeWarnings: [{ code: "metainfo-dropped", path: "/metainfo" }],
            completenessErrors: [{ code: "missing-question", path: "/phases/0" },
                { code: "missing-question", path: "/phases/1" }],
            unregisteredServiceIds: ["tutor-x"], documentErrors: [] },
        { sourceUuid: "d2", uuid: "d2", title: "Mine", outcome: "already-present", reasons: [],
            droppedTags: [], caseUuid: null, missingCase: null, upgradeWarnings: [],
            completenessErrors: [], unregisteredServiceIds: [], documentErrors: [] },
        { sourceUuid: "d3", uuid: null, title: "", outcome: "left-out", reasons: ["not-exported"],
            droppedTags: [], caseUuid: null, missingCase: null, upgradeWarnings: [],
            completenessErrors: [], unregisteredServiceIds: [],
            documentErrors: [{ code: "invalid-design", path: "" }] },
    ],
    droppedTags:            [],
    unregisteredServiceIds: ["tutor-x"],
    outcomeCounts:          {
        cases:      { "imported": 1, "imported-as-copy": 0, "already-present": 0, "failed": 1 },
        designs:    { "imported": 0, "imported-as-copy": 1, "already-present": 1, "failed": 0,
            "left-out": 1 },
        activities: { "not-imported": 4 },
    },
});

describe("takeoutImportSummaryView", () => {
    it("totals each kind by the outcomes it has", () => {
        const view = takeoutImportSummaryView(SUMMARY);
        assert.deepEqual(view.totals.map(({ kind, labelKey, counts }) =>
            [kind, labelKey, counts.map(({ key, count }) => [key, count])]), [
            ["cases", "takeout_import_kind_cases", [
                ["takeout_import_total_imported", 1], ["takeout_import_total_failed", 1]]],
            ["designs", "takeout_import_kind_designs", [
                ["takeout_import_total_imported_as_copy", 1],
                ["takeout_import_total_already_present", 1],
                ["takeout_import_total_left_out", 1]]],
            ["activities", "takeout_import_kind_activities", [
                ["takeout_import_total_not_imported", 4]]],
        ]);
        assert.equal(view.activities, 4);
        assert.equal(view.empty, false);
        for (const { labelKey } of view.totals) {
            assertTranslated(labelKey, "a kind");
        }
    });

    it("lists cases with their outcome, reasons, dropped tags and link", () => {
        const archived = { cases: new Set(), designs: new Set() };
        const [imported, failed] = takeoutImportSummaryView(SUMMARY, archived).cases;
        assert.deepEqual(imported, {
            title:       "Dilemma",
            outcome:     "imported",
            outcomeKey:  "takeout_import_outcome_imported",
            failed:      false,
            reasons:     [{ code: "tags-dropped", key: "takeout_import_reason_tags_dropped" }],
            droppedTags: [{ code: "topic / area / x", reasonKey: "takeout_import_reason_tag_unknown" }],
            link:        "#!/cases",
        });
        assert.equal(failed.failed, true);
        assert.equal(failed.link, null);
        assert.deepEqual(failed.reasons.map(reason => reason.key),
            ["takeout_import_reason_license_unknown"]);
    });

    it("lists designs with the missing case, services and a count of findings", () => {
        const archived = { cases: new Set(), designs: new Set() };
        const [copy, present, leftOut] = takeoutImportSummaryView(SUMMARY, archived).designs;
        assert.equal(copy.link, "/teacher/designs");
        assert.equal(copy.missingCaseTitle, "Broken");
        assert.equal(copy.findingsCount, 3);
        assert.deepEqual(copy.findingCodes, ["metainfo-dropped", "missing-question"]);
        assert.deepEqual(copy.unregisteredServiceIds, ["tutor-x"]);

        // An already-present design has caseUuid null and is not linked.
        assert.equal(present.link, null);
        assert.equal(present.missingCaseTitle, null);
        assert.equal(present.findingsCount, 0);

        assert.equal(leftOut.title, "");
        assert.equal(leftOut.outcomeKey, "takeout_import_outcome_left_out");
        assert.deepEqual(leftOut.findingCodes, ["invalid-design"]);
    });

    it("links archived items to the Archived tab, and nothing while that is unknown", () => {
        const archived = takeoutImportSummaryView(SUMMARY,
            { cases: new Set(["c1"]), designs: new Set(["d9"]) });
        assert.equal(archived.cases[0].link, "#!/cases?tab=archived");
        assert.equal(archived.designs[0].link, "/teacher/designs?tab=archived");

        const unknown = takeoutImportSummaryView(SUMMARY);
        assert.equal(unknown.cases[0].link, null);
        assert.equal(unknown.designs[0].link, null);
    });

    it("says which kinds have imported items to link", () => {
        assert.deepEqual(takeoutImportLinkedKinds(SUMMARY), { cases: true, designs: true });
        assert.deepEqual(takeoutImportLinkedKinds({ cases: [SUMMARY.cases[1]],
            designs: [SUMMARY.designs[1]] }), { cases: false, designs: false });
        assert.deepEqual(takeoutImportLinkedKinds(null), { cases: false, designs: false });
    });

    it("reads a summary with no items, and none", () => {
        const view = takeoutImportSummaryView({ cases: [], outcomeCounts: {} });
        assert.equal(view.empty, true);
        assert.equal(view.activities, 0);
        assert.deepEqual(view.designs, []);
        assert.equal(takeoutImportSummaryView(null), null);
    });
});
