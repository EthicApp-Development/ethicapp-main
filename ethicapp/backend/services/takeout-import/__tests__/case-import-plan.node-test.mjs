// The pure parts of the case import (#1463): the UUID v5 of a copy, the
// author, video, document and tag plans of a case envelope, and the import
// summary's shape.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
    IMPORT_COPY_UUID_NAMESPACE,
    accountAuthorName,
    classifyCaseTags,
    derivedItemUuid,
    importedAuthorEmail,
    legacyAuthorOf,
    planCaseAuthors,
    planCaseDocuments,
    planCaseVideos,
    uuidV5,
} from "../case-import-plan.js";
import {
    buildImportSummary,
    caseSummaryEntry,
    CASE_IMPORT_REASONS,
    IMPORT_SUMMARY_SCHEMA_VERSION,
} from "../import-summary.js";

const SOURCE_UUID = "3f2b8c1e-5a4d-4c6b-9e7f-1a2b3c4d5e6f";

describe("case import plan (#1463)", () => {
    it("computes UUIDs v5 as RFC 9562 defines them", () => {
        // RFC 9562, appendix A.4: the DNS namespace and "www.example.com".
        assert.equal(uuidV5("6ba7b810-9dad-11d1-80b4-00c04fd430c8", "www.example.com"),
            "2ed6657d-e927-568b-95e1-2665a8aea6a2");
        assert.throws(() => uuidV5("not-a-uuid", "name"), TypeError);
    });

    it("derives a copy's UUID from the teacher, the item kind and the package's UUID only", () => {
        const first = derivedItemUuid({ userId: 7, kind: "case", sourceUuid: SOURCE_UUID });
        assert.match(first, /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
        assert.equal(derivedItemUuid({ userId: "7", kind: "case", sourceUuid: SOURCE_UUID.toUpperCase() }), first);
        assert.notEqual(derivedItemUuid({ userId: 8, kind: "case", sourceUuid: SOURCE_UUID }), first);
        assert.notEqual(derivedItemUuid({ userId: 7, kind: "design", sourceUuid: SOURCE_UUID }), first);
        assert.notEqual(first, SOURCE_UUID);
        // The namespace and the name are part of the contract: a later import
        // must find the copy an earlier one made.
        assert.equal(IMPORT_COPY_UUID_NAMESPACE, "833f68e2-2a2c-44cf-a8ad-633d85b537e1");
        assert.equal(first, uuidV5(IMPORT_COPY_UUID_NAMESPACE, `takeout-import/user/7/case/${SOURCE_UUID}`));
        assert.throws(() => derivedItemUuid({ userId: 7, kind: "activity", sourceUuid: SOURCE_UUID }), TypeError);
        assert.throws(() => derivedItemUuid({ userId: 0, kind: "case", sourceUuid: SOURCE_UUID }), TypeError);
    });

    it("names the teacher's own author entry from the account", () => {
        assert.deepEqual(accountAuthorName({ firstname: " Nora ", lastname: "Nueva", name: "N" }),
            { firstname: "Nora", lastname: "Nueva" });
        assert.deepEqual(accountAuthorName({ firstname: null, lastname: "", name: " Nora Nueva " }),
            { firstname: "Nora Nueva", lastname: "" });
        assert.deepEqual(accountAuthorName({}), { firstname: "", lastname: "" });
    });

    it("gives authors without an email an address of the .invalid domain", () => {
        assert.equal(importedAuthorEmail(42), "takeout-author-42@imported.invalid");
    });

    it("keeps the authors' order, one primary and one teacher entry", () => {
        const planned = planCaseAuthors([
            { firstname: "Pedro", lastname: "Soto", primary: false, isTeacher: false },
            { firstname: "Ana", lastname: "Rojas", primary: true, isTeacher: true },
            { firstname: "Ana", lastname: "R.", primary: true, isTeacher: true },
            { firstname: "Luz", lastname: "Mena", primary: true, isTeacher: false },
        ]);

        assert.deepEqual(planned, [
            { firstname: "Pedro", lastname: "Soto", order: 1, primary: false, isTeacher: false },
            { firstname: "Ana", lastname: "Rojas", order: 2, primary: true, isTeacher: true },
            { firstname: "Luz", lastname: "Mena", order: 3, primary: false, isTeacher: false },
        ]);
        assert.equal(legacyAuthorOf(planned).firstname, "Ana");
        assert.equal(legacyAuthorOf(planned.filter(author => !author.primary)).firstname, "Pedro");
        assert.equal(legacyAuthorOf([]), null);
        assert.deepEqual(planCaseAuthors(undefined), []);
    });

    it("keeps videos and documents in order, each once", () => {
        assert.deepEqual(planCaseVideos([
            { youtubeVideoId: "dQw4w9WgXcQ" },
            { youtubeVideoId: "aaaaaaaaaaa" },
            { youtubeVideoId: "dQw4w9WgXcQ" },
        ]), ["dQw4w9WgXcQ", "aaaaaaaaaaa"]);
        const drive = { kind: "drive_file", product: "document", externalId: "1".repeat(25), resourceKey: null };
        const published = { kind: "published", product: "spreadsheets", externalId: `2PACX-${"a".repeat(25)}`, resourceKey: null };
        assert.deepEqual(planCaseDocuments([drive, published, drive]), [
            { kind: "drive_file", product: "document", id: "1".repeat(25), resourceKey: null },
            { kind: "published", product: "spreadsheets", id: `2PACX-${"a".repeat(25)}`, resourceKey: null },
        ]);
    });

    it("keeps active case tags by code and drops the rest with a reason", () => {
        const tag = (tagCode, categoryCode = "professional_ethics") => ({
            taxonomyCode: "ethicapp_default", taxonomyVersion: "9.9.9", categoryCode, tagCode,
        });
        const row = (id, tagCode, fields = {}) => ({
            id, taxonomy_code:    "ethicapp_default", category_code:    "professional_ethics", tag_code:         tagCode,
            usable_for_cases: true, is_active:        true, ...fields,
        });

        const result = classifyCaseTags(
            [tag("engineering_ethics"), tag("engineering_ethics"), tag("gone"), tag("inactive"),
                tag("design_only"), tag("engineering_ethics", "other_category")],
            [row(3, "engineering_ethics"), row(4, "inactive", { is_active: false }),
                row(5, "design_only", { usable_for_cases: false })]
        );

        assert.deepEqual(result.tagIds, [3]);
        assert.deepEqual(result.droppedTags.map(dropped => [dropped.categoryCode, dropped.tagCode, dropped.reason]), [
            ["professional_ethics", "gone", "tag-unknown"],
            ["professional_ethics", "inactive", "tag-not-usable"],
            ["professional_ethics", "design_only", "tag-not-usable"],
            ["other_category", "engineering_ethics", "tag-unknown"],
        ]);
        assert.equal("taxonomyVersion" in result.droppedTags[0], false);
    });
});

describe("takeout import summary (#1463)", () => {
    it("orders reasons and lists each dropped tag once", () => {
        const dropped = { taxonomyCode: "t", categoryCode: "c", tagCode: "x", reason: "tag-unknown" };
        const first = caseSummaryEntry({
            sourceUuid: SOURCE_UUID,
            uuid:       SOURCE_UUID,
            title:      "El caso del puente",
            outcome:    "imported",
            reasons:    [CASE_IMPORT_REASONS.TAGS_DROPPED, CASE_IMPORT_REASONS.PDF_MISSING,
                CASE_IMPORT_REASONS.TAGS_DROPPED],
            droppedTags: [dropped],
        });
        const second = caseSummaryEntry({
            sourceUuid: "0b7e3c9a-2d4f-4e1a-b5c6-7d8e9f0a1b2c",
            uuid:       undefined,
            title:      "Otro",
            outcome:    "failed",
            reasons:    [CASE_IMPORT_REASONS.LICENSE_UNKNOWN],
        });
        const third = caseSummaryEntry({ ...first, droppedTags: [dropped] });

        const summary = buildImportSummary({
            format: "ethicapp-takeout/v2",
            counts: { cases: 3, designs: 2, leftOutDesigns: 1, activities: 4 },
            cases:  [first, second, third],
        });

        assert.deepEqual(summary, {
            schemaVersion: IMPORT_SUMMARY_SCHEMA_VERSION,
            format:        "ethicapp-takeout/v2",
            counts:        { cases: 3, designs: 2, leftOutDesigns: 1, activities: 4 },
            cases:         [
                {
                    sourceUuid:  SOURCE_UUID,
                    uuid:        SOURCE_UUID,
                    title:       "El caso del puente",
                    outcome:     "imported",
                    reasons:     ["pdf-missing", "tags-dropped"],
                    droppedTags: [dropped],
                },
                {
                    sourceUuid:  "0b7e3c9a-2d4f-4e1a-b5c6-7d8e9f0a1b2c",
                    uuid:        null,
                    title:       "Otro",
                    outcome:     "failed",
                    reasons:     ["license-unknown"],
                    droppedTags: [],
                },
                third,
            ],
            droppedTags:   [dropped],
            outcomeCounts: {
                cases:   { "imported": 2, "imported-as-copy": 0, "already-present": 0, "failed": 1 },
                designs: {
                    "imported": 0, "imported-as-copy": 0, "already-present": 0, "failed": 0, "left-out": 0,
                },
                activities: { "not-imported": 4 },
            },
        });
        assert.equal("designs" in summary, false);
        assert.deepEqual(buildImportSummary({ format: "f", counts: {}, cases: [], designs: [] }).designs, []);
    });
});
