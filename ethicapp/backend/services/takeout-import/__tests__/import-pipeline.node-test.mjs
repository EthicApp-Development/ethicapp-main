// The takeout import pipeline (#1463, #1464) with a fake reader, case
// importer and design importer: the package size limit it reads with, the
// progress it reports, the local cases it hands to the designs step, the
// summary it resolves to, and the failures that stop it.
/* global AbortController */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { CASE_IMPORT_ERROR_CODES } from "../case-importer.js";
import { createImportPipeline } from "../import-pipeline.js";
import { PACKAGE_READ_ERROR_CODES, PackageReadError } from "../package-errors.js";

const IMPORT = { id: "5d1c3f9e-2a4b-4c6d-8e0f-1a2b3c4d5e6f", userId: 7 };
const UUID_A = "3f2b8c1e-5a4d-4c6b-9e7f-1a2b3c4d5e6f";
const UUID_B = "0b7e3c9a-2d4f-4e1a-b5c6-7d8e9f0a1b2c";
const DESIGN_UUIDS = [
    "8d0f6a2c-1b3e-4f5a-8c7d-9e0f1a2b3c4d",
    "c4a1e7b2-6f3d-4a8e-9b0c-2d1e3f4a5b6c",
    "e6c3a9d4-8b5f-4c0a-9d2e-4f3a5b6c7d8e",
];
const LOCAL_CASES = new Map([[UUID_A, { id: 31, uuid: UUID_A, outcome: "imported" }]]);

function fakePackage() {
    return {
        format: "ethicapp-takeout/v1",
        cases:   [{ caseUuid: UUID_A }, { caseUuid: UUID_B }],
        designs: DESIGN_UUIDS.map(designUuid => ({ designUuid })),
        counts:  { cases: 2, designs: 3, leftOutDesigns: 1, activities: 4 },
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
            return { entries, localCases: LOCAL_CASES };
        },
    };
}

function designEntry(sourceUuid, outcome, unregisteredServiceIds = []) {
    return { ...entry(sourceUuid, outcome), unregisteredServiceIds };
}

// A design importer that reports each design of the package as imported,
// the second one with an unregistered AI service, then one left out.
function fakeDesignImporter(calls = []) {
    return {
        async importDesigns({ importRequest, pkg, localCases, onDesignDone }) {
            calls.push({ importRequest, localCases });
            const entries = [];
            for (const [index, item] of pkg.designs.entries()) {
                entries.push(designEntry(item.designUuid, "imported", index === 1 ? ["svc-x"] : []));
                await onDesignDone(entries.at(-1));
            }
            entries.push(designEntry(UUID_B, "left-out"));
            return { entries };
        },
    };
}

describe("takeout import pipeline (#1463, #1464)", () => {
    it("reads the package under the size limit, reports progress and returns the summary", async () => {
        const reads = [];
        const progress = [];
        const calls = [];
        const designCalls = [];
        const runImport = createImportPipeline({
            caseImporter:    fakeCaseImporter(calls),
            designImporter:  fakeDesignImporter(designCalls),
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
        assert.deepEqual(designCalls, [{ importRequest: IMPORT, localCases: LOCAL_CASES }]);
        assert.deepEqual(progress, [
            { stage: "validating", processedItems: 0, totalItems: 5 },
            { stage: "cases", processedItems: 0, totalItems: 5 },
            { stage: "cases", processedItems: 1, totalItems: 5 },
            { stage: "cases", processedItems: 2, totalItems: 5 },
            { stage: "designs", processedItems: 2, totalItems: 5 },
            { stage: "designs", processedItems: 3, totalItems: 5 },
            { stage: "designs", processedItems: 4, totalItems: 5 },
            { stage: "designs", processedItems: 5, totalItems: 5 },
            { stage: "finishing", processedItems: 5, totalItems: 5 },
        ]);
        assert.deepEqual(result, {
            summary: {
                schemaVersion:          "takeout-import-summary/v1",
                format:                 "ethicapp-takeout/v1",
                counts:                 { cases: 2, designs: 3, leftOutDesigns: 1, activities: 4 },
                cases:                  [entry(UUID_A, "imported"), entry(UUID_B, "imported")],
                designs:                [
                    designEntry(DESIGN_UUIDS[0], "imported"),
                    designEntry(DESIGN_UUIDS[1], "imported", ["svc-x"]),
                    designEntry(DESIGN_UUIDS[2], "imported"),
                    designEntry(UUID_B, "left-out"),
                ],
                droppedTags:            [],
                unregisteredServiceIds: ["svc-x"],
                outcomeCounts:          {
                    cases:      { "imported": 2, "imported-as-copy": 0, "already-present": 0, "failed": 0 },
                    designs:    {
                        "imported": 3, "imported-as-copy": 0, "already-present": 0, "failed": 0, "left-out": 1,
                    },
                    activities: { "not-imported": 4 },
                },
            },
        });
    });

    it("stops with IMPORT_CANCELLED when a progress report finds the import gone", async () => {
        let reports = 0;
        const runImport = createImportPipeline({
            caseImporter:    fakeCaseImporter(),
            designImporter:  fakeDesignImporter(),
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
            designImporter:  fakeDesignImporter(calls),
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

    it("stops before the designs when a report in the designs stage finds the import gone", async () => {
        const designCalls = [];
        const runImport = createImportPipeline({
            caseImporter:    fakeCaseImporter(),
            designImporter:  fakeDesignImporter(designCalls),
            readPackage:     async () => fakePackage(),
            maxPackageBytes: () => 1,
        });

        await assert.rejects(runImport({
            importRequest:  IMPORT,
            packagePath:    "p",
            signal:         new AbortController().signal,
            reportProgress: async report => report.stage !== "designs",
        }), { code: CASE_IMPORT_ERROR_CODES.IMPORT_CANCELLED });
        assert.deepEqual(designCalls, []);
    });

    it("needs a case importer and a design importer", () => {
        assert.throws(() => createImportPipeline({}), TypeError);
        assert.throws(() => createImportPipeline({ caseImporter: fakeCaseImporter() }), TypeError);
    });
});
