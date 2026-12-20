// Integration tests for the case and design builders of a takeout package
// (#1300, epic #1296), against a real PostgreSQL database with migrations
// V1-V52 applied and a temporary uploads root. Two teachers: the exporting
// teacher has a seeded case with a rendered PDF in seed-assets, a copy that
// shares that PDF, and an archived case without rendered pages; a design on
// their own case, one on the other teacher's case, and an archived copy that
// does not validate. Every document is validated against its schema, and the
// builders' results together form a valid manifest.
//
// Run with `npm run test:integration`, setting ETHICAPP_INTEGRATION_DATABASE_URL
// to a disposable database. The rows it inserts are not removed.

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import test from "node:test";
import { URL } from "node:url";
import { Validator } from "@cfworker/json-schema";
import pg from "pg";

import { ROW_DERIVED_DESIGN_FIELDS } from "../../../helpers/design-document.js";
import { buildCaseEntries, buildDesignEntries } from "../content-entries.js";
import { leafErrors } from "../content-schemas.js";

const DATABASE_URL = process.env.ETHICAPP_INTEGRATION_DATABASE_URL;
const SKIP_REASON = DATABASE_URL
    ? false
    : "ETHICAPP_INTEGRATION_DATABASE_URL is not set; integration tests skipped.";

let pool = null;

function getPool() {
    pool ??= new pg.Pool({ connectionString: DATABASE_URL, max: 4 });
    return pool;
}

const dbQuery = async (sql, params = []) => (await getPool().query(sql, params)).rows;

test.after(async () => {
    await pool?.end();
});

const SCHEMAS_URL = new URL("../../../../../canonical-schemas/", import.meta.url);

function validatorOf(relativePath) {
    const schema = JSON.parse(fs.readFileSync(new URL(relativePath, SCHEMAS_URL), "utf8"));
    return new Validator(schema, "2020-12", false);
}

const silentLogger = { info() {}, warn() {}, error() {} };
const BASE_URL = "https://ethicapp.example.org";

function assertValid(validator, document, label) {
    const result = validator.validate(document);
    const errors = leafErrors(result.errors)
        .map(error => `${error.instanceLocation}: ${error.error}`)
        .join("\n");
    assert.equal(result.valid, true, `${label} should be valid:\n${errors}`);
}

async function insertTeacher(label) {
    const [row] = await dbQuery(
        `INSERT INTO users (name, mail, role)
         VALUES ($1, $2, 'P')
         RETURNING id, mail`,
        [`IT ${label}`, `it-1300-${label}-${randomUUID()}@example.com`]
    );
    return row;
}

async function insertTags() {
    const suffix = randomUUID().slice(0, 8);
    const taxonomyCode = `it-1300-${suffix}`;
    await dbQuery(
        "INSERT INTO tag_taxonomies (code, version) VALUES ($1, '2026.12')",
        [taxonomyCode]
    );
    const [category] = await dbQuery(
        `INSERT INTO tag_categories (taxonomy_code, code, usable_for_cases, usable_for_designs)
         VALUES ($1, 'theme', true, true)
         RETURNING id`,
        [taxonomyCode]
    );
    const [tag] = await dbQuery(
        `INSERT INTO tags (category_id, code, usable_for_cases, usable_for_designs)
         VALUES ($1, $2, true, true)
         RETURNING id, code`,
        [category.id, `privacy-${suffix}`]
    );
    return { taxonomyCode, tagId: tag.id, tagCode: tag.code };
}

async function insertCase(creator, { title, pdfPath, archived = false, originalCaseId = null,
    authorEmail, licenseCode = "CC-BY-NC-SA-4.0", visibility = "private" }) {
    const [row] = await dbQuery(
        `INSERT INTO ethical_cases
            (title, author_firstname, author_lastname, author_email, pdf_path, creator,
             visibility, license_code, archived, original_case_id, imported_from_case_id,
             source_case_title, language_code)
         VALUES ($1, 'Ana', 'Rojas', $2, $3, $4, $5, $6, $7, $8::integer, $8::integer,
                 CASE WHEN $8::integer IS NULL THEN NULL ELSE 'Source' END, 'es_CL')
         RETURNING id, case_uuid`,
        [title, authorEmail, pdfPath, creator, visibility, licenseCode, archived, originalCaseId]
    );
    return row;
}

async function insertAuthor(caseId, { firstname, lastname, email, userId, order, primary }) {
    const [author] = await dbQuery(
        `INSERT INTO ethical_case_author (author_firstname, author_lastname, author_email)
         VALUES ($1, $2, $3)
         RETURNING id`,
        [firstname, lastname, email]
    );
    await dbQuery(
        `INSERT INTO ethical_cases_authors (case_id, author_id, user_id, author_order, is_primary)
         VALUES ($1, $2, $3, $4, $5)`,
        [caseId, author.id, userId, order, primary]
    );
}

async function insertDesign(creator, { document, caseId, archived = false,
    originalDesignId = null }) {
    const [row] = await dbQuery(
        `INSERT INTO designs (creator, design, case_id, archived, original_design_id,
                              source_design_title)
         VALUES ($1, $2::jsonb, $3, $4, $5::integer,
                 CASE WHEN $5::integer IS NULL THEN NULL ELSE 'Source design' END)
         RETURNING id, design_uuid`,
        [creator, JSON.stringify(document), caseId, archived, originalDesignId]
    );
    return row;
}

function designDocument({ title, institution = "Universidad", creationDate = 1767225600000,
    email }) {
    return {
        type:     "semantic_differential",
        valid:    true,
        public:   false,
        metainfo: {
            title,
            author:      "Ana Rojas",
            institution,
            email,
            ...(creationDate === null ? {} : { creation_date: creationDate }),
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
        caseId:       999,
        tags:         [1],
        languageCode: "es_CL",
    };
}

function writeRender(root, caseRow, pageCount) {
    const directory = path.join(root, "cases", String(caseRow.id));
    fs.mkdirSync(path.join(directory, "rendered"), { recursive: true });
    const images = [];
    for (let page = 1; page <= pageCount; page += 1) {
        const relative = `cases/${caseRow.id}/rendered/page-${page}.png`;
        fs.writeFileSync(path.join(root, relative), "png");
        images.push({
            sequenceNumber: page,
            pageNumber:     page,
            contentType:    "image/png",
            width:          100,
            height:         120,
            url:            `/uploads/${relative}`,
            packagePath:    `rendered/page-${page}.png`,
            storagePath:    `/uploads/${relative}`,
            sha256:         "a".repeat(64),
            byteCount:      3,
        });
    }
    const manifest = {
        schemaVersion: "case-document-representation/v1",
        kind:          "ethical_case_document",
        metadata:      {
            caseUuid:  caseRow.case_uuid,
            title:     "Seeded case",
            author:    { firstname: "Ana", lastname: "Rojas", email: "ana-author@example.org" },
            createdAt: "2026-03-02T14:05:00.000Z",
            source:    {
                format:      "pdf",
                contentType: "application/pdf",
                pageCount,
                storagePath: "/uploads/seed-assets/seeded.pdf",
                packagePath: "source/case.pdf",
            },
            imageRepresentation: {
                status:     "completed",
                format:     "png",
                resolution: { dpi: 150, unit: "dpi" },
            },
        },
        content: {
            text:   { contentType: "text/plain", content: "Seeded case text" },
            images,
        },
    };
    fs.writeFileSync(path.join(directory, "representation.json"), JSON.stringify(manifest));
}

test("the case and design entries of a teacher's package", { skip: SKIP_REASON }, async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "ethicapp-it-takeout-content-"));
    try {
        const teacher = await insertTeacher("teacher");
        const other = await insertTeacher("other");
        const colleagueEmail = `it-1300-colleague-${randomUUID()}@example.org`;
        const tags = await insertTags();

        // A seeded case, rendered, its PDF in seed-assets.
        const seedName = `seeded-${randomUUID()}.pdf`;
        fs.mkdirSync(path.join(root, "seed-assets"), { recursive: true });
        fs.writeFileSync(path.join(root, "seed-assets", seedName), "%PDF");
        const seeded = await insertCase(teacher.id, {
            title:       "Seeded case",
            pdfPath:     `/uploads/seed-assets/${seedName}`,
            authorEmail: teacher.mail,
        });
        await insertAuthor(seeded.id, {
            firstname: "Ana", lastname: "Rojas", email: `it-1300-${randomUUID()}@example.org`,
            userId: teacher.id, order: 1, primary: true,
        });
        await insertAuthor(seeded.id, {
            firstname: "Luis", lastname: "Soto", email: colleagueEmail,
            userId: other.id, order: 2, primary: false,
        });
        await dbQuery(
            "INSERT INTO ethical_cases_tags (case_id, tag_id, assigned_by) VALUES ($1, $2, $3)",
            [seeded.id, tags.tagId, teacher.id]
        );
        await dbQuery(
            `INSERT INTO ethical_case_videos (case_id, position, youtube_video_id)
             VALUES ($1, 1, 'dQw4w9WgXcQ')`,
            [seeded.id]
        );
        await dbQuery(
            `INSERT INTO pdf_render_jobs (owner_type, owner_id, source_path, status, page_count,
                                          manifest_path)
             VALUES ('case', $1, $2, 'completed', 2, $3)`,
            [seeded.id, `/uploads/seed-assets/${seedName}`,
                `/uploads/cases/${seeded.id}/representation.json`]
        );
        writeRender(root, seeded, 2);

        // A copy whose PDF copy failed: it shares the seeded case's PDF.
        const copy = await insertCase(teacher.id, {
            title:          "Seeded case (copy)",
            pdfPath:        `/uploads/seed-assets/${seedName}`,
            originalCaseId: seeded.id,
            authorEmail:    colleagueEmail,
        });
        // An archived case, never rendered, whose PDF is missing.
        const archived = await insertCase(teacher.id, {
            title:       "Archived case",
            pdfPath:     "/uploads/cases/0/missing.pdf",
            archived:    true,
            authorEmail: colleagueEmail,
        });
        // The other teacher's public case, used by one of the teacher's designs.
        const othersCase = await insertCase(other.id, {
            title:       "Other teacher's case",
            pdfPath:     "/uploads/cases/0/other.pdf",
            authorEmail: colleagueEmail,
            licenseCode: "USED_WITH_PERMISSION",
            visibility:  "public",
        });

        const ownDesign = await insertDesign(teacher.id, {
            document: designDocument({ title: "Own case design", email: teacher.mail }),
            caseId:   seeded.id,
        });
        await dbQuery(
            "INSERT INTO designs_tags (design_id, tag_id, assigned_by) VALUES ($1, $2, $3)",
            [ownDesign.id, tags.tagId, teacher.id]
        );
        // Saved from the designs list, as the editor did before epic #1296's
        // fix: with the associated case, whose author email is a colleague's.
        const referencingDesign = await insertDesign(teacher.id, {
            document: {
                ...designDocument({ title: "Referencing design", email: teacher.mail }),
                visibility:         "private",
                sourceDesignAuthor: "Luis Soto",
                createdAt:          "2026-04-01T12:00:00.000Z",
                usesAiServices:     false,
                associatedCase:     {
                    id:              othersCase.id,
                    title:           "Other teacher's case",
                    authorFirstname: "Luis",
                    authorLastname:  "Soto",
                    authorEmail:     colleagueEmail,
                },
            },
            caseId: othersCase.id,
        });
        const brokenDesign = await insertDesign(teacher.id, {
            document: designDocument({
                title: "Broken copy", institution: "", creationDate: null, email: teacher.mail,
            }),
            caseId:           copy.id,
            archived:         true,
            originalDesignId: ownDesign.id,
        });
        const othersDesign = await insertDesign(other.id, {
            document: designDocument({ title: "Not exported", email: colleagueEmail }),
            caseId:   othersCase.id,
        });

        const cases = await buildCaseEntries({
            userId:      teacher.id,
            baseUrl:     BASE_URL,
            dbQuery,
            uploadsPath: root,
            now:         () => Date.parse("2026-12-20T10:15:00.000Z"),
            logger:      silentLogger,
        });
        const designs = await buildDesignEntries({ userId: teacher.id, dbQuery });

        // Every document is valid against its schema.
        const validators = {
            case_envelope:       validatorOf("takeout/takeout-case-envelope-v1.schema.json"),
            case_representation: validatorOf("case-document-representation-v1.schema.json"),
            design_envelope:     validatorOf("takeout/takeout-design-envelope-v1.schema.json"),
        };
        const entries = [...cases.entries, ...designs.entries];
        for (const entry of entries) {
            if (validators[entry.kind]) {
                assertValid(validators[entry.kind], entry.document, entry.path);
            }
            if (entry.sourceFile) {
                const relative = path.relative(path.resolve(root), entry.sourceFile);
                assert.ok(relative && !relative.startsWith("..") && !path.isAbsolute(relative),
                    `${entry.sourceFile} is inside the uploads root`);
            }
        }
        assertValid(validatorOf("takeout/takeout-manifest-v1.schema.json"), {
            schemaVersion:     "takeout-manifest/v1",
            kind:              "ethicapp_takeout_manifest",
            format:            "ethicapp-takeout/v1",
            generatedAt:       "2026-12-20T10:15:00.000Z",
            source:            { baseUrl: BASE_URL },
            teacher:           { name: "IT teacher" },
            entries:           entries.map(({ path: entryPath, kind, mediaType }) =>
                ({ path: entryPath, kind, mediaType })),
            designValidations: designs.designValidations,
        }, "the manifest");

        // Cases: the teacher's three, archived included, none of the other's.
        const caseEnvelopes = cases.entries.filter(entry => entry.kind === "case_envelope")
            .map(entry => entry.document);
        assert.deepEqual(caseEnvelopes.map(envelope => envelope.caseUuid),
            [seeded.case_uuid, copy.case_uuid, archived.case_uuid]);
        const [seededEnvelope, copyEnvelope, archivedEnvelope] = caseEnvelopes;

        assert.equal(seededEnvelope.files.renderedPages.length, 2);
        assert.ok(seededEnvelope.files.representation);
        assert.deepEqual(seededEnvelope.tags, [{
            taxonomyCode:    tags.taxonomyCode,
            taxonomyVersion: "2026.12",
            categoryCode:    "theme",
            tagCode:         tags.tagCode,
        }]);
        assert.deepEqual(seededEnvelope.authors, [
            { firstname: "Ana", lastname: "Rojas", primary: true, isTeacher: true },
            { firstname: "Luis", lastname: "Soto", primary: false, isTeacher: false },
        ]);
        assert.deepEqual(seededEnvelope.videos, [{ youtubeVideoId: "dQw4w9WgXcQ" }]);

        const seededPdf = path.join(root, "seed-assets", seedName);
        const pdfSources = cases.entries.filter(entry => entry.kind === "case_pdf")
            .map(entry => entry.sourceFile);
        assert.deepEqual(pdfSources, [seededPdf, seededPdf], "the copy shares its source's PDF");
        assert.equal(copyEnvelope.lineage.originalCaseUuid, seeded.case_uuid);
        assert.equal(copyEnvelope.lineage.importedFromCaseUuid, seeded.case_uuid);
        assert.deepEqual(copyEnvelope.files.renderedPages, []);
        // The copy has no author entries: its own author columns, not the teacher's email.
        assert.deepEqual(copyEnvelope.authors,
            [{ firstname: "Ana", lastname: "Rojas", primary: true, isTeacher: false }]);

        assert.equal(archivedEnvelope.archived, true);
        assert.deepEqual(archivedEnvelope.files,
            { pdf: null, representation: null, renderedPages: [] });

        // Designs: the teacher's three, archived included, none of the other's.
        const designEnvelopes = designs.entries.filter(entry => entry.kind === "design_envelope")
            .map(entry => entry.document);
        assert.deepEqual(designEnvelopes.map(envelope => envelope.designUuid),
            [ownDesign.design_uuid, referencingDesign.design_uuid, brokenDesign.design_uuid]);
        assert.ok(entries.every(entry => !entry.path.includes(othersDesign.design_uuid)));
        const [ownEnvelope, referencingEnvelope, brokenEnvelope] = designEnvelopes;

        assert.deepEqual(ownEnvelope.case, {
            caseUuid: seeded.case_uuid,
            included: true,
            envelope: `cases/${seeded.case_uuid}/envelope.json`,
        });
        assert.equal(ownEnvelope.tags[0].taxonomyCode, tags.taxonomyCode);
        assert.deepEqual(referencingEnvelope.case, {
            caseUuid:    othersCase.case_uuid,
            included:    false,
            title:       "Other teacher's case",
            attribution: null,
            licenseCode: "USED_WITH_PERMISSION",
        });
        assert.ok(entries.every(entry => !entry.path.includes(othersCase.case_uuid)),
            "another teacher's case has no entry");
        assert.equal(brokenEnvelope.archived, true);
        assert.equal(brokenEnvelope.lineage.originalDesignUuid, ownDesign.design_uuid);
        assert.equal(brokenEnvelope.case.caseUuid, copy.case_uuid);

        assert.deepEqual(designs.designValidations.map(result => result.valid),
            [true, true, false]);
        for (const entry of designs.entries.filter(item => item.kind === "design_document")) {
            for (const field of ROW_DERIVED_DESIGN_FIELDS) {
                assert.equal(Object.hasOwn(entry.document, field), false, `${entry.path} ${field}`);
            }
        }

        // No email of an author or of the other teacher leaves the database.
        const text = JSON.stringify(entries.map(entry => entry.document ?? null));
        assert.equal(text.includes(colleagueEmail), false);
        assert.equal(text.includes("ana-author@example.org"), false);
        const nonDesignDocuments = entries.filter(entry => entry.kind !== "design_document");
        assert.doesNotMatch(JSON.stringify(nonDesignDocuments.map(entry => entry.document ?? null)),
            /@/u);
    } finally {
        fs.rmSync(root, { recursive: true, force: true });
    }
});
