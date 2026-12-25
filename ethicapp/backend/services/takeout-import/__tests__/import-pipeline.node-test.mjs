// The takeout import pipeline (#1463) with a fake reader and case importer:
// the package size limit it reads with, the progress it reports, the summary
// it resolves to, and the failures that stop it.
/* global AbortController */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { CASE_IMPORT_ERROR_CODES } from "../case-importer.js";
import { createImportPipeline } from "../import-pipeline.js";
import { PACKAGE_READ_ERROR_CODES, PackageReadError } from "../package-errors.js";

const IMPORT = { id: "5d1c3f9e-2a4b-4c6d-8e0f-1a2b3c4d5e6f", userId: 7 };
const UUID_A = "3f2b8c1e-5a4d-4c6b-9e7f-1a2b3c4d5e6f";
const UUID_B = "0b7e3c9a-2d4f-4e1a-b5c6-7d8e9f0a1b2c";

function fakePackage() {
    return {
        format: "ethicapp-takeout/v1",
        cases:  [{ caseUuid: UUID_A }, { caseUuid: UUID_B }],
        counts: { cases: 2, designs: 3, leftOutDesigns: 1, activities: 4 },
    };
}

function entry(sourceUuid, outcome) {
    return { sourceUuid, uuid: sourceUuid, title: "T", outcome, reasons: [], droppedTags: [] };
}

// A case importer that reports each case of the package as imported.
function fakeCaseImporter(calls = []) {
    return {
        async importCases({ importRequest, pkg, onCaseDone }) {
            calls.push(importRequest);
            const entries = [];
            for (const item of pkg.cases) {
                entries.push(entry(item.caseUuid, "imported"));
                await onCaseDone(entries.at(-1));
            }
            return { entries, localCases: new Map() };
        },
    };
}

describe("takeout import pipeline (#1463)", () => {
    it("reads the package under the size limit, reports progress and returns the summary", async () => {
        const reads = [];
        const progress = [];
        const calls = [];
        const runImport = createImportPipeline({
            caseImporter:    fakeCaseImporter(calls),
            readPackage:     async (filePath, options) => {
                reads.push([filePath, options]);
                return fakePackage();
            },
            maxPackageBytes: () => 1234,
        });

        const result = await runImport({
            importRequest:  IMPORT,
            packagePath:    "/uploads/takeout-imports/7/x.zip",
            signal:         new AbortController().signal,
            reportProgress: async (report) => {
                progress.push(report);
                return true;
            },
        });

        assert.deepEqual(reads, [["/uploads/takeout-imports/7/x.zip", { maxPackageBytes: 1234 }]]);
        assert.deepEqual(calls, [IMPORT]);
        assert.deepEqual(progress, [
            { stage: "validating", processedItems: 0, totalItems: 5 },
            { stage: "cases", processedItems: 0, totalItems: 5 },
            { stage: "cases", processedItems: 1, totalItems: 5 },
            { stage: "cases", processedItems: 2, totalItems: 5 },
            { stage: "finishing", processedItems: 2, totalItems: 5 },
        ]);
        assert.deepEqual(result, {
            summary: {
                schemaVersion: "takeout-import-summary/v1",
                format:        "ethicapp-takeout/v1",
                counts:        { cases: 2, designs: 3, leftOutDesigns: 1, activities: 4 },
                cases:         [entry(UUID_A, "imported"), entry(UUID_B, "imported")],
                droppedTags:   [],
            },
        });
    });

    it("stops with IMPORT_CANCELLED when a progress report finds the import gone", async () => {
        let reports = 0;
        const runImport = createImportPipeline({
            caseImporter:    fakeCaseImporter(),
            readPackage:     async () => fakePackage(),
            maxPackageBytes: () => 1,
        });

        await assert.rejects(runImport({
            importRequest:  IMPORT,
            packagePath:    "p",
            signal:         new AbortController().signal,
            reportProgress: async () => {
                reports += 1;
                return reports < 3;
            },
        }), { code: CASE_IMPORT_ERROR_CODES.IMPORT_CANCELLED });
        assert.equal(reports, 3);
    });

    it("lets a reader failure through, before any case", async () => {
        const failure = new PackageReadError(PACKAGE_READ_ERROR_CODES.INVALID_MANIFEST);
        const calls = [];
        const runImport = createImportPipeline({
            caseImporter:    fakeCaseImporter(calls),
            readPackage:     async () => {
                throw failure;
            },
            maxPackageBytes: () => 1,
        });

        await assert.rejects(runImport({
            importRequest:  IMPORT,
            packagePath:    "p",
            signal:         new AbortController().signal,
            reportProgress: async () => true,
        }), failure);
        assert.deepEqual(calls, []);
    });

    it("needs a case importer", () => {
        assert.throws(() => createImportPipeline({}), TypeError);
    });
});
