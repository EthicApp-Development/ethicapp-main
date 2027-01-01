// Integration tests for the design import of a takeout package (#1464),
// against a real PostgreSQL database with migrations V1-V63 applied.
// Packages are written by the takeout export's own assembly (or, for v1, its
// zip writer) and read by the package reader (#1462); cases go through the
// real case import (#1463) first:
//
// - the designs of a v1 package (converted, with their warnings) and of a v2
//   package (incomplete, and one left out by the export), with every column;
// - links to an imported case, an already-present case, an existing own or
//   public case by UUID, and imports without a case otherwise, including a
//   stored local case deleted before a re-run;
// - a second import of the same package: every design already present,
//   nothing changed;
// - another teacher's package: copies under derived UUIDs, linked to the
//   copied case;
// - unregistered AI service ids kept and listed;
// - a v1 lineage author that holds an email address not stored, for the
//   design and its case;
// - a failing design rolled back alone;
// - a re-run after an interruption recording an uninterrupted run's summary;
// - an anonymized teacher stopping the import with nothing written.
//
// Run with `npm run test:integration`, setting ETHICAPP_INTEGRATION_DATABASE_URL
// to a disposable database. Each test uses accounts of its own.
import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

import {
    completeDesignV2,
    incompleteDesignV2,
} from "../../takeout/__tests__/takeout-design-fixtures.mjs";
import { derivedItemUuid } from "../case-import-plan.js";
import { CASE_IMPORT_ERROR_CODES } from "../case-importer.js";
import { designImportStatements } from "../design-import-statements.js";
import {
    CASE_UUID,
    DESIGN_UUID,
    LEFT_OUT_DESIGN_UUID,
    REFERENCED_DESIGN_UUID,
    example,
    relist,
    repackPackage,
    serialize,
    writeV1Package,
    writeV2Package,
} from "./takeout-import-fixtures.mjs";
import {
    SKIP_REASON,
    closePool,
    createTeacher,
    ensureExampleDesignTag,
    ensureExampleTag,
    makePipeline,
    makeRoot,
    query,
    runPipeline,
    storedOutcomes,
    writeTestPackage,
} from "./takeout-import-integration-helpers.mjs";

test.after(closePool);

const REFERENCED_CASE_UUID = "5e6f7a8b-9c0d-4e1f-a2b3-c4d5e6f7a8b9";

// The fixtures' packages hold these UUIDs; each test that uses them starts
// without them.
async function forgetFixtureItems() {
    await query("DELETE FROM designs WHERE design_uuid = ANY($1::uuid[])",
        [[DESIGN_UUID, REFERENCED_DESIGN_UUID, LEFT_OUT_DESIGN_UUID]]);
    await query("DELETE FROM ethical_cases WHERE case_uuid = ANY($1::uuid[])",
        [[CASE_UUID, REFERENCED_CASE_UUID]]);
}

async function designRow(uuid) {
    const [row] = await query(`
        SELECT d.id, d.design_uuid, d.creator, d.design, d.case_id, c.case_uuid,
               d.visibility, d.public, d.license_code, d.attribution_text,
               d.original_design_id, d.imported_from_design_id, d.source_design_title,
               d.source_design_author, d.source_design_license_code, d.is_editable_copy,
               d.language_code, d.archived, d.complete, d.completeness_errors, d.author_name,
               d.content_revision,
               to_char(d.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS') AS created_at,
               COALESCE((SELECT array_agg(dt.tag_id ORDER BY dt.tag_id)
                         FROM designs_tags dt WHERE dt.design_id = d.id), '{}') AS tag_ids
        FROM designs d
        LEFT JOIN ethical_cases c ON c.id = d.case_id
        WHERE d.design_uuid = $1
    `, [uuid]);
    return row;
}

// Everything an import may write for the given designs.
async function snapshot(uuids) {
    const rows = [];
    for (const uuid of uuids) {
        rows.push(await designRow(uuid) ?? null);
    }
    return rows;
}

async function createCase(creator, { visibility = "private", archived = false, uuid = randomUUID() } = {}) {
    const [row] = await query(`
        INSERT INTO ethical_cases (case_uuid, title, pdf_path, creator, visibility, archived)
        VALUES ($1, 'Existing case', '', $2, $3, $4)
        RETURNING id
    `, [uuid, creator, visibility, archived]);
    return { id: Number(row.id), uuid };
}

const includedCase = caseUuid => ({
    caseUuid, included: true, envelope: `cases/${caseUuid}/envelope.json`,
});
const referencedCase = (caseUuid, title) => ({
    caseUuid, included: false, title, attribution: null, licenseCode: null,
});

function packageRoot(root) {
    return fs.mkdtempSync(path.join(root, "package-"));
}

test("design import: imports the designs of a v1 package, converted, with their warnings", {
    skip: SKIP_REASON,
}, async () => {
    await forgetFixtureItems();
    await ensureExampleTag();
    const tagId = await ensureExampleDesignTag();
    const teacherId = await createTeacher();
    const root = makeRoot();
    const packagePath = await writeV1Package(packageRoot(root));

    const { summary, progress } = await runPipeline(makePipeline(path.join(root, "uploads")),
        { userId: teacherId, packagePath });

    const [caseRow] = await query("SELECT id FROM ethical_cases WHERE case_uuid = $1", [CASE_UUID]);
    const own = await designRow(DESIGN_UUID);
    assert.deepEqual({ ...own, id: undefined, design: undefined, completeness_errors: undefined }, {
        id:                         undefined,
        design_uuid:                DESIGN_UUID,
        creator:                    teacherId,
        design:                     undefined,
        case_id:                    Number(caseRow.id),
        case_uuid:                  CASE_UUID,
        visibility:                 "private",
        public:                     false,
        license_code:               "CC-BY-SA-4.0",
        attribution_text:           null,
        original_design_id:         null,
        imported_from_design_id:    null,
        source_design_title:        null,
        source_design_author:       null,
        source_design_license_code: null,
        is_editable_copy:           true,
        language_code:              "es_CL",
        archived:                   false,
        complete:                   false,
        completeness_errors:        undefined,
        author_name:                null,
        content_revision:           1,
        created_at:                 "2026-03-11T16:20:00",
        tag_ids:                    [tagId],
    });
    assert.equal(own.design.schemaVersion, "ethicapp-design/v2");
    assert.equal(own.design.title, "Bridge dilemma");
    assert.equal(own.design.metainfo, undefined);
    assert.deepEqual(own.completeness_errors.map(error => [error.code, error.path]),
        [["empty-text", "/phases/0/instructions"]]);
    assert.ok(own.completeness_errors[0].phaseKey, "stored as the save routes store it");

    const referenced = await designRow(REFERENCED_DESIGN_UUID);
    assert.equal(referenced.case_id, null);
    assert.equal(referenced.archived, true);
    assert.equal(referenced.language_code, "en_US");
    assert.deepEqual([referenced.source_design_title, referenced.source_design_author,
        referenced.source_design_license_code, referenced.original_design_id],
    ["Stakeholder ranking", "Carla Méndez", "CC-BY-SA-4.0", null]);

    const warnings = [{ code: "field-defaulted", path: "/phases/0/instructions" }];
    const incomplete = [{ code: "empty-text", path: "/phases/0/instructions" }];
    assert.deepEqual(summary.designs, [
        {
            sourceUuid:             DESIGN_UUID, uuid:                   DESIGN_UUID, title:                  "Diferencial semántico: el caso del puente",
            outcome:                "imported", reasons:                ["upgrade-warnings", "incomplete"], droppedTags:            [],
            caseUuid:               CASE_UUID, missingCase:            null, upgradeWarnings:        warnings,
            completenessErrors:     incomplete, unregisteredServiceIds: [], documentErrors:         [],
        },
        {
            sourceUuid:             REFERENCED_DESIGN_UUID, uuid:                   REFERENCED_DESIGN_UUID, title:                  "Ranking of stakeholders",
            outcome:                "imported", reasons:                ["case-missing", "upgrade-warnings", "incomplete"], droppedTags:            [],
            caseUuid:               null,
            missingCase:            { caseUuid: REFERENCED_CASE_UUID, title: "The pharmacy case", included: false },
            upgradeWarnings:        warnings, completenessErrors:     incomplete, unregisteredServiceIds: [],
            documentErrors:         [],
        },
    ]);
    assert.deepEqual(summary.unregisteredServiceIds, []);
    assert.deepEqual(progress.filter(report => report.stage === "designs").map(report => report.processedItems),
        [1, 2, 3]);
    assert.deepEqual(progress.at(-1), { stage: "finishing", processedItems: 3, totalItems: 3 });
    fs.rmSync(root, { recursive: true, force: true });
});

test("design import: a v1 lineage author that holds an email address is not stored, for designs and cases", {
    skip: SKIP_REASON,
}, async () => {
    await forgetFixtureItems();
    await ensureExampleTag();
    const teacherId = await createTeacher();
    const root = makeRoot();
    const source = await writeV1Package(packageRoot(root));
    // A v1 envelope may carry an email address as the lineage author; the
    // v1 schemas allow it (README, decision "No author emails").
    const packagePath = repackPackage(source, path.join(root, "with-emails.zip"), ({ files, manifest }) => {
        for (const entryPath of [
            `cases/${CASE_UUID}/envelope.json`,
            `designs/${REFERENCED_DESIGN_UUID}/envelope.json`,
        ]) {
            const envelope = JSON.parse(Buffer.from(files.get(entryPath)).toString("utf8"));
            envelope.lineage.sourceAuthor = "carla.mendez@example.org";
            const bytes = serialize(envelope);
            files.set(entryPath, bytes);
            relist(manifest, entryPath, bytes);
        }
    });

    const { summary } = await runPipeline(makePipeline(path.join(root, "uploads")),
        { userId: teacherId, packagePath });

    const design = await designRow(REFERENCED_DESIGN_UUID);
    assert.equal(design.source_design_author, null);
    assert.equal(design.source_design_title, "Stakeholder ranking");
    const [caseRow] = await query(
        "SELECT source_case_author, source_case_title FROM ethical_cases WHERE case_uuid = $1", [CASE_UUID]);
    assert.deepEqual(caseRow, { source_case_author: null, source_case_title: "The bridge case" });
    // Silent: no reason names it.
    assert.deepEqual(summary.cases[0].reasons, []);
    assert.deepEqual(summary.designs[1].reasons, ["case-missing", "upgrade-warnings", "incomplete"]);
    fs.rmSync(root, { recursive: true, force: true });
});

test("design import: imports an incomplete design of a v2 package and lists the design the export left out", {
    skip: SKIP_REASON,
}, async () => {
    await forgetFixtureItems();
    await ensureExampleTag();
    const tagId = await ensureExampleDesignTag();
    const teacherId = await createTeacher();
    const root = makeRoot();
    const document = incompleteDesignV2();
    const packagePath = await writeV2Package(packageRoot(root), { designDocument: document });

    const { summary } = await runPipeline(makePipeline(path.join(root, "uploads")),
        { userId: teacherId, packagePath });

    const row = await designRow(DESIGN_UUID);
    assert.deepEqual(row.design, document);
    assert.equal(row.case_uuid, CASE_UUID);
    assert.equal(row.complete, false);
    assert.deepEqual(row.tag_ids, [tagId]);
    assert.equal(row.content_revision, 1);
    assert.deepEqual(summary.counts, { cases: 1, designs: 1, leftOutDesigns: 1, activities: 1 });
    assert.deepEqual(summary.designs.map(entry => [entry.sourceUuid, entry.outcome, entry.reasons,
        entry.completenessErrors, entry.documentErrors]), [
        [DESIGN_UUID, "imported", ["incomplete"],
            [{ code: "empty-text", path: "/title" }, { code: "empty-text", path: "/phases/0/instructions" }], []],
        [LEFT_OUT_DESIGN_UUID, "left-out", ["not-exported"], [], [{ code: "invalid-document", path: "" }]],
    ]);
    assert.equal(summary.designs[1].title, "Old design");
    assert.equal(await designRow(LEFT_OUT_DESIGN_UUID), undefined);
    fs.rmSync(root, { recursive: true, force: true });
});

test("design import: links each design to its case by UUID, or imports it without one", {
    skip: SKIP_REASON,
}, async () => {
    await ensureExampleTag();
    const teacherId = await createTeacher();
    const otherTeacher = await createTeacher({ firstname: "Olga", lastname: "Owner" });
    const presentCase = await createCase(teacherId);
    const ownCase = await createCase(teacherId);
    const publicCase = await createCase(otherTeacher, { visibility: "public" });
    const privateCase = await createCase(otherTeacher);
    const [importedCase, failingCase, absentCase] = [randomUUID(), randomUUID(), randomUUID()];
    const designUuids = Array.from({ length: 7 }, () => randomUUID());
    const cases = [
        includedCase(importedCase),
        includedCase(presentCase.uuid),
        referencedCase(ownCase.uuid, "My own case"),
        referencedCase(publicCase.uuid, "A public case"),
        referencedCase(privateCase.uuid, "Someone's private case"),
        referencedCase(absentCase, "A case from elsewhere"),
        includedCase(failingCase),
    ];
    const root = makeRoot();
    const packagePath = await writeTestPackage(root, {
        cases: [
            { caseUuid: importedCase, changes: { title: "Imported case" } },
            { caseUuid: presentCase.uuid, changes: { title: "Present case" } },
            { caseUuid: failingCase, changes: { title: "Failing case", licenseCode: "IT-1464-LICENSE" } },
        ],
        designs: designUuids.map((designUuid, index) => ({
            designUuid,
            document: completeDesignV2(),
            changes:  { case: cases[index], tags: [] },
        })),
    });

    const { summary } = await runPipeline(makePipeline(path.join(root, "uploads")),
        { userId: teacherId, packagePath });

    assert.deepEqual(summary.cases.map(entry => entry.outcome), ["imported", "already-present", "failed"]);
    assert.deepEqual(summary.designs.map(entry => [entry.outcome, entry.caseUuid, entry.missingCase]), [
        ["imported", importedCase, null],
        ["imported", presentCase.uuid, null],
        ["imported", ownCase.uuid, null],
        ["imported", publicCase.uuid, null],
        ["imported", null, { caseUuid: privateCase.uuid, title: "Someone's private case", included: false }],
        ["imported", null, { caseUuid: absentCase, title: "A case from elsewhere", included: false }],
        ["imported", null, { caseUuid: failingCase, title: "Failing case", included: true }],
    ]);
    const rows = await snapshot(designUuids);
    assert.deepEqual(rows.map(row => row.case_uuid),
        [importedCase, presentCase.uuid, ownCase.uuid, publicCase.uuid, null, null, null]);
    assert.deepEqual(summary.designs.map(entry => entry.reasons),
        [[], [], [], [], ["case-missing"], ["case-missing"], ["case-missing"]]);
    fs.rmSync(root, { recursive: true, force: true });
});

test("design import: a stored local case deleted before a re-run leaves the design without a case", {
    skip: SKIP_REASON,
}, async () => {
    await ensureExampleTag();
    const teacherId = await createTeacher();
    const [caseUuid, designUuid] = [randomUUID(), randomUUID()];
    const root = makeRoot();
    const packagePath = await writeTestPackage(root, {
        cases:   [{ caseUuid, changes: { title: "Deleted later" } }],
        designs: [{ designUuid, document: completeDesignV2(), changes: { case: includedCase(caseUuid), tags: [] } }],
    });
    const runImport = makePipeline(path.join(root, "uploads"));

    // The process dies after the cases: the designs stage's first report fails.
    const interrupted = runPipeline(runImport, {
        userId:     teacherId, packagePath, finish:     false,
        stillThere: report => report.stage !== "designs",
    });
    await assert.rejects(interrupted, { code: CASE_IMPORT_ERROR_CODES.IMPORT_CANCELLED });
    const [{ id: importId }] = await query(
        "SELECT id FROM takeout_imports WHERE user_id = $1", [teacherId]);
    assert.deepEqual(Object.keys(await storedOutcomes(importId)), [`case:${caseUuid}`]);
    await query("DELETE FROM ethical_cases WHERE case_uuid = $1", [caseUuid]);

    const rerun = await runPipeline(runImport, { userId: teacherId, packagePath, importId });

    assert.equal(rerun.summary.cases[0].outcome, "imported");
    assert.deepEqual(rerun.summary.designs[0].missingCase,
        { caseUuid, title: "Deleted later", included: true });
    assert.deepEqual(rerun.summary.designs[0].reasons, ["case-missing"]);
    assert.equal((await designRow(designUuid)).case_id, null);
    fs.rmSync(root, { recursive: true, force: true });
});

test("design import: a second import of the same package finds every design already present", {
    skip: SKIP_REASON,
}, async () => {
    await ensureExampleTag();
    await ensureExampleDesignTag();
    const teacherId = await createTeacher();
    const [caseUuid, first, second] = [randomUUID(), randomUUID(), randomUUID()];
    const root = makeRoot();
    const packagePath = await writeTestPackage(root, {
        cases:   [{ caseUuid }],
        designs: [
            { designUuid: first, document: completeDesignV2(), changes: { case: includedCase(caseUuid) } },
            { designUuid: second, document: incompleteDesignV2(), changes: { case: null, archived: true } },
        ],
    });
    const runImport = makePipeline(path.join(root, "uploads"));

    await runPipeline(runImport, { userId: teacherId, packagePath });
    await query(`UPDATE designs SET design = jsonb_set(design, '{title}', '"Edited after the import"'),
                 content_revision = 2 WHERE design_uuid = $1`, [second]);
    const before = await snapshot([first, second]);
    const again = await runPipeline(runImport, { userId: teacherId, packagePath });

    assert.deepEqual(await snapshot([first, second]), before);
    assert.equal(before[1].design.title, "Edited after the import");
    assert.deepEqual(again.summary.designs.map(entry => [entry.sourceUuid, entry.uuid, entry.outcome, entry.reasons]), [
        [first, first, "already-present", []],
        [second, second, "already-present", []],
    ]);
    const [{ count }] = await query("SELECT count(*)::integer AS count FROM designs WHERE creator = $1", [teacherId]);
    assert.equal(count, 2);
    fs.rmSync(root, { recursive: true, force: true });
});

test("design import: another teacher's package gives copies under derived UUIDs, once", {
    skip: SKIP_REASON,
}, async () => {
    await ensureExampleTag();
    const owner = await createTeacher({ firstname: "Olga", lastname: "Owner" });
    const teacherId = await createTeacher();
    const [caseUuid, designUuid] = [randomUUID(), randomUUID()];
    const root = makeRoot();
    const packagePath = await writeTestPackage(root, {
        cases:   [{ caseUuid }],
        designs: [{ designUuid, document: completeDesignV2(), changes: { case: includedCase(caseUuid), tags: [] } }],
    });
    const runImport = makePipeline(path.join(root, "uploads"));

    await runPipeline(runImport, { userId: owner, packagePath });
    const ownersDesign = await snapshot([designUuid]);
    const first = await runPipeline(runImport, { userId: teacherId, packagePath, finish: false });
    const copyUuid = derivedItemUuid({ userId: teacherId, kind: "design", sourceUuid: designUuid });
    const copyCaseUuid = derivedItemUuid({ userId: teacherId, kind: "case", sourceUuid: caseUuid });
    const afterFirst = await snapshot([designUuid, copyUuid]);
    // The lease ended: the same import runs again from the start.
    const again = await runPipeline(runImport, { userId: teacherId, packagePath, importId: first.importId });
    // A later import of the same package by the same teacher.
    const later = await runPipeline(runImport, { userId: teacherId, packagePath });

    assert.deepEqual(first.summary.designs.map(entry => [entry.uuid, entry.outcome, entry.caseUuid]),
        [[copyUuid, "imported-as-copy", copyCaseUuid]]);
    assert.deepEqual(afterFirst[0], ownersDesign[0]);
    assert.equal(afterFirst[1].creator, teacherId);
    assert.equal(afterFirst[1].case_uuid, copyCaseUuid);
    assert.deepEqual(again.summary, first.summary);
    assert.deepEqual(later.summary.designs.map(entry => [entry.uuid, entry.outcome]),
        [[copyUuid, "already-present"]]);
    assert.deepEqual(await snapshot([designUuid, copyUuid]), afterFirst);
    const [{ count }] = await query("SELECT count(*)::integer AS count FROM designs WHERE creator = $1", [teacherId]);
    assert.equal(count, 1);
    fs.rmSync(root, { recursive: true, force: true });
});

test("design import: keeps unregistered AI service ids and lists them", {
    skip: SKIP_REASON,
}, async () => {
    const teacherId = await createTeacher();
    const designUuid = randomUUID();
    const document = completeDesignV2();
    document.phases[0].externalServices = {
        enabledServiceIds: ["it-registered-service", "it-unregistered-service"],
        configurations:    { "it-unregistered-service": { tone: "formal" } },
    };
    const root = makeRoot();
    const packagePath = await writeTestPackage(root, {
        designs: [{ designUuid, document, changes: { case: null, tags: [] } }],
    });

    const { summary } = await runPipeline(makePipeline(path.join(root, "uploads"),
        { registered: ["it-registered-service"] }), { userId: teacherId, packagePath });

    assert.deepEqual((await designRow(designUuid)).design, document);
    assert.deepEqual(summary.designs[0].reasons, ["services-unregistered"]);
    assert.deepEqual(summary.designs[0].unregisteredServiceIds, ["it-unregistered-service"]);
    assert.deepEqual(summary.unregisteredServiceIds, ["it-unregistered-service"]);
    fs.rmSync(root, { recursive: true, force: true });
});

test("design import: a failing design is rolled back alone and the import goes on", {
    skip: SKIP_REASON,
}, async () => {
    await ensureExampleTag();
    const tagId = await ensureExampleDesignTag();
    const teacherId = await createTeacher();
    const [first, failing, last, badLicense] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
    const root = makeRoot();
    const packagePath = await writeTestPackage(root, {
        designs: [first, failing, last, badLicense].map(designUuid => ({
            designUuid,
            document: completeDesignV2(),
            changes:  { case: null, licenseCode: designUuid === badLicense ? "IT-1464-LICENSE" : "CC-BY-SA-4.0" },
        })),
    });
    let failedDesignId = null;
    // The real statements, with the tags of the second design refused by the
    // database: after its row.
    const designStatements = (client) => {
        const real = designImportStatements(client);
        return {
            ...real,
            async insertTags(designId, tagIds, assignedBy) {
                const [row] = (await client.query("SELECT design_uuid FROM designs WHERE id = $1",
                    [designId])).rows;
                if (row.design_uuid === failing) {
                    failedDesignId = designId;
                    await client.query("SELECT 1 / 0");
                }
                return real.insertTags(designId, tagIds, assignedBy);
            },
        };
    };

    const { summary, importId } = await runPipeline(makePipeline(path.join(root, "uploads"), { designStatements }),
        { userId: teacherId, packagePath });

    assert.deepEqual(summary.designs.map(entry => [entry.sourceUuid, entry.outcome, entry.reasons]), [
        [first, "imported", []],
        [failing, "failed", ["write-failed"]],
        [last, "imported", []],
        [badLicense, "failed", ["license-unknown"]],
    ]);
    assert.ok(failedDesignId);
    assert.equal(await designRow(failing), undefined);
    assert.equal(await designRow(badLicense), undefined);
    const [{ count: orphanTags }] = await query(
        "SELECT count(*)::integer AS count FROM designs_tags WHERE design_id = $1", [failedDesignId]);
    assert.equal(orphanTags, 0);
    assert.deepEqual((await designRow(first)).tag_ids, [tagId]);
    assert.deepEqual((await designRow(last)).tag_ids, [tagId]);
    const stored = await storedOutcomes(importId);
    assert.deepEqual(stored[`design:${failing}`], { entry: summary.designs[1], local: null });
    assert.deepEqual(stored[`design:${badLicense}`], { entry: summary.designs[3], local: null });
    fs.rmSync(root, { recursive: true, force: true });
});

test("design import: a re-run after an interruption records the summary of an uninterrupted run", {
    skip: SKIP_REASON,
}, async () => {
    await ensureExampleTag();
    await ensureExampleDesignTag();
    const caseUuid = randomUUID();
    const [first, second, third] = [randomUUID(), randomUUID(), randomUUID()];
    const unknownTag = {
        taxonomyCode:    "ethicapp_default", taxonomyVersion: "1.0.0",
        categoryCode:    "interaction", tagCode:         "it_1464_rerun_missing",
    };
    const withService = completeDesignV2();
    withService.phases[0].externalServices = { enabledServiceIds: ["it-unregistered-service"] };
    const root = makeRoot();
    const packagePath = await writeTestPackage(root, {
        cases:   [{ caseUuid }],
        designs: [
            { designUuid: first, document:   completeDesignV2(), changes:    {
                case: includedCase(caseUuid),
                tags: [...example("takeout-design-envelope-v2/design-with-own-case.json").tags, unknownTag],
            } },
            { designUuid:      second, document:        incompleteDesignV2(), changes:         { case: null },
                storedFormat:    "ethicapp-v1",
                upgradeWarnings: [{ code: "field-defaulted", path: "/phases/0/instructions" }] },
            { designUuid: third, document:   withService,
                changes:    { case: referencedCase(randomUUID(), "Not here") } },
        ],
        leftOutDesigns: [{
            designUuid:   randomUUID(), title:        null, exported:     false, storedFormat: "ethicapp-v1",
            errors:       [{ code: "upgrade-failed", path: "" }],
        }],
    });
    const runImport = makePipeline(path.join(root, "uploads"));

    // An uninterrupted run, whose items are then deleted to free the UUIDs.
    const reference = await runPipeline(runImport, { userId: await createTeacher(), packagePath });
    await query("DELETE FROM designs WHERE design_uuid = ANY($1::uuid[])", [[first, second, third]]);
    await query("DELETE FROM ethical_cases WHERE case_uuid = $1", [caseUuid]);

    const teacherId = await createTeacher();
    // The process dies after the first design: its progress report fails.
    const interrupted = runPipeline(runImport, {
        userId:     teacherId, packagePath, finish:     false,
        stillThere: report => !(report.stage === "designs" && report.processedItems === 2),
    });
    await assert.rejects(interrupted, { code: CASE_IMPORT_ERROR_CODES.IMPORT_CANCELLED });
    const [{ id: importId }] = await query("SELECT id FROM takeout_imports WHERE user_id = $1", [teacherId]);
    assert.deepEqual(Object.keys(await storedOutcomes(importId)).sort(),
        [`case:${caseUuid}`, `design:${first}`].sort());
    const rerun = await runPipeline(runImport, { userId: teacherId, packagePath, importId, finish: false });

    assert.deepEqual(rerun.summary, reference.summary);
    assert.deepEqual(rerun.summary.designs.map(entry => [entry.outcome, entry.reasons]), [
        ["imported", ["tags-dropped"]],
        ["imported", ["upgrade-warnings", "incomplete"]],
        ["imported", ["case-missing", "services-unregistered"]],
        ["left-out", ["not-exported"]],
    ]);
    assert.deepEqual(rerun.progress.at(-1), { stage: "finishing", processedItems: 4, totalItems: 4 });
    assert.deepEqual(Object.keys(await storedOutcomes(importId)).sort(),
        [`case:${caseUuid}`, `design:${first}`, `design:${second}`, `design:${third}`].sort());
    const designs = await query("SELECT design_uuid FROM designs WHERE creator = $1", [teacherId]);
    assert.equal(designs.length, 3);
    fs.rmSync(root, { recursive: true, force: true });
});

test("design import: an anonymized teacher stops the import and nothing is written", {
    skip: SKIP_REASON,
}, async () => {
    const teacherId = await createTeacher();
    await query("UPDATE users SET anonymized_at = now() WHERE id = $1", [teacherId]);
    const designUuid = randomUUID();
    const root = makeRoot();
    const packagePath = await writeTestPackage(root, {
        designs: [{ designUuid, document: completeDesignV2(), changes: { case: null, tags: [] } }],
    });

    await assert.rejects(runPipeline(makePipeline(path.join(root, "uploads")), { userId: teacherId, packagePath }),
        { code: CASE_IMPORT_ERROR_CODES.TEACHER_ACCOUNT_UNAVAILABLE });

    assert.equal(await designRow(designUuid), undefined);
    const [{ count }] = await query("SELECT count(*)::integer AS count FROM designs WHERE creator = $1", [teacherId]);
    assert.equal(count, 0);
    fs.rmSync(root, { recursive: true, force: true });
});
