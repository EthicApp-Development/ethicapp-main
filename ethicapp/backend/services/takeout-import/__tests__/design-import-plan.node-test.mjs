// The pure parts of the design import (#1464): the document a package design
// is stored as (v1 converted, v2 validated, completeness), the AI service ids
// it enables, the case its envelope names, its title, and the split of its
// tags by the design scope.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
    completeDesignV2,
    incompleteDesignV2,
    leftoverDesignV1,
} from "../../takeout/__tests__/takeout-design-fixtures.mjs";
import { classifyTags } from "../case-import-plan.js";
import {
    designCaseReference,
    designTitle,
    enabledServiceIds,
    prepareDesignDocument,
    unregisteredServiceIds,
} from "../design-import-plan.js";
import { designSummaryEntry, leftOutDesignEntry } from "../import-summary.js";

const CASE_UUID = "3f2b8c1e-5a4d-4c6b-9e7f-1a2b3c4d5e6f";

function counterKeys() {
    let next = 0;
    return () => {
        next += 1;
        return `00000000-0000-4000-8000-${String(next).padStart(12, "0")}`;
    };
}

describe("prepareDesignDocument (#1464)", () => {
    it("stores a complete v2 document as the package holds it", () => {
        const document = completeDesignV2();
        const prepared = prepareDesignDocument({ documentFormat: "ethicapp-design/v2", document });

        assert.deepEqual(prepared, { document, upgradeWarnings: [], completenessErrors: [] });
        assert.notEqual(prepared.document, document, "a copy, not the reader's object");
    });

    it("keeps a phase without instructions, which leaves the document complete (#1491)", () => {
        const document = completeDesignV2();
        document.phases[0] = { ...document.phases[0], instructions: "", hasInstructions: false };
        const prepared = prepareDesignDocument({ documentFormat: "ethicapp-design/v2", document });

        assert.deepEqual(prepared, { document, upgradeWarnings: [], completenessErrors: [] });
        assert.equal(prepared.document.phases[0].hasInstructions, false);
    });

    it("keeps the completeness errors of an incomplete v2 document as validateDesign gives them", () => {
        const prepared = prepareDesignDocument({
            documentFormat: "ethicapp-design/v2",
            document:       incompleteDesignV2(),
        });

        assert.equal(prepared.failure, undefined);
        assert.deepEqual(prepared.completenessErrors, [
            { code: "empty-text", path: "/title" },
            { code:     "empty-text", path:     "/phases/0/instructions",
                phaseKey: "6f1c2a4e-8b3d-4c5e-9f70-1a2b3c4d5e01" },
        ]);
    });

    it("leaves out a v2 document with shape errors under this installation's registry", () => {
        const document = completeDesignV2();
        document.phases[0].items[0].type = "unknown-item";

        assert.deepEqual(prepareDesignDocument({ documentFormat: "ethicapp-design/v2", document }), {
            failure:        "document-invalid",
            documentErrors: [{ code: "unknown-type", path: "/phases/0/items/0/type" }],
        });
    });

    it("keeps the export's conversion warnings of a design the source stored as v1", () => {
        const prepared = prepareDesignDocument({
            documentFormat: "ethicapp-design/v2",
            document:       completeDesignV2(),
            manifestResult: {
                storedFormat:    "ethicapp-v1",
                upgradeWarnings: [{ code: "field-defaulted", path: "/phases/0/instructions" }],
            },
        });

        assert.deepEqual(prepared.upgradeWarnings,
            [{ code: "field-defaulted", path: "/phases/0/instructions" }]);
    });

    it("converts a v1 document and keeps its warnings by code and path only", () => {
        const prepared = prepareDesignDocument(
            { documentFormat: "ethicapp-v1", document: leftoverDesignV1() },
            { newKey: counterKeys() }
        );

        assert.equal(prepared.document.schemaVersion, "ethicapp-design/v2");
        assert.equal(prepared.document.title, "Bridge dilemma");
        assert.equal(prepared.document.metainfo, undefined);
        assert.deepEqual(prepared.upgradeWarnings,
            [{ code: "field-defaulted", path: "/phases/0/instructions" }]);
        assert.deepEqual(prepared.completenessErrors.map(error => error.code), ["empty-text"]);
    });

    it("fails a v1 document the conversion refuses or cannot read", () => {
        assert.deepEqual(prepareDesignDocument({
            documentFormat: "ethicapp-v1",
            document:       { schemaVersion: "ethicapp-design/v9" },
        }), {
            failure:        "upgrade-failed",
            documentErrors: [{ code: "unsupported-schema-version", path: "/schemaVersion" }],
        });
        assert.deepEqual(prepareDesignDocument({ documentFormat: "ethicapp-v1", document: "text" }), {
            failure:        "upgrade-failed",
            documentErrors: [{ code: "upgrade-failed", path: "" }],
        });
    });

    it("fails a converted v1 document with shape errors as upgrade-failed", () => {
        const prepared = prepareDesignDocument(
            { documentFormat: "ethicapp-v1", document: leftoverDesignV1() },
            { validate: () => ({ shapeErrors: [{ code: "x", path: "/a", value: "secret" }], completenessErrors: [] }) }
        );

        assert.deepEqual(prepared, { failure: "upgrade-failed", documentErrors: [{ code: "x", path: "/a" }] });
    });
});

describe("design import helpers (#1464)", () => {
    it("lists each enabled AI service id once, and those this installation lacks", () => {
        const document = completeDesignV2();
        document.phases[0].externalServices = { enabledServiceIds: ["tutor", "ghost"] };
        document.phases.push({ ...document.phases[0], externalServices: { enabledServiceIds: ["ghost", "other"] } });

        assert.deepEqual(enabledServiceIds(document), ["tutor", "ghost", "other"]);
        assert.deepEqual(unregisteredServiceIds(document, new Set(["tutor"])), ["ghost", "other"]);
        assert.deepEqual(enabledServiceIds(completeDesignV2()), []);
    });

    it("reads the case an envelope names, titling an included case from its envelope", () => {
        const packageCases = new Map([[CASE_UUID, { envelope: { title: "El caso del puente" } }]]);

        assert.equal(designCaseReference({ case: null }, packageCases), null);
        assert.deepEqual(designCaseReference({
            case: { caseUuid: CASE_UUID, included: true, envelope: `cases/${CASE_UUID}/envelope.json` },
        }, packageCases), { caseUuid: CASE_UUID, included: true, title: "El caso del puente" });
        assert.deepEqual(designCaseReference({
            case: { caseUuid:    CASE_UUID.toUpperCase(), included:    false, title:       "The pharmacy case",
                attribution: null, licenseCode: null },
        }, new Map()), { caseUuid: CASE_UUID, included: false, title: "The pharmacy case" });
    });

    it("titles a design from its envelope, or else from its document", () => {
        assert.equal(designTitle({ title: "" }, { title: "Doc" }), "");
        assert.equal(designTitle({ title: null }, { title: "Doc" }), "Doc");
        assert.equal(designTitle({ title: null }, null), "");
    });

    it("keeps only the tags usable for designs", () => {
        const row = (id, code, fields) => ({
            id, taxonomy_code:      "tx", category_code:      "cat", tag_code:           code,
            usable_for_cases:   true, usable_for_designs: true, is_active:          true, ...fields,
        });
        const tag = code => ({ taxonomyCode: "tx", taxonomyVersion: "1", categoryCode: "cat", tagCode: code });

        const result = classifyTags(
            [tag("both"), tag("case_only"), tag("missing")],
            [row(1, "both"), row(2, "case_only", { usable_for_designs: false })],
            "design"
        );

        assert.deepEqual(result.tagIds, [1]);
        assert.deepEqual(result.droppedTags.map(dropped => [dropped.tagCode, dropped.reason]), [
            ["case_only", "tag-not-usable"],
            ["missing", "tag-unknown"],
        ]);
        assert.throws(() => classifyTags([], [], "activity"), TypeError);
    });

    it("builds summary entries with every field, and left-out designs from the manifest", () => {
        assert.deepEqual(designSummaryEntry({
            sourceUuid:         CASE_UUID, uuid:               CASE_UUID, title:              null, outcome:            "imported",
            reasons:            ["tags-dropped", "case-missing", "tags-dropped"],
            missingCase:        { caseUuid: CASE_UUID, title: "T", included: false },
            completenessErrors: [{ code: "empty-text", path: "/title", phaseKey: "k" }],
        }), {
            sourceUuid:             CASE_UUID, uuid:                   CASE_UUID, title:                  "", outcome:                "imported",
            reasons:                ["case-missing", "tags-dropped"], droppedTags:            [], caseUuid:               null,
            missingCase:            { caseUuid: CASE_UUID, title: "T", included: false },
            upgradeWarnings:        [], completenessErrors:     [{ code: "empty-text", path: "/title" }],
            unregisteredServiceIds: [], documentErrors:         [],
        });
        assert.deepEqual(leftOutDesignEntry({
            designUuid:   CASE_UUID, title:        null, exported:     false, storedFormat: "unknown",
            errors:       [{ code: "invalid-document", path: "" }],
        }), {
            sourceUuid:             CASE_UUID, uuid:                   null, title:                  "", outcome:                "left-out",
            reasons:                ["not-exported"], droppedTags:            [], caseUuid:               null, missingCase:            null,
            upgradeWarnings:        [], completenessErrors:     [], unregisteredServiceIds: [],
            documentErrors:         [{ code: "invalid-document", path: "" }],
        });
    });
});
