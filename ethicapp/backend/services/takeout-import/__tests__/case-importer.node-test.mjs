// The case import (#1463) with a fake transactional store and a temporary
// uploads root: the UUID rules of epic decision 4, re-runs that write
// nothing, authors, tags and files, one failing case rolled back alone, and
// the failures that stop the import (account anonymized, cancelled, package
// changed).
/* global AbortController, structuredClone */
import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { afterEach, beforeEach, describe, it } from "node:test";

import { derivedItemUuid } from "../case-import-plan.js";
import { CASE_IMPORT_ERROR_CODES, createCaseImporter } from "../case-importer.js";
import { PACKAGE_READ_ERROR_CODES, PackageReadError } from "../package-errors.js";

const TEACHER = 7;
const OTHER_TEACHER = 8;
const NEW_TEACHER = 9;
const IMPORT = { id: "5d1c3f9e-2a4b-4c6d-8e0f-1a2b3c4d5e6f", userId: TEACHER };
const UUID_A = "3f2b8c1e-5a4d-4c6b-9e7f-1a2b3c4d5e6f";
const UUID_B = "0b7e3c9a-2d4f-4e1a-b5c6-7d8e9f0a1b2c";
const PDF = Buffer.from("%PDF-1.7\nfake pdf bytes\n");

function envelope(caseUuid, fields = {}) {
    return {
        schemaVersion: "takeout-case-envelope/v1",
        kind:          "ethicapp_takeout_case_envelope",
        caseUuid,
        title:         `Case ${caseUuid.slice(0, 4)}`,
        languageCode:  "es_CL",
        licenseCode:   "CC-BY-4.0",
        attribution:   "Attribution text",
        rights:        { status: "own_work", licenseNotes: null, permissionStatement: null, commercialSource: null },
        authors:       [
            { firstname: "Ana", lastname: "Rojas", primary: true, isTeacher: true },
            { firstname: "Pedro", lastname: "Soto", primary: false, isTeacher: false },
        ],
        tags: [
            { taxonomyCode: "tx", taxonomyVersion: "1", categoryCode: "cat", tagCode: "known" },
            { taxonomyCode: "tx", taxonomyVersion: "1", categoryCode: "cat", tagCode: "missing" },
        ],
        videos:    [{ youtubeVideoId: "dQw4w9WgXcQ" }],
        documents: [],
        archived:  true,
        createdAt: "2026-03-02T14:05:00.000Z",
        updatedAt: "2026-03-10T09:30:00.000Z",
        lineage:   {
            originalCaseUuid:     UUID_B,
            importedFromCaseUuid: UUID_B,
            sourceTitle:          "The bridge case",
            sourceAuthor:         "Carla Méndez",
            sourceLicenseCode:    "CC-BY-SA-4.0",
        },
        files: {
            pdf:            `cases/${caseUuid}/source/case.pdf`,
            representation: null,
            renderedPages:  [],
        },
        ...fields,
    };
}

function packageCase(caseUuid, fields = {}) {
    const value = envelope(caseUuid, fields);
    return { caseUuid, envelopePath: `cases/${caseUuid}/envelope.json`, envelope: value, pdfPath: value.files.pdf };
}

// A package whose PDFs stream `PDF`, or fail as `streamErrors` says.
function fakePackage(cases, { streamErrors = {} } = {}) {
    return {
        format: "ethicapp-takeout/v2",
        cases,
        openEntryStream(entryPath) {
            const error = streamErrors[entryPath];
            return Readable.from((async function* chunks() {
                yield PDF.subarray(0, 8);
                if (error) {
                    throw error;
                }
                yield PDF.subarray(8);
            })());
        },
    };
}

// An in-memory database with snapshot transactions: BEGIN copies the
// committed state, COMMIT replaces it, ROLLBACK drops the copy. Sequences do
// not roll back, as in PostgreSQL.
function createFakeDatabase({ failures = {} } = {}) {
    let committed = {
        users: [
            { id: TEACHER, mail: "ana@example.org", firstname: "Ana", lastname: "Account", anonymized: false },
            { id: OTHER_TEACHER, mail: "otro@example.org", firstname: "Otro", lastname: "Docente", anonymized: false },
            { id: NEW_TEACHER, mail: "nora@example.org", firstname: "Nora", lastname: "Nueva", anonymized: false },
        ],
        // The stored item outcomes of each import being processed.
        imports: { [IMPORT.id]: {} },
        cases:   [],
        authors: [{ id: 1, firstname: "Ana", lastname: "Existing", email: "ANA@example.org" }],
        links:   [],
        tags:    [],
        videos:  [],
        renders: [],
    };
    let nextCaseId = 100;
    let nextAuthorId = 500;
    const log = [];

    const pool = {
        async connect() {
            let tx = null;
            return {
                async query(sql) {
                    log.push(sql);
                    if (sql === "BEGIN") {
                        tx = structuredClone(committed);
                    } else if (sql === "COMMIT") {
                        committed = tx;
                        tx = null;
                    } else if (sql === "ROLLBACK") {
                        tx = null;
                    }
                    return { rows: [] };
                },
                release() {},
                // A statement outside a transaction commits on its own.
                state: () => tx ?? committed,
            };
        },
    };

    function fail(name, ...args) {
        if (failures[name]?.(...args)) {
            throw Object.assign(new Error("database said no, quoting a value"), { code: "23514" });
        }
    }

    const statements = client => ({
        async lockTeacher(userId) {
            const user = client.state().users.find(row => row.id === userId && !row.anonymized);
            return user
                ? { id: user.id, mail: user.mail, firstname: user.firstname, lastname: user.lastname }
                : null;
        },
        async loadOutcomes(importId) {
            const outcomes = client.state().imports[importId];
            return outcomes ? new Map(Object.entries(structuredClone(outcomes))) : null;
        },
        async recordOutcome(importId, key, outcome) {
            const outcomes = client.state().imports[importId];
            if (!outcomes) {
                return false;
            }
            outcomes[key] = structuredClone(outcome);
            return true;
        },
        async findCaseByUuid(uuid) {
            const row = client.state().cases.find(caseRow => caseRow.uuid === uuid);
            return row ? { id: row.id, uuid: row.uuid, creator: row.creator } : null;
        },
        async knownLicenses(codes) {
            return new Set(codes.filter(code => ["CC-BY-4.0", "CC-BY-SA-4.0"].includes(code)));
        },
        async knownLanguages(codes) {
            return new Set(codes.filter(code => ["es_CL", "en_US"].includes(code)));
        },
        async matchingTags(tags) {
            return tags.filter(tag => tag.tagCode === "known").map(tag => ({
                id:               3, taxonomy_code:    tag.taxonomyCode, category_code:    tag.categoryCode,
                tag_code:         tag.tagCode, usable_for_cases: true, is_active:        true,
            }));
        },
        async nextCaseId() {
            nextCaseId += 1;
            return nextCaseId;
        },
        async insertCase(row) {
            fail("insertCase", row);
            if (client.state().cases.some(caseRow => caseRow.uuid === row.uuid)) {
                return false;
            }
            client.state().cases.push({ ...row });
            return true;
        },
        async authorEntry(author, teacher) {
            const state = client.state();
            if (author.isTeacher && teacher.mail) {
                let existing = state.authors.find(entry => entry.email.toLowerCase() === teacher.mail.toLowerCase());
                if (!existing) {
                    nextAuthorId += 1;
                    existing = { id: nextAuthorId, firstname: teacher.firstname, lastname: teacher.lastname, email: teacher.mail };
                    state.authors.push(existing);
                }
                return { authorId: existing.id, email: teacher.mail, firstname: existing.firstname, lastname: existing.lastname };
            }
            nextAuthorId += 1;
            const email = `takeout-author-${nextAuthorId}@imported.invalid`;
            state.authors.push({ id: nextAuthorId, firstname: author.firstname, lastname: author.lastname, email });
            return { authorId: nextAuthorId, email, firstname: author.firstname, lastname: author.lastname };
        },
        async linkAuthor(link) {
            client.state().links.push(link);
        },
        async insertTags(caseId, tagIds, assignedBy) {
            client.state().tags.push(...tagIds.map(tagId => ({ caseId, tagId, assignedBy })));
        },
        async insertVideos(caseId, videoIds) {
            fail("insertVideos", caseId);
            client.state().videos.push(...videoIds.map(videoId => ({ caseId, videoId })));
        },
        async insertDocuments() {},
        async queueRender(job) {
            fail("queueRender", job);
            client.state().renders.push(job);
        },
    });

    return {
        pool,
        statements,
        log,
        state: () => committed,
        // Everything but the stored outcomes.
        rows:  () => {
            const { imports, ...rows } = structuredClone(committed);
            void imports;
            return rows;
        },
        outcomes: importId => committed.imports[importId],
        startImport(importId) {
            committed.imports[importId] = {};
        },
        forgetImport(importId) {
            delete committed.imports[importId];
        },
        anonymize(userId) {
            committed.users.find(user => user.id === userId).anonymized = true;
        },
        addCase(row) {
            committed.cases.push(row);
        },
    };
}

describe("case import (#1463)", () => {
    let root;
    let db;
    let warnings;

    function makeImporter(database = db) {
        return createCaseImporter({
            getPool:     async () => database.pool,
            uploadsRoot: root,
            statements:  database.statements,
            logger:      { warn: (...args) => warnings.push(args.join(" ")), info() {}, error() {} },
        });
    }

    function pdfOnDisk(caseId) {
        return fs.existsSync(path.join(root, "cases", String(caseId), "case.pdf"));
    }

    beforeEach(() => {
        root = fs.mkdtempSync(path.join(os.tmpdir(), "ethicapp-case-import-"));
        db = createFakeDatabase();
        warnings = [];
    });

    afterEach(() => {
        fs.rmSync(root, { recursive: true, force: true });
    });

    it("imports a new case with the package's UUID, its rows, its PDF and its render", async () => {
        const progress = [];
        const result = await makeImporter().importCases({
            importRequest: IMPORT,
            pkg:           fakePackage([packageCase(UUID_A)]),
            onCaseDone:    async entry => progress.push(entry.outcome),
        });

        const [row] = db.state().cases;
        assert.equal(row.uuid, UUID_A);
        assert.equal(row.creator, TEACHER);
        assert.equal(row.pdfPath, `/uploads/cases/${row.id}/case.pdf`);
        assert.equal(row.archived, true);
        assert.equal(row.licenseCode, "CC-BY-4.0");
        assert.equal(row.sourceLicenseCode, "CC-BY-SA-4.0");
        assert.equal(row.sourceTitle, "The bridge case");
        assert.equal(row.createdAt, "2026-03-02T14:05:00.000Z");
        // The legacy columns name the teacher's own author entry, unchanged.
        assert.deepEqual([row.authorFirstname, row.authorLastname, row.authorEmail],
            ["Ana", "Existing", "ana@example.org"]);
        assert.deepEqual(db.state().authors[0],
            { id: 1, firstname: "Ana", lastname: "Existing", email: "ANA@example.org" });
        assert.deepEqual(fs.readFileSync(path.join(root, "cases", String(row.id), "case.pdf")), PDF);

        assert.deepEqual(db.state().links.map(link => [link.authorId, link.userId, link.order, link.primary]),
            [[1, TEACHER, 1, true], [501, null, 2, false]]);
        assert.equal(db.state().authors.at(-1).email, "takeout-author-501@imported.invalid");
        assert.deepEqual(db.state().tags, [{ caseId: row.id, tagId: 3, assignedBy: TEACHER }]);
        assert.deepEqual(db.state().videos, [{ caseId: row.id, videoId: "dQw4w9WgXcQ" }]);
        const [render] = db.state().renders;
        assert.equal(render.caseId, row.id);
        assert.equal(render.byteCount, PDF.length);
        assert.match(render.sha256, /^[0-9a-f]{64}$/);
        assert.deepEqual(render.metadata, { reason: "takeout_import", caseUuid: UUID_A, importId: IMPORT.id });

        assert.deepEqual(result.entries, [{
            sourceUuid:  UUID_A,
            uuid:        UUID_A,
            title:       "Case 3f2b",
            outcome:     "imported",
            reasons:     ["tags-dropped"],
            droppedTags: [{ taxonomyCode: "tx", categoryCode: "cat", tagCode: "missing", reason: "tag-unknown" }],
        }]);
        assert.deepEqual([...result.localCases], [[UUID_A, { id: row.id, uuid: UUID_A, outcome: "imported" }]]);
        assert.deepEqual(progress, ["imported"]);
        assert.deepEqual(db.outcomes(IMPORT.id), {
            [`case:${UUID_A}`]: { entry: result.entries[0], local: { id: row.id, uuid: UUID_A } },
        });
    });

    it("creates the teacher's missing author entry from the account, not the envelope", async () => {
        const request = { id: "6e2d4f0a-3b5c-4d7e-9f1a-2b3c4d5e6f70", userId: NEW_TEACHER };
        db.startImport(request.id);

        await makeImporter().importCases({ importRequest: request, pkg: fakePackage([packageCase(UUID_A)]) });

        const entry = db.state().authors.find(author => author.email === "nora@example.org");
        assert.deepEqual([entry.firstname, entry.lastname], ["Nora", "Nueva"]);
        const [row] = db.state().cases;
        assert.deepEqual([row.authorFirstname, row.authorLastname], ["Nora", "Nueva"]);
        assert.deepEqual(db.state().links[0], { caseId: row.id, authorId: entry.id, userId: NEW_TEACHER, order: 1, primary: true });
    });

    it("leaves the teacher's own case untouched and reports it already present", async () => {
        db.addCase({ id: 50, uuid: UUID_A, creator: TEACHER, title: "Edited later" });
        const before = db.rows();

        const result = await makeImporter().importCases({
            importRequest: IMPORT, pkg: fakePackage([packageCase(UUID_A)]),
        });

        assert.deepEqual(db.rows(), before);
        assert.equal(result.entries[0].outcome, "already-present");
        assert.equal(result.entries[0].uuid, UUID_A);
        assert.deepEqual(result.localCases.get(UUID_A), { id: 50, uuid: UUID_A, outcome: "already-present" });
        assert.deepEqual(db.outcomes(IMPORT.id)[`case:${UUID_A}`].local, { id: 50, uuid: UUID_A });
    });

    it("copies another teacher's UUID under a UUID derived from the teacher", async () => {
        db.addCase({ id: 50, uuid: UUID_A, creator: OTHER_TEACHER });

        const result = await makeImporter().importCases({
            importRequest: IMPORT, pkg: fakePackage([packageCase(UUID_A)]),
        });

        const copyUuid = derivedItemUuid({ userId: TEACHER, kind: "case", sourceUuid: UUID_A });
        assert.equal(result.entries[0].outcome, "imported-as-copy");
        assert.equal(result.entries[0].uuid, copyUuid);
        assert.equal(db.state().cases.filter(row => row.uuid === copyUuid).length, 1);
    });

    it("finds the copy again in a later import, or creates it again once deleted", async () => {
        db.addCase({ id: 50, uuid: UUID_A, creator: OTHER_TEACHER });
        const importer = makeImporter();
        const pkg = fakePackage([packageCase(UUID_A)]);
        const later = { id: "6e2d4f0a-3b5c-4d7e-9f1a-2b3c4d5e6f70", userId: TEACHER };
        const latest = { id: "7f3e5a1b-4c6d-4e8f-8a2b-3c4d5e6f7081", userId: TEACHER };
        db.startImport(later.id);
        db.startImport(latest.id);

        const first = await importer.importCases({ importRequest: IMPORT, pkg });
        const afterFirst = db.rows();
        const second = await importer.importCases({ importRequest: later, pkg });
        const secondRows = db.rows();
        db.state().cases = db.state().cases.filter(row => row.uuid !== first.entries[0].uuid);
        const third = await importer.importCases({ importRequest: latest, pkg });

        assert.deepEqual(secondRows, afterFirst);
        assert.deepEqual(second.entries[0], {
            ...first.entries[0], outcome: "already-present", reasons: [], droppedTags: [],
        });
        assert.deepEqual(second.localCases.get(UUID_A), { ...first.localCases.get(UUID_A), outcome: "already-present" });
        assert.equal(third.entries[0].outcome, "imported-as-copy");
        assert.equal(third.entries[0].uuid, first.entries[0].uuid);
        assert.notEqual(third.localCases.get(UUID_A).id, first.localCases.get(UUID_A).id);
    });

    it("fails a copy whose derived UUID belongs to another teacher", async () => {
        db.addCase({ id: 50, uuid: UUID_A, creator: OTHER_TEACHER });
        db.addCase({ id: 51, uuid: derivedItemUuid({ userId: TEACHER, kind: "case", sourceUuid: UUID_A }), creator: OTHER_TEACHER });

        const result = await makeImporter().importCases({
            importRequest: IMPORT, pkg: fakePackage([packageCase(UUID_A)]),
        });

        assert.equal(result.entries[0].outcome, "failed");
        assert.deepEqual(result.entries[0].reasons, ["uuid-conflict"]);
        assert.equal(result.localCases.size, 0);
        assert.deepEqual(db.outcomes(IMPORT.id)[`case:${UUID_A}`], { entry: result.entries[0], local: null });
    });

    it("re-runs the import from its stored outcomes: same entries, nothing written again", async () => {
        db.addCase({ id: 50, uuid: UUID_B, creator: OTHER_TEACHER });
        const noPdf = packageCase(UUID_A, { files: { pdf: null, representation: null, renderedPages: [] } });
        const copied = packageCase(UUID_B);
        const pkg = fakePackage([noPdf, copied]);
        const importer = makeImporter();
        const controller = new AbortController();

        // The first run stops after its first case, as a dead process would.
        await assert.rejects(importer.importCases({
            importRequest: IMPORT, pkg, signal: controller.signal, onCaseDone: async () => controller.abort(),
        }), { code: CASE_IMPORT_ERROR_CODES.IMPORT_CANCELLED });
        const progress = [];
        const rerun = await importer.importCases({
            importRequest: IMPORT, pkg, onCaseDone: async entry => progress.push(entry.sourceUuid),
        });
        const afterRerun = db.rows();
        const again = await importer.importCases({ importRequest: IMPORT, pkg });

        assert.deepEqual(rerun.entries.map(entry => [entry.outcome, entry.reasons]), [
            ["imported", ["pdf-missing", "tags-dropped"]],
            ["imported-as-copy", ["tags-dropped"]],
        ]);
        assert.equal(rerun.entries[0].droppedTags.length, 1);
        assert.deepEqual(progress, [UUID_A, UUID_B]);
        assert.deepEqual(again.entries, rerun.entries);
        assert.deepEqual([...again.localCases], [...rerun.localCases]);
        assert.deepEqual(db.rows(), afterRerun);
        assert.equal(db.state().cases.length, 3);
    });

    it("stops with IMPORT_CANCELLED when the import row is gone", async () => {
        db.forgetImport(IMPORT.id);

        await assert.rejects(makeImporter().importCases({
            importRequest: IMPORT, pkg: fakePackage([packageCase(UUID_A)]),
        }), { code: CASE_IMPORT_ERROR_CODES.IMPORT_CANCELLED });
        assert.deepEqual(db.state().cases, []);
    });

    it("imports a case without a PDF, and drops unknown languages and lineage licenses", async () => {
        const item = packageCase(UUID_A, {
            languageCode: "xx_XX",
            tags:         [],
            lineage:      { ...envelope(UUID_A).lineage, sourceLicenseCode: "NEW-LICENSE" },
            files:        { pdf: null, representation: null, renderedPages: [] },
        });

        const result = await makeImporter().importCases({ importRequest: IMPORT, pkg: fakePackage([item]) });

        const [row] = db.state().cases;
        assert.equal(row.pdfPath, "");
        assert.equal(row.languageCode, null);
        assert.equal(row.sourceLicenseCode, null);
        assert.deepEqual(db.state().renders, []);
        assert.equal(pdfOnDisk(row.id), false);
        assert.deepEqual(result.entries[0].reasons, ["pdf-missing", "language-unknown", "source-license-unknown"]);
        assert.equal(result.entries[0].outcome, "imported");
    });

    it("drops a lineage author that holds an email address, silently (no author emails)", async () => {
        const item = packageCase(UUID_A, {
            tags:    [],
            lineage: { ...envelope(UUID_A).lineage, sourceAuthor: "carla@example.org" },
        });

        const result = await makeImporter().importCases({ importRequest: IMPORT, pkg: fakePackage([item]) });

        const [row] = db.state().cases;
        assert.equal(row.sourceAuthor, null);
        assert.equal(row.sourceTitle, "The bridge case");
        assert.deepEqual(result.entries[0].reasons, []);
    });

    it("does not import a case under a license the installation lacks", async () => {
        const result = await makeImporter().importCases({
            importRequest: IMPORT, pkg: fakePackage([packageCase(UUID_A, { licenseCode: "NEW-LICENSE" })]),
        });

        assert.deepEqual(db.state().cases, []);
        assert.deepEqual(result.entries[0], {
            sourceUuid:  UUID_A, uuid:        null, title:       "Case 3f2b", outcome:     "failed",
            reasons:     ["license-unknown"], droppedTags: [],
        });
    });

    it("rolls back a failing case alone and goes on with the next", async () => {
        const failing = packageCase(UUID_A, { videos: [{ youtubeVideoId: "dQw4w9WgXcQ" }] });
        const fine = packageCase(UUID_B, { videos: [] });
        db = createFakeDatabase({ failures: { insertVideos: caseId => caseId === 101 } });

        const result = await makeImporter().importCases({
            importRequest: IMPORT, pkg: fakePackage([failing, fine]),
        });

        assert.deepEqual(result.entries.map(entry => [entry.sourceUuid, entry.outcome, entry.reasons]), [
            [UUID_A, "failed", ["write-failed"]],
            [UUID_B, "imported", ["tags-dropped"]],
        ]);
        assert.deepEqual(db.state().cases.map(row => row.uuid), [UUID_B]);
        assert.equal(db.state().authors.length, 2);
        assert.equal(fs.existsSync(path.join(root, "cases", "101")), false);
        assert.equal(pdfOnDisk(102), true);
        assert.equal(warnings.length, 1);
        assert.match(warnings[0], /write-failed \(23514\)/);
        assert.doesNotMatch(warnings[0], /Case|quoting/);
    });

    it("deletes the PDF it wrote when the case's transaction fails afterwards", async () => {
        db = createFakeDatabase({ failures: { queueRender: () => true } });

        const result = await makeImporter().importCases({
            importRequest: IMPORT, pkg: fakePackage([packageCase(UUID_A)]),
        });

        assert.equal(result.entries[0].outcome, "failed");
        assert.deepEqual(db.state().cases, []);
        assert.deepEqual(fs.readdirSync(path.join(root, "cases")), []);
    });

    it("stops the import when the package changes while a PDF streams, deleting the file", async () => {
        const error = new PackageReadError(PACKAGE_READ_ERROR_CODES.ENTRY_CHECKSUM_MISMATCH,
            { entryPath: `cases/${UUID_A}/source/case.pdf` });
        const pkg = fakePackage([packageCase(UUID_A)], { streamErrors: { [`cases/${UUID_A}/source/case.pdf`]: error } });

        await assert.rejects(makeImporter().importCases({ importRequest: IMPORT, pkg }), error);

        assert.deepEqual(db.state().cases, []);
        assert.equal(fs.existsSync(path.join(root, "cases", "101", "case.pdf")), false);
    });

    it("stops the import with a stable code once the teacher is anonymized", async () => {
        db.anonymize(TEACHER);

        await assert.rejects(
            makeImporter().importCases({ importRequest: IMPORT, pkg: fakePackage([packageCase(UUID_A)]) }),
            { code: CASE_IMPORT_ERROR_CODES.TEACHER_ACCOUNT_UNAVAILABLE }
        );
        assert.deepEqual(db.state().cases, []);
        assert.ok(db.log.includes("ROLLBACK"));
    });

    it("stops between cases once the signal is aborted", async () => {
        const controller = new AbortController();

        await assert.rejects(makeImporter().importCases({
            importRequest: IMPORT,
            pkg:           fakePackage([packageCase(UUID_A), packageCase(UUID_B)]),
            signal:        controller.signal,
            onCaseDone:    async () => controller.abort(),
        }), { code: CASE_IMPORT_ERROR_CODES.IMPORT_CANCELLED });

        assert.deepEqual(db.state().cases.map(row => row.uuid), [UUID_A]);
    });
});
