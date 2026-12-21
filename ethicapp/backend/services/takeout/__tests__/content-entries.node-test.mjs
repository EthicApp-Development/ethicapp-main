// The case and design builders of a takeout package (#1300, epic #1296), with
// a fake database and a temporary uploads root: a seeded case whose PDF is a
// seed asset, a copy that shares its source's PDF, an archived case, cases
// without rendered pages, files outside the uploads root, tags by code, a
// design that does not validate and one whose case belongs to another
// teacher. Every JSON document is validated against its schema, and every
// result together forms a valid manifest.
/* global structuredClone */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { URL } from "node:url";
import { afterEach, beforeEach, describe, it } from "node:test";
import { Validator } from "@cfworker/json-schema";

import { OWN_CASES_SQL } from "../content-cases.js";
import {
    OWN_DESIGNS_SQL,
    ROW_DERIVED_DOCUMENT_FIELDS,
    TEACHER_EMAIL_SQL,
} from "../content-designs.js";
import {
    buildCaseEntries,
    buildDesignEntries,
    packageDesignDocument,
    packageRepresentation,
} from "../content-entries.js";
import { leafErrors } from "../content-schemas.js";
import { INSTALLATION_NAME_SQL } from "../../../helpers/design-institution.js";
import { relativeUploadPath, resolveUploadFile } from "../content-files.js";

const SCHEMAS_URL = new URL("../../../../../canonical-schemas/", import.meta.url);

function validatorOf(relativePath) {
    const schema = JSON.parse(fs.readFileSync(new URL(relativePath, SCHEMAS_URL), "utf8"));
    return new Validator(schema, "2020-12", false);
}

const validators = {
    caseEnvelope:   validatorOf("takeout/takeout-case-envelope-v1.schema.json"),
    designEnvelope: validatorOf("takeout/takeout-design-envelope-v1.schema.json"),
    manifest:       validatorOf("takeout/takeout-manifest-v1.schema.json"),
    representation: validatorOf("case-document-representation-v1.schema.json"),
    design:         validatorOf("ethicapp-v1.schema.json"),
};

const DOCUMENT_VALIDATORS = {
    case_envelope:       validators.caseEnvelope,
    case_representation: validators.representation,
    design_envelope:     validators.designEnvelope,
};

function assertValid(validator, document, label) {
    const result = validator.validate(document);
    const errors = leafErrors(result.errors)
        .map(error => `${error.instanceLocation}: ${error.error}`)
        .join("\n");
    assert.equal(result.valid, true, `${label} should be valid:\n${errors}`);
}

const silentLogger = { info() {}, warn() {}, error() {} };

const TEACHER = 7;
const BASE_URL = "https://ethicapp.example.org";
const NOW = Date.parse("2026-12-20T10:15:00.000Z");

const UUID = {
    seeded:       "3f2b8c1e-5a4d-4c6b-9e7f-1a2b3c4d5e6f",
    copy:         "4a3c9d2f-6b5e-4d7c-8f80-2b3c4d5e6f70",
    archived:     "5b4d0e3a-7c6f-4e8d-9a91-3c4d5e6f7081",
    pending:      "6c5e1f4b-8d7a-4f9e-8ba2-4d5e6f708192",
    source:       "7d6f2a5c-9e8b-4a0f-9cb3-5e6f708192a3",
    otherCase:    "8e7a3b6d-0f9c-4b1a-8dc4-6f708192a3b4",
    designValid:  "8d0f6a2c-1b3e-4f5a-8c7d-9e0f1a2b3c4d",
    designBroken: "c4a1e7b2-6f3d-4a8e-9b0c-2d1e3f4a5b6c",
    designOther:  "d5b2f8c3-7a4e-4b9f-8c1d-3e2f4a5b6c7d",
    designBare:   "e6c3a9d4-8b5f-4c0a-9d2e-4f3a5b6c7d8e",
    sourceDesign: "f7d4b0e5-9c6a-4d1b-8e3f-5a4b6c7d8e9f",
};

// Emails the fixtures hold in columns the builders must not export.
const COLLEAGUE_EMAIL = "colleague@example.org";
const TEACHER_EMAIL = "teacher@example.org";

const TAG_ROWS = [
    {
        taxonomyCode:    "ethics-education",
        taxonomyVersion: "2026.11",
        categoryCode:    "ethical_theme",
        tagCode:         "privacy",
    },
];

function caseRow(overrides = {}) {
    return {
        id:                       11,
        case_uuid:                UUID.seeded,
        title:                    "El caso del puente",
        pdf_path:                 "/uploads/seed-assets/el-caso-del-puente.pdf",
        language_code:            "es_CL",
        license_code:             "CC-BY-NC-SA-4.0",
        attribution_text:         "\"El caso del puente\", by Ana Rojas",
        rights_status:            "own_work",
        license_notes:            null,
        permission_statement:     null,
        commercial_source:        null,
        archived:                 false,
        created_at:               new Date("2026-03-02T14:05:00Z"),
        updated_at:               new Date("2026-03-10T09:30:00Z"),
        original_case_uuid:       null,
        imported_from_case_uuid:  null,
        source_case_title:        null,
        source_case_author:       null,
        source_case_license_code: null,
        legacy_author_firstname:  "Ana",
        legacy_author_lastname:   "Rojas",
        legacy_author_is_teacher: true,
        authors:                  [
            { firstname: "Ana", lastname: "Rojas", primary: true, isTeacher: true },
            { firstname: "Luis", lastname: "Soto", primary: false, isTeacher: false },
        ],
        tags:      TAG_ROWS,
        videos:    [{ youtubeVideoId: "dQw4w9WgXcQ", position: 1 }],
        documents: [
            {
                kind:        "drive_file",
                product:     "document",
                id:          "1AbCdEfGhIjKlMnOpQrStUvWxYz012345",
                resourceKey: null,
                position:    1,
            },
            {
                kind:        "published",
                product:     "presentation",
                id:          "2PACX-1vAbCdEfGhIjKlMnOpQrStUvWxYz0123",
                resourceKey: null,
                position:    2,
            },
        ],
        render_status:        "completed",
        render_manifest_path: "/uploads/cases/11/representation.json",
        ...overrides,
    };
}

// A manifest as workers/pdf-render-worker.js (buildManifest) writes it.
function storedManifest(caseId, caseUuid, pageCount) {
    const page = number => ({
        sequenceNumber: number,
        pageNumber:     number,
        contentType:    "image/png",
        width:          1275,
        height:         1650,
        url:            `/uploads/cases/${caseId}/rendered/page-${number}.png`,
        packagePath:    `rendered/page-${number}.png`,
        storagePath:    `/uploads/cases/${caseId}/rendered/page-${number}.png`,
        sha256:         "a".repeat(64),
        byteCount:      120000,
    });
    return {
        schemaVersion: "case-document-representation/v1",
        kind:          "ethical_case_document",
        metadata:      {
            caseUuid,
            title:     "El caso del puente",
            author:    { firstname: "Luis", lastname: "Soto", email: COLLEAGUE_EMAIL },
            createdAt: "2026-03-02T14:05:00.000Z",
            updatedAt: "2026-03-10T09:30:00.000Z",
            source:    {
                format:      "pdf",
                contentType: "application/pdf",
                sha256:      "b".repeat(64),
                byteCount:   482113,
                pageCount,
                storagePath: `/uploads/cases/${caseId}/case.pdf`,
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
            images: Array.from({ length: pageCount }, (_, index) => page(index + 1)),
        },
    };
}

function validDesign(overrides = {}) {
    return {
        type:     "semantic_differential",
        valid:    true,
        public:   false,
        metainfo: {
            title:         "Bridge dilemma",
            author:        "Ana Rojas",
            institution:   "Universidad",
            creation_date: 1767225600000,
            email:         TEACHER_EMAIL,
        },
        phases: [{
            chat:               false,
            mode:               "individual",
            anonymous:          false,
            stdntAmount:        1,
            grouping_algorithm: null,
            prevPhasesResponse: [],
            questions:          [{
                q_text:     "Should she report it?",
                ans_format: {
                    l_pole:                                "Yes",
                    r_pole:                                "No",
                    values:                                7,
                    just_required:                         false,
                    justification_minimum_length_required: false,
                    min_just_length:                       0,
                },
            }],
        }],
        caseId:       11,
        tags:         [12, 13],
        languageCode: "es_CL",
        ...overrides,
    };
}

// A document as the editor saved it before the save routes dropped the
// row-derived fields: the object GET /designs returned (normalizeDesignRow in
// controllers/designs.js), with a case by another teacher whose author email
// is a colleague's (#1296, decision "No author emails").
function listedDesign(overrides = {}) {
    return validDesign({
        id:                      21,
        public:                  true,
        visibility:              "public",
        locked:                  false,
        archived:                false,
        licenseCode:             "CC-BY-SA-4.0",
        attributionText:         "\"Bridge dilemma\", by Ana Rojas",
        originalDesignId:        3,
        importedFromDesignId:    3,
        sourceDesignTitle:       "Source design",
        sourceDesignAuthor:      "Luis Soto",
        sourceDesignLicenseCode: "CC-BY-SA-4.0",
        isEditableCopy:          true,
        associatedCase:          {
            id:                    11,
            title:                 "El caso del puente",
            authorFirstname:       "Luis",
            authorLastname:        "Soto",
            authorEmail:           COLLEAGUE_EMAIL,
            visibility:            "public",
            licenseCode:           "CC-BY-NC-SA-4.0",
            languageCode:          "es_CL",
            archived:              false,
            attributionText:       null,
            originalCaseId:        null,
            importedFromCaseId:    null,
            sourceCaseTitle:       null,
            sourceCaseAuthor:      null,
            sourceCaseLicenseCode: null,
            isEditableCopy:        true,
            rightsStatus:          "own_work",
            licenseNotes:          null,
            permissionStatement:   null,
            commercialSource:      null,
        },
        userOwned:      true,
        createdAt:      "2026-04-01T12:00:00.000Z",
        usesAiServices: false,
        uuid:           UUID.designValid,
        complete:       null,
        ...overrides,
    });
}

// Every string in `value` that looks like an email address, with its path.
function emailLikeStrings(value, at = []) {
    if (typeof value === "string") {
        return /[^\s@]+@[^\s@]+\.[^\s@]+/u.test(value) ? [{ path: at.join("."), value }] : [];
    }
    if (value && typeof value === "object") {
        return Object.entries(value).flatMap(([key, child]) => emailLikeStrings(child, [...at, key]));
    }
    return [];
}

function designRow(overrides = {}) {
    return {
        id:                         21,
        design_uuid:                UUID.designValid,
        design:                     validDesign(),
        language_code:              "es_CL",
        license_code:               "CC-BY-SA-4.0",
        attribution_text:           null,
        archived:                   false,
        created_at:                 new Date("2026-04-01T12:00:00Z"),
        original_design_uuid:       null,
        imported_from_design_uuid:  null,
        source_design_title:        null,
        source_design_author:       null,
        source_design_license_code: null,
        case_uuid:                  UUID.seeded,
        case_is_own:                true,
        case_title:                 "El caso del puente",
        case_attribution_text:      null,
        case_license_code:          "CC-BY-NC-SA-4.0",
        tags:                       TAG_ROWS,
        ...overrides,
    };
}

function fakeDb({ cases = [], designs = [], teacherRows = [{ mail: TEACHER_EMAIL }] } = {}) {
    const calls = [];
    async function dbQuery(sql, params) {
        calls.push({ sql, params });
        if (sql === OWN_CASES_SQL) {
            return structuredClone(cases);
        }
        if (sql === OWN_DESIGNS_SQL) {
            return structuredClone(designs);
        }
        // An installation without a name, so that documents go out as stored;
        // content-designs-institution.node-test.mjs covers the fill (#1341).
        if (sql === INSTALLATION_NAME_SQL) {
            return [{ name: "" }];
        }
        if (sql === TEACHER_EMAIL_SQL) {
            return structuredClone(teacherRows);
        }
        throw new Error("unexpected query");
    }
    return { dbQuery, calls };
}

// The manifest #1302 would write from the builders' results, which the
// manifest schema checks: entry kinds, paths and media types, unique entries,
// and the validation results.
function manifestOf(...results) {
    return {
        schemaVersion:     "takeout-manifest/v1",
        kind:              "ethicapp_takeout_manifest",
        format:            "ethicapp-takeout/v1",
        generatedAt:       new Date(NOW).toISOString(),
        source:            { baseUrl: BASE_URL },
        teacher:           { name: "Ana Rojas" },
        entries:           results.flatMap(result => result.entries)
            .map(({ path: entryPath, kind, mediaType }) => ({ path: entryPath, kind, mediaType })),
        designValidations: results.flatMap(result => result.designValidations ?? []),
    };
}

function assertBuilderOutput(root, ...results) {
    const manifest = manifestOf(...results);
    assertValid(validators.manifest, manifest, "the manifest of the entries");
    const paths = manifest.entries.map(entry => entry.path);
    assert.equal(new Set(paths).size, paths.length, "every path is listed once");

    for (const entry of results.flatMap(result => result.entries)) {
        const isFile = ["case_pdf", "case_rendered_page"].includes(entry.kind);
        assert.equal(Object.hasOwn(entry, "sourceFile"), isFile, `${entry.path} sourceFile`);
        assert.equal(Object.hasOwn(entry, "document"), !isFile, `${entry.path} document`);
        if (isFile) {
            assert.ok(path.isAbsolute(entry.sourceFile));
            assert.equal(entry.sourceFile, path.normalize(entry.sourceFile));
            const relative = path.relative(root, entry.sourceFile);
            assert.ok(relative && !relative.startsWith("..") && !path.isAbsolute(relative),
                `${entry.sourceFile} is inside the uploads root`);
            assert.ok(fs.statSync(entry.sourceFile).isFile());
        } else {
            JSON.parse(JSON.stringify(entry.document));
            const validator = DOCUMENT_VALIDATORS[entry.kind];
            if (validator) {
                assertValid(validator, entry.document, entry.path);
            }
        }
    }

    // Each envelope lists only files that are entries.
    for (const entry of results.flatMap(result => result.entries)) {
        if (entry.kind === "case_envelope") {
            const { pdf, representation, renderedPages } = entry.document.files;
            for (const filePath of [pdf, representation, ...renderedPages].filter(Boolean)) {
                assert.ok(paths.includes(filePath), `${filePath} is an entry`);
            }
        }
        if (entry.kind === "design_envelope") {
            assert.ok(paths.includes(entry.document.document));
        }
    }
    return manifest;
}

function entryAt(result, entryPath) {
    return result.entries.find(entry => entry.path === entryPath);
}

describe("takeout case and design entries (#1300)", () => {
    let root;

    function writeFile(relativePath, content = "file") {
        const absolutePath = path.join(root, relativePath);
        fs.mkdirSync(path.dirname(absolutePath), { recursive: true });
        fs.writeFileSync(absolutePath, content);
        return absolutePath;
    }

    function writeRender(caseId, caseUuid, pageCount) {
        writeFile(`cases/${caseId}/representation.json`,
            JSON.stringify(storedManifest(caseId, caseUuid, pageCount)));
        for (let page = 1; page <= pageCount; page += 1) {
            writeFile(`cases/${caseId}/rendered/page-${page}.png`, "png");
        }
    }

    function buildCases(cases, options = {}) {
        return buildCaseEntries({
            userId:      TEACHER,
            baseUrl:     BASE_URL,
            dbQuery:     fakeDb({ cases }).dbQuery,
            uploadsPath: root,
            now:         () => NOW,
            logger:      silentLogger,
            ...options,
        });
    }

    function buildDesigns(designs, options = {}) {
        return buildDesignEntries({ userId: TEACHER, dbQuery: fakeDb({ designs, ...options }).dbQuery });
    }

    beforeEach(() => {
        root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "takeout-content-")));
    });

    afterEach(() => {
        fs.rmSync(root, { recursive: true, force: true });
    });

    describe("cases", () => {
        it("queries the teacher's cases, archived ones included", async () => {
            const { dbQuery, calls } = fakeDb({ cases: [] });
            const result = await buildCaseEntries({
                userId: TEACHER, baseUrl: BASE_URL, dbQuery, uploadsPath: root,
            });
            assert.deepEqual(result, { entries: [] });
            assert.deepEqual(calls[0].params, [TEACHER]);
            assert.match(OWN_CASES_SQL, /WHERE c\.creator = \$1\s/);
            assert.doesNotMatch(OWN_CASES_SQL, /archived\s*=\s*false/);
        });

        it("exports a seeded case with the PDF of seed-assets and its rendered pages", async () => {
            const pdf = writeFile("seed-assets/el-caso-del-puente.pdf", "%PDF");
            writeRender(11, UUID.seeded, 2);

            const result = await buildCases([caseRow()]);
            assertBuilderOutput(root, result);

            const directory = `cases/${UUID.seeded}`;
            assert.deepEqual(result.entries.map(entry => entry.path), [
                `${directory}/envelope.json`,
                `${directory}/source/case.pdf`,
                `${directory}/representation.json`,
                `${directory}/rendered/page-1.png`,
                `${directory}/rendered/page-2.png`,
            ]);
            assert.equal(entryAt(result, `${directory}/source/case.pdf`).sourceFile, pdf);
            assert.equal(entryAt(result, `${directory}/rendered/page-2.png`).sourceFile,
                path.join(root, "cases/11/rendered/page-2.png"));

            const envelope = entryAt(result, `${directory}/envelope.json`).document;
            assert.deepEqual(envelope.files, {
                pdf:            `${directory}/source/case.pdf`,
                representation: `${directory}/representation.json`,
                renderedPages:  [`${directory}/rendered/page-1.png`, `${directory}/rendered/page-2.png`],
            });
            assert.deepEqual(envelope.authors, [
                { firstname: "Ana", lastname: "Rojas", primary: true, isTeacher: true },
                { firstname: "Luis", lastname: "Soto", primary: false, isTeacher: false },
            ]);
            assert.deepEqual(envelope.videos, [{ youtubeVideoId: "dQw4w9WgXcQ" }]);
            assert.deepEqual(envelope.documents.map(document => document.kind),
                ["drive_file", "published"]);
            assert.equal(envelope.documents[0].externalId, "1AbCdEfGhIjKlMnOpQrStUvWxYz012345");
            assert.equal(envelope.createdAt, "2026-03-02T14:05:00.000Z");
            assert.equal(envelope.archived, false);
        });

        it("copies the representation without local paths and the author's email", async () => {
            writeFile("seed-assets/el-caso-del-puente.pdf");
            writeRender(11, UUID.seeded, 2);

            const result = await buildCases([caseRow()]);
            const representation = entryAt(result,
                `cases/${UUID.seeded}/representation.json`).document;

            assert.deepEqual(representation.metadata.export, {
                exportedAt:     "2026-12-20T10:15:00.000Z",
                sourceInstance: BASE_URL,
                packageFormat:  "ethicapp-takeout/v1",
            });
            assert.deepEqual(representation.metadata.author, { firstname: "Luis", lastname: "Soto" });
            assert.equal(Object.hasOwn(representation.metadata.source, "storagePath"), false);
            assert.equal(representation.metadata.source.packagePath, "source/case.pdf");
            for (const image of representation.content.images) {
                assert.equal(Object.hasOwn(image, "url"), false);
                assert.equal(Object.hasOwn(image, "storagePath"), false);
                assert.match(image.packagePath, /^rendered\/page-\d+\.png$/);
            }
            assert.equal(JSON.stringify(representation).includes("/uploads/"), false);
        });

        it("exports a copy that shares its source's PDF", async () => {
            const sourcePdf = writeFile("cases/3/case.pdf", "%PDF");

            const result = await buildCases([caseRow({
                id:                       12,
                case_uuid:                UUID.copy,
                pdf_path:                 "/uploads/cases/3/case.pdf",
                original_case_uuid:       UUID.source,
                imported_from_case_uuid:  UUID.source,
                source_case_title:        "Source case",
                source_case_author:       "Luis Soto",
                source_case_license_code: "CC-BY-4.0",
                render_status:            null,
                render_manifest_path:     null,
            })]);
            assertBuilderOutput(root, result);

            const directory = `cases/${UUID.copy}`;
            assert.equal(entryAt(result, `${directory}/source/case.pdf`).sourceFile, sourcePdf);
            const envelope = entryAt(result, `${directory}/envelope.json`).document;
            assert.deepEqual(envelope.lineage, {
                originalCaseUuid:     UUID.source,
                importedFromCaseUuid: UUID.source,
                sourceTitle:          "Source case",
                sourceAuthor:         "Luis Soto",
                sourceLicenseCode:    "CC-BY-4.0",
            });
            assert.deepEqual(envelope.files, {
                pdf: `${directory}/source/case.pdf`, representation: null, renderedPages: [],
            });
        });

        it("exports an archived case", async () => {
            writeFile("cases/13/case.pdf");
            const result = await buildCases([caseRow({
                id:                   13,
                case_uuid:            UUID.archived,
                pdf_path:             "/uploads/cases/13/case.pdf",
                archived:             true,
                render_status:        null,
                render_manifest_path: null,
            })]);
            assertBuilderOutput(root, result);
            assert.equal(result.entries[0].document.archived, true);
        });

        it("leaves out the representation of a case whose render is not completed", async () => {
            writeFile("cases/14/case.pdf");
            // A manifest of an earlier render stays on disk while the new one is pending.
            writeRender(14, UUID.pending, 1);

            const result = await buildCases([caseRow({
                id:                   14,
                case_uuid:            UUID.pending,
                pdf_path:             "/uploads/cases/14/case.pdf",
                render_status:        "pending",
                render_manifest_path: "/uploads/cases/14/representation.json",
            })]);
            assertBuilderOutput(root, result);
            assert.deepEqual(result.entries.map(entry => entry.kind), ["case_envelope", "case_pdf"]);
            assert.equal(result.entries[0].document.files.representation, null);
            assert.deepEqual(result.entries[0].document.files.renderedPages, []);
        });

        it("leaves out a representation whose page, manifest or case does not match", async () => {
            writeFile("cases/14/case.pdf");
            writeRender(14, UUID.pending, 2);
            fs.rmSync(path.join(root, "cases/14/rendered/page-2.png"));
            const row = caseRow({
                id:                   14,
                case_uuid:            UUID.pending,
                pdf_path:             "/uploads/cases/14/case.pdf",
                render_manifest_path: "/uploads/cases/14/representation.json",
            });

            const missingPage = await buildCases([row]);
            assert.deepEqual(missingPage.entries.map(entry => entry.kind),
                ["case_envelope", "case_pdf"]);

            writeFile("cases/14/representation.json",
                JSON.stringify(storedManifest(14, UUID.archived, 1)));
            const otherCase = await buildCases([row]);
            assert.deepEqual(otherCase.entries.map(entry => entry.kind),
                ["case_envelope", "case_pdf"]);

            writeFile("cases/14/representation.json", "{ not json");
            const unreadable = await buildCases([row]);
            assert.deepEqual(unreadable.entries.map(entry => entry.kind),
                ["case_envelope", "case_pdf"]);
        });

        it("leaves out a representation that does not validate once copied", async () => {
            writeFile("cases/14/case.pdf");
            writeRender(14, UUID.pending, 1);
            const stored = storedManifest(14, UUID.pending, 1);
            stored.metadata.author.lastname = "";
            writeFile("cases/14/representation.json", JSON.stringify(stored));

            const result = await buildCases([caseRow({
                id:                   14,
                case_uuid:            UUID.pending,
                pdf_path:             "/uploads/cases/14/case.pdf",
                render_manifest_path: "/uploads/cases/14/representation.json",
            })]);
            assertBuilderOutput(root, result);
            assert.equal(result.entries[0].document.files.representation, null);
        });

        it("never lists a file outside the uploads root", async () => {
            const outside = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "outside-")));
            try {
                fs.writeFileSync(path.join(outside, "secret.pdf"), "secret");
                fs.mkdirSync(path.join(root, "cases/15"), { recursive: true });
                fs.symlinkSync(path.join(outside, "secret.pdf"), path.join(root, "cases/15/case.pdf"));
                writeFile("cases/16/case.pdf");

                const pdfPaths = [
                    "/uploads/cases/15/case.pdf",
                    `/uploads/../${path.basename(outside)}/secret.pdf`,
                    "/uploads/cases/16/../../../etc/passwd",
                    path.join(outside, "secret.pdf"),
                    "/uploads/cases/16",
                    "/uploads/cases/99/case.pdf",
                    null,
                ];
                const rows = pdfPaths.map((pdfPath, index) => caseRow({
                    id:                   100 + index,
                    case_uuid:            `00000000-0000-4000-8000-00000000000${index}`,
                    pdf_path:             pdfPath,
                    render_status:        null,
                    render_manifest_path: null,
                }));

                const result = await buildCases(rows);
                assertBuilderOutput(root, result);
                assert.deepEqual(result.entries.map(entry => entry.kind),
                    pdfPaths.map(() => "case_envelope"));
                for (const entry of result.entries) {
                    assert.equal(entry.document.files.pdf, null);
                }
            } finally {
                fs.rmSync(outside, { recursive: true, force: true });
            }
        });

        it("exports tags by taxonomy code and version", async () => {
            const result = await buildCases([caseRow({ render_status: null })]);
            assert.deepEqual(result.entries[0].document.tags, TAG_ROWS);
            assert.match(OWN_CASES_SQL, /tc\.taxonomy_code/);
            assert.match(OWN_CASES_SQL, /tx\.version/);
        });

        it("exports a case without author entries with its own author columns", async () => {
            const result = await buildCases([caseRow({ authors: [], render_status: null })]);
            assertBuilderOutput(root, result);
            assert.deepEqual(result.entries[0].document.authors, [
                { firstname: "Ana", lastname: "Rojas", primary: true, isTeacher: true },
            ]);
        });

        it("selects no email and exports none", async () => {
            writeFile("seed-assets/el-caso-del-puente.pdf");
            writeRender(11, UUID.seeded, 2);
            const result = await buildCases([caseRow()]);

            const selected = OWN_CASES_SQL.replace(/LOWER\(u\.mail\) = LOWER\(c\.author_email\)/, "");
            assert.doesNotMatch(selected, /mail/i, "only the author check reads an email");
            const text = JSON.stringify(result.entries.map(entry => entry.document ?? null));
            assert.doesNotMatch(text, /@/u);
        });

        it("requires the teacher and the installation's base URL", async () => {
            await assert.rejects(buildCases([], { userId: 0 }), TypeError);
            await assert.rejects(buildCases([], { userId: "x" }), TypeError);
            await assert.rejects(buildCases([], { baseUrl: "ethicapp" }), TypeError);
        });
    });

    describe("designs", () => {
        it("queries the teacher's designs, archived ones included", async () => {
            const { dbQuery, calls } = fakeDb();
            assert.deepEqual(await buildDesignEntries({ userId: TEACHER, dbQuery }),
                { entries: [], designValidations: [] });
            assert.deepEqual(calls[0].params, [TEACHER]);
            assert.deepEqual(calls.map(call => call.sql),
                [OWN_DESIGNS_SQL, TEACHER_EMAIL_SQL, INSTALLATION_NAME_SQL],
                "the teacher's address and the installation's name are read once per build");
            assert.deepEqual(calls[1].params, [TEACHER]);
            assert.match(OWN_DESIGNS_SQL, /WHERE d\.creator = \$1\s/);
            assert.doesNotMatch(OWN_DESIGNS_SQL, /archived\s*=\s*false/);
        });

        it("exports a valid design with its own case as included", async () => {
            const result = await buildDesigns([designRow({ archived: true })]);
            assertBuilderOutput(root, result);

            const directory = `designs/${UUID.designValid}`;
            const envelope = entryAt(result, `${directory}/envelope.json`).document;
            assert.deepEqual(envelope.case, {
                caseUuid: UUID.seeded,
                included: true,
                envelope: `cases/${UUID.seeded}/envelope.json`,
            });
            assert.equal(envelope.title, "Bridge dilemma");
            assert.equal(envelope.archived, true);
            assert.deepEqual(envelope.tags, TAG_ROWS);
            assert.equal(envelope.document, `${directory}/design.json`);
            assert.deepEqual(result.designValidations, [{
                designUuid: UUID.designValid,
                document:   `${directory}/design.json`,
                schema:     "ethicapp-v1.schema.json",
                valid:      true,
                errors:     [],
            }]);

            const document = entryAt(result, `${directory}/design.json`).document;
            const { caseId, tags, languageCode, ...rest } = validDesign();
            assert.ok(caseId && tags && languageCode);
            assert.deepEqual(document, rest);
            assertValid(validators.design, document, "the design document");
        });

        it("exports a design that does not validate as stored, with its leaf errors", async () => {
            const stored = validDesign();
            stored.metainfo.institution = "";
            delete stored.metainfo.creation_date;
            // A field neither the schema nor the row defines.
            stored.legacyNote = "kept";
            const result = await buildDesigns([designRow({
                design_uuid: UUID.designBroken,
                design:      stored,
            })]);
            assertBuilderOutput(root, result);

            const [validation] = result.designValidations;
            assert.equal(validation.valid, false);
            assert.ok(validation.errors.length > 0);
            assert.ok(validation.errors.every(error => error.error !== "A subschema had errors."));
            assert.ok(validation.errors.some(error =>
                error.instanceLocation === "#/metainfo/institution"));
            assert.ok(validation.errors.some(error =>
                error.error.includes("\"creation_date\"")));

            const document = entryAt(result, `designs/${UUID.designBroken}/design.json`).document;
            assert.equal(document.metainfo.institution, "");
            assert.equal(document.legacyNote, "kept", "nothing else is corrected");
            assert.equal(Object.hasOwn(document, "caseId"), false);
        });

        it("references another teacher's case without its files", async () => {
            const result = await buildDesigns([designRow({
                design_uuid:           UUID.designOther,
                case_uuid:             UUID.otherCase,
                case_is_own:           false,
                case_title:            "Another teacher's case",
                case_attribution_text: "By Luis Soto",
                case_license_code:     "USED_WITH_PERMISSION",
            })]);
            assertBuilderOutput(root, result);

            const envelope = entryAt(result, `designs/${UUID.designOther}/envelope.json`).document;
            assert.deepEqual(envelope.case, {
                caseUuid:    UUID.otherCase,
                included:    false,
                title:       "Another teacher's case",
                attribution: "By Luis Soto",
                licenseCode: "USED_WITH_PERMISSION",
            });
            assert.ok(result.entries.every(entry => !entry.path.includes(UUID.otherCase)));
        });

        it("exports a design without a case, and its lineage as UUIDs", async () => {
            const result = await buildDesigns([designRow({
                design_uuid:                UUID.designBare,
                case_uuid:                  null,
                case_is_own:                null,
                original_design_uuid:       UUID.sourceDesign.toUpperCase(),
                imported_from_design_uuid:  UUID.sourceDesign,
                source_design_title:        "Source design",
                source_design_author:       "Luis Soto",
                source_design_license_code: "CC-BY-SA-4.0",
                created_at:                 null,
            })]);
            assertBuilderOutput(root, result);
            const envelope = result.entries[0].document;
            assert.equal(envelope.case, null);
            assert.equal(envelope.createdAt, null);
            assert.deepEqual(envelope.lineage, {
                originalDesignUuid:     UUID.sourceDesign,
                importedFromDesignUuid: UUID.sourceDesign,
                sourceTitle:            "Source design",
                sourceAuthor:           "Luis Soto",
                sourceLicenseCode:      "CC-BY-SA-4.0",
            });
        });

        it("exports a design whose stored document is empty", async () => {
            const result = await buildDesigns([designRow({ design: null })]);
            assertBuilderOutput(root, result);
            assert.equal(result.entries[1].document, null);
            assert.equal(result.entries[0].document.title, null);
            assert.equal(result.designValidations[0].valid, false);
        });

        it("drops the row-derived fields a document saved from the editor holds", async () => {
            const stored = listedDesign();
            const result = await buildDesigns([designRow({ design: stored })]);
            assertBuilderOutput(root, result);

            const document = entryAt(result, `designs/${UUID.designValid}/design.json`).document;
            assert.deepEqual(document, packageDesignDocument(validDesign({
                public:    true,
                locked:    false,
                userOwned: true,
            }), { teacherEmail: TEACHER_EMAIL }));
            for (const field of ROW_DERIVED_DOCUMENT_FIELDS) {
                assert.equal(Object.hasOwn(document, field), false, field);
            }
            assert.equal(result.designValidations[0].valid, true, "the validation result does not change");
            assert.equal(validators.design.validate(stored).valid, true, "the stored document validates too");
        });

        it("exports no email-like string in a design document but `metainfo.email`", async () => {
            const result = await buildDesigns([
                designRow({ design: listedDesign() }),
                designRow({ design_uuid: UUID.designBare, design: listedDesign({ id: 22 }) }),
            ]);
            const documents = result.entries
                .filter(entry => entry.kind === "design_document")
                .map(entry => entry.document);
            assert.equal(documents.length, 2);
            for (const document of documents) {
                const emails = emailLikeStrings(document);
                assert.deepEqual(emails, [{ path: "metainfo.email", value: TEACHER_EMAIL }]);
            }
        });

        it("keeps only the teacher's own email, in the stored document", async () => {
            const result = await buildDesigns([designRow()]);
            const envelopes = result.entries.filter(entry => entry.kind === "design_envelope");
            assert.doesNotMatch(JSON.stringify(envelopes), /@/u);
            assert.doesNotMatch(OWN_DESIGNS_SQL, /mail/i);
            const document = result.entries.find(entry => entry.kind === "design_document").document;
            assert.equal(document.metainfo.email, TEACHER_EMAIL, "the document is kept as stored");
        });

        // #1342: a copy imported from a colleague's design, made before the
        // copy stopped carrying the source's `metainfo.email`, holds the
        // colleague's address. Another teacher exports it.
        it("drops a colleague's email from an imported copy, with the same validation", async () => {
            const imported = validDesign({
                metainfo: { ...validDesign().metainfo, author: "Luis Soto", email: COLLEAGUE_EMAIL },
            });
            const row = designRow({
                design:                     imported,
                original_design_uuid:       UUID.sourceDesign,
                imported_from_design_uuid:  UUID.sourceDesign,
                source_design_title:        "Bridge dilemma",
                source_design_author:       "Luis Soto",
                source_design_license_code: "CC-BY-SA-4.0",
            });
            const result = await buildDesigns([row]);
            assertBuilderOutput(root, result);

            const document = entryAt(result, `designs/${UUID.designValid}/design.json`).document;
            assert.equal(Object.hasOwn(document.metainfo, "email"), false);
            assert.equal(document.metainfo.author, "Luis Soto", "the author's name stays");
            assert.deepEqual(emailLikeStrings(result.entries.map(entry => entry.document)), []);
            assert.equal(row.design.metainfo.email, COLLEAGUE_EMAIL, "the stored document is unchanged");

            const withoutEmail = structuredClone(imported);
            delete withoutEmail.metainfo.email;
            const [validation] = result.designValidations;
            const [validationWithout] = (await buildDesigns([designRow({ design: withoutEmail })]))
                .designValidations;
            assert.deepEqual(validation, validationWithout);
            assert.equal(validation.valid, true);
            assert.equal(validators.design.validate(withoutEmail).valid,
                validators.design.validate(imported).valid);
        });

        it("keeps the teacher's own email whatever its case and surrounding spaces", async () => {
            const stored = validDesign({
                metainfo: { ...validDesign().metainfo, email: "  Teacher@Example.ORG " },
            });
            const result = await buildDesigns([designRow({ design: stored })],
                { teacherRows: [{ mail: " TEACHER@example.org" }] });
            const document = entryAt(result, `designs/${UUID.designValid}/design.json`).document;
            assert.equal(document.metainfo.email, "  Teacher@Example.ORG ", "kept as stored");
        });

        it("drops every email when the teacher's address is unknown", async () => {
            const unknown = [[], [{ mail: null }], [{ mail: "" }], [{ mail: "   " }]];
            for (const teacherRows of unknown) {
                const result = await buildDesigns([designRow()], { teacherRows });
                const document = entryAt(result, `designs/${UUID.designValid}/design.json`).document;
                assert.equal(Object.hasOwn(document.metainfo, "email"), false,
                    JSON.stringify(teacherRows));
                assert.equal(result.designValidations[0].valid, true);
            }
        });
    });

    it("cases and designs together form one valid manifest", async () => {
        writeFile("seed-assets/el-caso-del-puente.pdf");
        writeRender(11, UUID.seeded, 2);
        const cases = await buildCases([caseRow()]);
        const designs = await buildDesigns([
            designRow(),
            designRow({
                id:          22,
                design_uuid: UUID.designOther,
                case_uuid:   UUID.otherCase,
                case_is_own: false,
                case_title:  "Another teacher's case",
            }),
        ]);
        const manifest = assertBuilderOutput(root, cases, designs);
        assert.equal(manifest.entries.length, 9);
        assert.equal(manifest.designValidations.length, 2);
    });
});

describe("takeout content helpers (#1300)", () => {
    it("normalizes public upload paths and refuses paths that leave the root", () => {
        assert.equal(relativeUploadPath("/uploads/cases/1/case.pdf"), "cases/1/case.pdf");
        assert.equal(relativeUploadPath("assets/uploads/seed-assets/a.pdf"), "seed-assets/a.pdf");
        assert.equal(relativeUploadPath("/uploads/cases/1/./x/../case.pdf"), "cases/1/case.pdf");
        assert.equal(relativeUploadPath("/uploads/../etc/passwd"), null);
        assert.equal(relativeUploadPath("/uploads/a/../../etc/passwd"), null);
        assert.equal(relativeUploadPath("/etc/passwd"), null);
        assert.equal(relativeUploadPath("/uploads/"), null);
        assert.equal(relativeUploadPath("/uploads/a\0b"), null);
        assert.equal(relativeUploadPath(42), null);
    });

    it("resolves only readable regular files, under the root as given", async () => {
        // Not the real path: on macOS the temporary directory is behind a link.
        const root = fs.mkdtempSync(path.join(os.tmpdir(), "takeout-files-"));
        try {
            fs.mkdirSync(path.join(root, "cases/1"), { recursive: true });
            fs.writeFileSync(path.join(root, "cases/1/case.pdf"), "%PDF");
            assert.equal(await resolveUploadFile(root, "/uploads/cases/1/case.pdf"),
                path.join(root, "cases/1/case.pdf"));
            assert.equal(await resolveUploadFile(root, "/uploads/cases/1"), null);
            assert.equal(await resolveUploadFile(root, "/uploads/cases/2/case.pdf"), null);
        } finally {
            fs.rmSync(root, { recursive: true, force: true });
        }
    });

    it("copies a representation as the README describes", () => {
        const stored = storedManifest(17, UUID.seeded, 1);
        const copy = packageRepresentation(stored, { exportedAt: "2026-12-20T10:15:00.000Z", baseUrl: BASE_URL });
        assert.equal(stored.metadata.author.email, COLLEAGUE_EMAIL, "the stored manifest is unchanged");
        assertValid(validators.representation, copy, "the package copy");
    });

    it("drops only the row-derived fields of a design document", () => {
        const stored = listedDesign();
        const document = packageDesignDocument(stored, { teacherEmail: TEACHER_EMAIL });
        assert.equal(document.public, true);
        assert.equal(document.locked, false);
        assert.equal(document.userOwned, true);
        assert.equal(document.metainfo.email, TEACHER_EMAIL);
        assert.deepEqual(Object.keys(stored).filter(key => !Object.hasOwn(document, key)).sort(),
            [...ROW_DERIVED_DOCUMENT_FIELDS].sort());
        assert.equal(stored.associatedCase.authorEmail, COLLEAGUE_EMAIL, "the stored document is unchanged");
        assert.equal(packageDesignDocument(undefined), null);
    });

    it("keeps `metainfo.email` only when it is the exporting teacher's (#1342)", () => {
        const stored = validDesign();
        assert.equal(packageDesignDocument(stored, { teacherEmail: TEACHER_EMAIL }).metainfo.email,
            TEACHER_EMAIL);
        assert.equal(Object.hasOwn(packageDesignDocument(stored,
            { teacherEmail: COLLEAGUE_EMAIL }).metainfo, "email"), false);
        assert.equal(Object.hasOwn(packageDesignDocument(stored).metainfo, "email"), false,
            "without the teacher's address, none is kept");
        const notAString = validDesign({ metainfo: { ...validDesign().metainfo, email: 42 } });
        assert.equal(Object.hasOwn(packageDesignDocument(notAString,
            { teacherEmail: TEACHER_EMAIL }).metainfo, "email"), false);
        assert.equal(stored.metainfo.email, TEACHER_EMAIL, "the stored document is unchanged");
    });

    it("keeps leaf errors and drops the wrappers", () => {
        const result = validators.design.validate({ type: "ranking" });
        const errors = leafErrors(result.errors);
        assert.ok(errors.length > 0);
        assert.ok(errors.every(error => !/subschema had errors|does not match schema/u
            .test(error.error)));
        assert.deepEqual(Object.keys(errors[0]).sort(),
            ["error", "instanceLocation", "keyword", "keywordLocation"]);
        const onlyWrappers = [{ instanceLocation: "#", keyword: "$ref", keywordLocation: "#/$ref",
            error: "A subschema had errors." }];
        assert.deepEqual(leafErrors(onlyWrappers), onlyWrappers);
    });
});
