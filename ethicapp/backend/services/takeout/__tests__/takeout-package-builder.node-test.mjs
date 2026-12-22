// The assembly of a takeout package (#1302, epic #1296; ethicapp-takeout/v2,
// #1332) with fake builders and a temporary uploads root: the zip it writes,
// the manifest, the checks before writing (representations left out, invalid
// documents refused, inconsistent paths), the activity exporter interface,
// and the zip writer's streaming.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { URL } from "node:url";
import { unzipSync } from "fflate";

import {
    GENERIC_ACTIVITY_FORMAT,
    assertActivityExporter,
    genericActivityExporter,
} from "../activity-exporter.js";
import { packageRepresentation } from "../content-cases.js";
import {
    FALLBACK_TEACHER_NAME,
    TEACHER_NAME_SQL,
    createTakeoutPackageBuilder,
    teacherDisplayName,
} from "../takeout-package-builder.js";
import {
    assertPackageConsistency,
    packagePathsOf,
    reconcileCaseEntries,
} from "../takeout-package-contents.js";
import { loadTakeoutSchemas } from "../takeout-schemas.js";
import { createZipFileWriter } from "../zip-file-writer.js";
import { completeDesignV2 } from "./takeout-design-fixtures.mjs";
import { compressionMethods, readTakeoutPackage } from "./takeout-package-reader.mjs";

const EXAMPLES_URL = new URL("../../../../../canonical-schemas/takeout/examples/", import.meta.url);
const example = relativePath => JSON.parse(fs.readFileSync(new URL(relativePath, EXAMPLES_URL), "utf8"));

const silentLogger = { info() {}, warn() {}, error() {} };

const TEACHER = 7;
const REQUEST_ID = "5d1c3f9e-2a4b-4c6d-8e0f-1a2b3c4d5e6f";
const BASE_URL = "https://ethicapp.example.org";
const NOW = Date.parse("2026-12-20T10:15:00.000Z");
const CASE_UUID = "3f2b8c1e-5a4d-4c6b-9e7f-1a2b3c4d5e6f";
const UNREADABLE_CASE_UUID = "7a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
const SECRET_VALUE = "value-that-must-not-be-logged";

function recordingLogger() {
    const lines = [];
    const record = (...args) => lines.push(JSON.stringify(args));
    return { lines, info: record, warn: record, error: record };
}

// A representation as the PDF render worker stores it, for case `uuid`.
function storedRepresentation(uuid) {
    const page = number => ({
        sequenceNumber: number,
        pageNumber:     number,
        contentType:    "image/png",
        width:          1275,
        height:         1650,
        url:            `/uploads/cases/17/rendered/page-${number}.png`,
        packagePath:    `rendered/page-${number}.png`,
        storagePath:    `/uploads/cases/17/rendered/page-${number}.png`,
        sha256:         "a".repeat(64),
        byteCount:      120000,
    });
    return {
        schemaVersion: "case-document-representation/v1",
        kind:          "ethical_case_document",
        metadata:      {
            caseUuid:  uuid,
            title:     "El caso del puente",
            author:    { firstname: "Ana", lastname: "Rojas", email: "ana@example.org" },
            createdAt: "2026-03-02T14:05:00.000Z",
            updatedAt: "2026-03-10T09:30:00.000Z",
            source:    {
                format:      "pdf",
                contentType: "application/pdf",
                sha256:      "b".repeat(64),
                byteCount:   482113,
                pageCount:   2,
                storagePath: "/uploads/cases/17/case.pdf",
                packagePath: "source/case.pdf",
            },
            imageRepresentation: {
                status:      "completed",
                format:      "png",
                resolution:  { dpi: 150, unit: "dpi" },
                generatedAt: "2026-03-10T09:31:00.000Z",
                renderer:    "poppler-utils pdftoppm",
            },
        },
        content: {
            text: {
                contentType: "text/plain",
                content:     "El caso del puente...",
                extractedAt: "2026-03-10T09:31:00.000Z",
                extractor:   "poppler-utils pdftotext -layout",
                sha256:      "c".repeat(64),
            },
            images: [page(1), page(2)],
        },
    };
}

/**
 * The entries a case builder lists for case `uuid`, with its files written
 * under `root`: its PDF unless `pdf` is false, and a representation with two
 * pages, which `representation` may replace.
 */
function caseEntries(root, uuid, { pdf = true, representation } = {}) {
    const directory = `cases/${uuid}`;
    const sourceDirectory = path.join(root, "cases", uuid);
    fs.mkdirSync(path.join(sourceDirectory, "rendered"), { recursive: true });
    const files = [];
    if (pdf) {
        fs.writeFileSync(path.join(sourceDirectory, "case.pdf"), `%PDF-1.7 ${uuid}`);
        files.push({
            path:       `${directory}/source/case.pdf`,
            kind:       "case_pdf",
            mediaType:  "application/pdf",
            sourceFile: path.join(sourceDirectory, "case.pdf"),
        });
    }
    const pages = [1, 2].map((number) => {
        const sourceFile = path.join(sourceDirectory, "rendered", `page-${number}.png`);
        fs.writeFileSync(sourceFile, randomBytes(2048));
        return {
            path:      `${directory}/rendered/page-${number}.png`,
            kind:      "case_rendered_page",
            mediaType: "image/png",
            sourceFile,
        };
    });
    const envelope = structuredClone(example("takeout-case-envelope-v1/own-case.json"));
    envelope.caseUuid = uuid;
    envelope.lineage.originalCaseUuid = null;
    envelope.lineage.importedFromCaseUuid = null;
    envelope.files = {
        pdf:            pdf ? `${directory}/source/case.pdf` : null,
        representation: `${directory}/representation.json`,
        renderedPages:  pages.map(page => page.path),
    };
    return [
        { path: `${directory}/envelope.json`, kind: "case_envelope", mediaType: "application/json", document: envelope },
        ...files,
        {
            path:      `${directory}/representation.json`,
            kind:      "case_representation",
            mediaType: "application/json",
            document:  representation ?? packageRepresentation(storedRepresentation(uuid), {
                exportedAt: new Date(NOW).toISOString(),
                baseUrl:    BASE_URL,
            }),
        },
        ...pages,
    ];
}

const LEFT_OUT_DESIGN_UUID = "e6c3a9d4-8b5f-4c0a-9d2e-4f3a5b6c7d8e";

// What the design builder gives: one exported design on the teacher's own
// case and, with `leftOut`, one design listed as not exported.
function designResult({ document = completeDesignV2(), leftOut = false } = {}) {
    const envelope = structuredClone(example("takeout-design-envelope-v2/design-with-own-case.json"));
    envelope.title = document.title;
    const designs = [{
        designUuid:         envelope.designUuid,
        title:              document.title,
        exported:           true,
        document:           envelope.document,
        storedFormat:       "ethicapp-design/v2",
        upgradeWarnings:    [],
        complete:           true,
        completenessErrors: [],
    }];
    if (leftOut) {
        designs.push({
            designUuid:   LEFT_OUT_DESIGN_UUID,
            title:        "Old design",
            exported:     false,
            storedFormat: "ethicapp-v1",
            errors:       [{ code: "unique-key", path: "/phases/0/items/0/key" }],
        });
    }
    return {
        entries: [
            { path: `designs/${envelope.designUuid}/envelope.json`, kind: "design_envelope", mediaType: "application/json", document: envelope },
            { path: envelope.document, kind: "design_document", mediaType: "application/json", document },
        ],
        designs,
    };
}

// Two activities of the generic item model, as ethicapp-activity-export/v2
// documents; the second one is a copy of the first with a session of its own.
function activityEntries() {
    const second = example("ethicapp-activity-export-v2/team-discussion.json");
    second.session.id += 1;
    second.session.name = "Second activity";
    return [
        example("ethicapp-activity-export-v2/team-discussion.json"),
        second,
    ].map((document, index) => ({
        path:      `activities/${index + 1}/activity.json`,
        kind:      "activity_document",
        mediaType: "application/json",
        document,
    }));
}

describe("takeout package assembly (#1302)", () => {
    let root;
    let outputPath;
    let calls;

    beforeEach(() => {
        root = fs.mkdtempSync(path.join(os.tmpdir(), "ethicapp-takeout-package-"));
        outputPath = path.join(root, "package.zip.partial");
        calls = [];
    });

    afterEach(() => {
        fs.rmSync(root, { recursive: true, force: true });
    });

    function fakeDb(userRows = [{ firstname: "Ana", lastname: "Rojas", name: "Ana Rojas" }]) {
        return async (sql, params) => {
            calls.push({ sql, params });
            assert.equal(sql, TEACHER_NAME_SQL);
            return userRows;
        };
    }

    function makeBuilder({
        cases = () => caseEntries(root, CASE_UUID),
        designs = () => designResult(),
        activities = () => activityEntries(),
        activityFormat = GENERIC_ACTIVITY_FORMAT,
        activitySchemaFile = genericActivityExporter.schemaFile,
        dbQuery = fakeDb(),
        logger = silentLogger,
        baseUrl = BASE_URL,
    } = {}) {
        return createTakeoutPackageBuilder({
            baseUrl,
            dbQuery,
            uploadsPath: root,
            now:         () => NOW,
            logger,
            builders:    {
                buildCaseEntries: async (options) => {
                    calls.push({ builder: "cases", options });
                    return { entries: cases() };
                },
                buildDesignEntries: async (options) => {
                    calls.push({ builder: "designs", options });
                    return designs();
                },
            },
            activityExporter: {
                format:               activityFormat,
                schemaFile:           activitySchemaFile,
                buildActivityEntries: async (options) => {
                    calls.push({ builder: "activities", options });
                    return { entries: activities() };
                },
            },
        });
    }

    const request = (fields = {}) => ({ id: REQUEST_ID, userId: TEACHER, ...fields });

    it("writes every entry and a manifest that lists them, each validated and consistent", async () => {
        const result = await makeBuilder()({ request: request(), outputPath });

        const { manifest, files, json } = readTakeoutPackage(fs.readFileSync(outputPath));
        assert.equal(result.entryCount, manifest.entries.length);
        assert.equal(manifest.entries.length, 1 + 1 + 1 + 2 + 2 + 2);
        assert.equal(manifest.schemaVersion, "takeout-manifest/v2");
        assert.equal(manifest.format, "ethicapp-takeout/v2");
        assert.equal(manifest.activityFormat, "ethicapp-activity-export/v2");
        assert.equal(manifest.generatedAt, "2026-12-20T10:15:00.000Z");
        assert.deepEqual(manifest.source, { baseUrl: BASE_URL });
        assert.deepEqual(manifest.teacher, { name: "Ana Rojas" });
        assert.deepEqual(manifest.designs, designResult().designs);
        assert.deepEqual(json(manifest.designs[0].document), completeDesignV2());
        assert.deepEqual(
            Buffer.from(files[`cases/${CASE_UUID}/source/case.pdf`]).toString(),
            `%PDF-1.7 ${CASE_UUID}`
        );
        assert.deepEqual(
            Buffer.from(files[`cases/${CASE_UUID}/rendered/page-2.png`]),
            fs.readFileSync(path.join(root, "cases", CASE_UUID, "rendered", "page-2.png"))
        );
        assert.equal(json("activities/2/activity.json").session.name, "Second activity");
        assert.equal(JSON.stringify(manifest).includes("@"), false, "no email in the manifest");
    });

    it("calls each builder once, with the teacher, the configured base URL and one export time", async () => {
        await makeBuilder()({ request: request(), outputPath });

        const byBuilder = Object.fromEntries(calls.filter(call => call.builder).map(call => [call.builder, call.options]));
        assert.equal(byBuilder.cases.userId, TEACHER);
        assert.equal(byBuilder.cases.baseUrl, BASE_URL);
        assert.equal(byBuilder.cases.uploadsPath, root);
        assert.equal(new Date(byBuilder.cases.now()).getTime(), NOW);
        assert.equal(byBuilder.designs.userId, TEACHER);
        assert.equal(byBuilder.designs.logger, silentLogger);
        assert.equal(byBuilder.activities.userId, TEACHER);
        assert.equal(new Date(byBuilder.activities.now()).getTime(), NOW);
        assert.deepEqual(calls.find(call => call.sql).params, [TEACHER]);
    });

    it("leaves out a representation whose PDF could not be read, with its pages, and keeps the envelope", async () => {
        const builder = makeBuilder({
            cases: () => [
                ...caseEntries(root, CASE_UUID),
                ...caseEntries(root, UNREADABLE_CASE_UUID, { pdf: false }),
            ],
        });

        await builder({ request: request(), outputPath });

        const { files, json } = readTakeoutPackage(fs.readFileSync(outputPath));
        assert.deepEqual(json(`cases/${UNREADABLE_CASE_UUID}/envelope.json`).files, {
            pdf:            null,
            representation: null,
            renderedPages:  [],
        });
        const left = Object.keys(files).filter(name => name.startsWith(`cases/${UNREADABLE_CASE_UUID}/`));
        assert.deepEqual(left, [`cases/${UNREADABLE_CASE_UUID}/envelope.json`]);
        assert.ok(files[`cases/${CASE_UUID}/representation.json`]);
        assert.equal(json(`cases/${CASE_UUID}/envelope.json`).files.renderedPages.length, 2);
    });

    it("leaves out a representation that does not validate, with its pages", async () => {
        const invalid = packageRepresentation(storedRepresentation(CASE_UUID), {
            exportedAt: new Date(NOW).toISOString(),
            baseUrl:    BASE_URL,
        });
        invalid.metadata.author.firstname = "";
        const builder = makeBuilder({ cases: () => caseEntries(root, CASE_UUID, { representation: invalid }) });

        await builder({ request: request(), outputPath });

        const { files, json } = readTakeoutPackage(fs.readFileSync(outputPath));
        assert.deepEqual(json(`cases/${CASE_UUID}/envelope.json`).files, {
            pdf:            `cases/${CASE_UUID}/source/case.pdf`,
            representation: null,
            renderedPages:  [],
        });
        assert.equal(files[`cases/${CASE_UUID}/representation.json`], undefined);
        assert.equal(files[`cases/${CASE_UUID}/rendered/page-1.png`], undefined);
    });

    it("lists a design the builder left out, without failing the package", async () => {
        await makeBuilder({ designs: () => designResult({ leftOut: true }) })({ request: request(), outputPath });

        const { manifest, files } = readTakeoutPackage(fs.readFileSync(outputPath));
        const leftOut = manifest.designs.find(design => !design.exported);
        assert.equal(leftOut.designUuid, LEFT_OUT_DESIGN_UUID);
        assert.deepEqual(leftOut.errors, [{ code: "unique-key", path: "/phases/0/items/0/key" }]);
        assert.equal(Object.keys(files).some(name => name.includes(LEFT_OUT_DESIGN_UUID)), false);
    });

    it("fails on a design document without the v2 shape, which only a builder bug would write", async () => {
        const v1Document = { type: "semantic_differential", title: "Old", metainfo: { title: "Old" }, phases: [] };
        await assert.rejects(
            makeBuilder({ designs: () => designResult({ document: v1Document }) })({ request: request(), outputPath }),
            { code: "INVALID_PACKAGE_ENTRY" }
        );
    });

    it("fails on an activity document of another format than the exporter's", async () => {
        for (const format of ["ethicapp-activity-export/v1", "ethicapp-activity-export/v3", undefined]) {
            const builder = makeBuilder({
                activities: () => {
                    const [entry] = activityEntries();
                    entry.document.schemaVersion = format;
                    return [entry];
                },
            });
            await assert.rejects(builder({ request: request(), outputPath }),
                { code: "INVALID_PACKAGE_ENTRY" }, String(format));
        }
    });

    it("writes v2 activity documents, each validated, and names v2 in the manifest (#1379)", async () => {
        await makeBuilder()({ request: request(), outputPath });

        const { manifest, json } = readTakeoutPackage(fs.readFileSync(outputPath));
        assert.equal(manifest.activityFormat, "ethicapp-activity-export/v2");
        assert.deepEqual(json("activities/1/activity.json"),
            example("ethicapp-activity-export-v2/team-discussion.json"));

        await makeBuilder({ activities: () => [] })({ request: request(), outputPath });
        assert.equal(readTakeoutPackage(fs.readFileSync(outputPath)).manifest.activityFormat,
            "ethicapp-activity-export/v2", "a package without activities");
    });

    it("fails on a v2 activity document that does not validate", async () => {
        const [invalid] = activityEntries();
        invalid.document.responses[0].iteration = 0;
        await assert.rejects(makeBuilder({ activities: () => [invalid] })({ request: request(), outputPath }),
            { code: "INVALID_PACKAGE_ENTRY" });

        const [withoutSnapshot] = activityEntries();
        withoutSnapshot.document.design.snapshot = null;
        await assert.rejects(makeBuilder({ activities: () => [withoutSnapshot] })({ request: request(), outputPath }),
            { code: "INVALID_PACKAGE_ENTRY" });
    });

    it("fails when the activity exporter names a format the manifest does not know", async () => {
        const builder = makeBuilder({
            activityFormat: "ethicapp-activity-export/v9",
            activities:     () => [],
        });
        await assert.rejects(builder({ request: request(), outputPath }), { code: "INVALID_PACKAGE_ENTRY" });
    });

    it("writes a package with no case, design or activity", async () => {
        const builder = makeBuilder({
            cases:      () => [],
            designs:    () => ({ entries: [], designs: [] }),
            activities: () => [],
        });

        await builder({ request: request(), outputPath });

        const { manifest, files } = readTakeoutPackage(fs.readFileSync(outputPath));
        assert.deepEqual(manifest.entries, []);
        assert.deepEqual(manifest.designs, []);
        assert.deepEqual(Object.keys(files), ["manifest.json"]);
    });

    it("fails on a JSON entry that does not validate, logging where but not the value", async () => {
        const logger = recordingLogger();
        const builder = makeBuilder({
            activities: () => {
                const [entry] = activityEntries();
                entry.document.session.status = SECRET_VALUE;
                return [entry];
            },
            logger,
        });

        await assert.rejects(builder({ request: request(), outputPath }), { code: "INVALID_PACKAGE_ENTRY" });
        assert.ok(logger.lines.some(line => line.includes("activities/1/activity.json")));
        assert.equal(logger.lines.some(line => line.includes(SECRET_VALUE)), false);
    });

    it("fails on an envelope that does not validate", async () => {
        const builder = makeBuilder({
            cases: () => {
                const entries = caseEntries(root, CASE_UUID);
                entries[0].document.title = 42;
                return entries;
            },
        });

        await assert.rejects(builder({ request: request(), outputPath }), { code: "INVALID_PACKAGE_ENTRY" });
    });

    it("fails when a document names a path that is not in the package", async () => {
        // A design on the teacher's own case, without that case.
        await assert.rejects(makeBuilder({ cases: () => [] })({ request: request(), outputPath }),
            { code: "PACKAGE_INCONSISTENT" });
    });

    it("fails without a valid public base URL or a teacher, before listing anything", async () => {
        const logger = recordingLogger();
        for (const baseUrl of [null, "", "https://ethicapp.example.org/path", "ftp://example.org"]) {
            await assert.rejects(makeBuilder({ baseUrl, logger })({ request: request(), outputPath }),
                (error) => {
                    assert.equal(error.code, "PUBLIC_BASE_URL_NOT_CONFIGURED");
                    assert.equal(error.message.includes("example.org"), false);
                    return true;
                });
        }
        await assert.rejects(makeBuilder({ dbQuery: fakeDb([]) })({ request: request(), outputPath }),
            { code: "TEACHER_NOT_FOUND" });
        assert.equal(calls.some(call => call.builder), false);
        assert.equal(fs.existsSync(outputPath), false);
    });

    it("fails with the file system's error when a file disappears before it is copied", async () => {
        const builder = makeBuilder({
            cases: () => {
                const entries = caseEntries(root, CASE_UUID);
                fs.rmSync(path.join(root, "cases", CASE_UUID, "rendered", "page-2.png"));
                return entries;
            },
        });

        await assert.rejects(builder({ request: request(), outputPath }), { code: "ENOENT" });
    });

    it("loads every schema it applies", () => {
        assert.doesNotThrow(() => loadTakeoutSchemas());
    });
});

describe("takeout activity exporter (#1332)", () => {
    it("is the generic item model's exporter, whose format the manifest knows (#1379)", () => {
        assert.equal(genericActivityExporter.format, "ethicapp-activity-export/v2");
        assert.equal(genericActivityExporter.schemaFile, "takeout/ethicapp-activity-export-v2.schema.json");
        assert.equal(typeof genericActivityExporter.buildActivityEntries, "function");
        assert.equal(assertActivityExporter(genericActivityExporter), genericActivityExporter);
        const manifestSchema = JSON.parse(fs.readFileSync(
            new URL("../../../../../canonical-schemas/takeout/takeout-manifest-v2.schema.json", import.meta.url),
            "utf8"
        ));
        // The exporter's format, and v1, which packages already distributed
        // name (#1380 keeps it in the enum; nothing writes it any more).
        assert.deepEqual(manifestSchema.properties.activityFormat.enum,
            [genericActivityExporter.format, "ethicapp-activity-export/v1"]);
        assert.doesNotThrow(() => createTakeoutPackageBuilder({ baseUrl: BASE_URL }),
            "the package builder's default exporter");
    });

    it("refuses an exporter without its format, schema or builder", () => {
        const builder = async () => ({ entries: [] });
        for (const exporter of [
            null,
            { schemaFile: "a.json", buildActivityEntries: builder },
            { format: "x/v1", buildActivityEntries: builder },
            { format: "x/v1", schemaFile: "a.json" },
        ]) {
            assert.throws(() => assertActivityExporter(exporter), TypeError);
            assert.throws(() => createTakeoutPackageBuilder({ baseUrl: BASE_URL, activityExporter: exporter }),
                TypeError);
        }
    });
});

describe("takeout package contents (#1302)", () => {
    const envelopeOf = entries => entries.find(entry => entry.kind === "case_envelope");

    it("finds every packagePath of a document", () => {
        assert.deepEqual(
            packagePathsOf({ a: { packagePath: "x" }, b: [{ packagePath: "y" }, { c: { packagePath: 3 } }] }),
            ["x", "y"]
        );
    });

    it("keeps the entries as they are when every representation can go in", () => {
        const root = fs.mkdtempSync(path.join(os.tmpdir(), "ethicapp-takeout-contents-"));
        try {
            const entries = caseEntries(root, CASE_UUID);
            assert.equal(reconcileCaseEntries(entries, silentLogger), entries);
        } finally {
            fs.rmSync(root, { recursive: true, force: true });
        }
    });

    it("does not change the builder's envelope in place", () => {
        const root = fs.mkdtempSync(path.join(os.tmpdir(), "ethicapp-takeout-contents-"));
        try {
            const entries = caseEntries(root, CASE_UUID, { pdf: false });
            const before = structuredClone(envelopeOf(entries).document);
            const reconciled = reconcileCaseEntries(entries, silentLogger);
            assert.deepEqual(envelopeOf(entries).document, before);
            assert.equal(envelopeOf(reconciled).document.files.representation, null);
        } finally {
            fs.rmSync(root, { recursive: true, force: true });
        }
    });

    it("refuses duplicate paths, the manifest's path and entries without content", () => {
        const json = (entryPath, extra = {}) => ({ path: entryPath, kind: "activity_document", mediaType: "application/json", document: {}, ...extra });
        assert.throws(() => assertPackageConsistency([json("activities/1/activity.json"), json("activities/1/activity.json")]),
            { code: "PACKAGE_INCONSISTENT" });
        assert.throws(() => assertPackageConsistency([json("manifest.json")]), { code: "PACKAGE_INCONSISTENT" });
        assert.throws(() => assertPackageConsistency([{ path: "cases/x/source/case.pdf", kind: "case_pdf", mediaType: "application/pdf" }]),
            { code: "PACKAGE_INCONSISTENT" });
        assert.doesNotThrow(() => assertPackageConsistency([json("activities/1/activity.json")]));
    });
});

describe("takeout teacher name (#1302)", () => {
    it("names the teacher by first and last name, else the legacy name", () => {
        assert.equal(teacherDisplayName({ firstname: " Ana ", lastname: "Rojas", name: "x" }), "Ana Rojas");
        assert.equal(teacherDisplayName({ firstname: null, lastname: null, name: "Ana R." }), "Ana R.");
        assert.equal(teacherDisplayName({ firstname: "", lastname: " ", name: "" }), FALLBACK_TEACHER_NAME);
    });

});

describe("zip file writer (#1302)", () => {
    let root;

    beforeEach(() => {
        root = fs.mkdtempSync(path.join(os.tmpdir(), "ethicapp-zip-writer-"));
    });

    afterEach(() => {
        fs.rmSync(root, { recursive: true, force: true });
    });

    it("streams a file larger than its read chunks, stored, and deflates bytes", async () => {
        const large = randomBytes(1024 * 1024 + 17);
        fs.writeFileSync(path.join(root, "large.png"), large);
        const outputPath = path.join(root, "out.zip");
        const writer = createZipFileWriter(outputPath, { mtime: new Date(NOW) });

        const copied = await writer.addFile("a/large.png", path.join(root, "large.png"));
        const json = await writer.addBytes("a/doc.json", Buffer.from(JSON.stringify({ x: "y".repeat(5000) })));
        await writer.finish();

        const bytes = fs.readFileSync(outputPath);
        const files = unzipSync(bytes);
        assert.deepEqual(Buffer.from(files["a/large.png"]), large);
        assert.equal(copied.byteCount, large.length);
        assert.equal(json.byteCount, 5000 + 8);
        const methods = compressionMethods(bytes);
        assert.equal(methods.get("a/large.png"), 0);
        assert.equal(methods.get("a/doc.json"), 8);
        assert.ok(bytes.length < large.length + 2000, "the JSON entry is deflated");
    });

    it("leaves the archive usable when a file cannot be opened, and can be aborted", async () => {
        const outputPath = path.join(root, "out.zip");
        const writer = createZipFileWriter(outputPath);

        await assert.rejects(writer.addFile("missing.pdf", path.join(root, "missing.pdf")), { code: "ENOENT" });
        await writer.addBytes("doc.json", Buffer.from("{}"));
        await writer.finish();
        assert.deepEqual(Object.keys(unzipSync(fs.readFileSync(outputPath))), ["doc.json"]);

        const aborted = createZipFileWriter(path.join(root, "aborted.zip"));
        await aborted.addBytes("doc.json", Buffer.from("{}"));
        await aborted.abort();
        await assert.rejects(aborted.addBytes("other.json", Buffer.from("{}")));
    });
});
