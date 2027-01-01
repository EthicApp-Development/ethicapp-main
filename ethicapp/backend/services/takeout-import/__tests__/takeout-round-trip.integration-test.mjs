// Round trips of a teacher's cases and designs through a takeout package
// (#1467, epic #1460), from one installation's export to another's import,
// against real PostgreSQL databases:
//
// - the source is the database of ETHICAPP_INTEGRATION_DATABASE_URL, where
//   a teacher's materials are written with the statements and helpers the
//   case and design routes use: own cases with PDFs, one rendered, authors
//   including a colleague who has no account, tags (one the target lacks),
//   videos and documents; an archived case and design; a copy of another
//   teacher's public case and of their public design (lineage); a design on
//   that teacher's public case, one without a case, one with AI services,
//   an incomplete one, one the cutover left as v1, and one the export leaves
//   out;
// - the package is built by the export's assembly, the builder POST /takeout
//   runs, with the Node process in a time zone other than the database's;
// - the target is a second database on the same server, created empty and
//   migrated by db/__tests__/migration-database.mjs, and dropped at the end;
// - the package is imported with the real pipeline (package reader, case and
//   design importers), and every column, related row and file is compared,
//   apart from the differences canonical-schemas/takeout/README.md ("Round
//   trips") documents, which the expected views below spell out.
//
// Also: the same package imported into the source by another teacher
// (copies under derived UUIDs), a second import of each package (everything
// already present, no row or file changed), referenced cases present and
// public, present and private, or absent on the target, and the committed
// ethicapp-takeout/v1 package (fixtures/takeout-v1-package.zip).
//
// Run with `npm run test:integration`, setting ETHICAPP_INTEGRATION_DATABASE_URL
// to a disposable database whose role may create databases (otherwise the
// suite is skipped with a message). The rows it inserts in that database
// are not removed.
/* global console */
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { after, before, describe, it } from "node:test";
import { URL, fileURLToPath } from "node:url";

import { migrationFiles, openMigrationDatabase } from "../../../db/__tests__/migration-database.mjs";
import { validateDesign } from "../../../helpers/design-validation.js";
import { upgradeDesignV1ToV2 } from "../../design-upgrade/upgrade-design-v1-to-v2.js";
import {
    completeDesignV2,
    incompleteDesignV2,
    leftoverDesignV1,
    malformedDesignV2,
} from "../../takeout/__tests__/takeout-design-fixtures.mjs";
import { derivedItemUuid } from "../case-import-plan.js";
import { readTakeoutPackage } from "../package-reader.js";
import {
    REGISTERED_SERVICE_ID,
    archiveCase,
    archiveDesign,
    caseView,
    completeRender,
    copyCase,
    copyDesign,
    createCase,
    createDesign,
    createTaxonomy,
    createTeacher,
    designView,
    exportPackage,
    fingerprint,
    importPackage,
    inProcessTimeZone,
    insertStoredDesign,
    openInstallation,
} from "./round-trip-installations.mjs";
import { CASE_UUID, DESIGN_UUID, REFERENCED_DESIGN_UUID } from "./takeout-import-fixtures.mjs";

const DATABASE_URL = process.env.ETHICAPP_INTEGRATION_DATABASE_URL;
const disposable = await openMigrationDatabase(DATABASE_URL, "it_takeout_round_trip");
const SKIP_REASON = disposable.skipReason;
if (SKIP_REASON) {
    console.warn(SKIP_REASON);
}

const V1_FIXTURE = fileURLToPath(new URL("./fixtures/takeout-v1-package.zip", import.meta.url));
const UNREGISTERED_SERVICE_ID = "it-unregistered-service";
const IMPORTED = "<imported.invalid>";

// The expected view of a case imported from `source` (caseView), by the
// differences of README "Round trips": the UUID, the owner, private, the
// PDF in the new case's directory (rendered again: the package's pages are
// not imported), no local lineage references, the authors linked to the
// source teacher's account as the importing teacher's own entry, the other
// authors with an .invalid address and no account, and the tags the target
// lacks dropped.
function expectedImportedCase(source, imported, { uuid, owner, targetTags }) {
    const authors = source.authors.map(author => (author.linked === "owner"
        ? { ...author, firstname: owner.firstname, lastname: owner.lastname, email: owner.mail }
        : { ...author, email: IMPORTED, linked: null }));
    const legacy = authors.find(author => author.primary) ?? authors[0];
    const pdfPath = `/uploads/cases/${imported.row.id}/case.pdf`;
    const pdfBytes = source.renderJobs.at(-1)?.sourceByteCount;
    return {
        ...source,
        row: {
            ...source.row,
            id:                    imported.row.id,
            case_uuid:             uuid,
            creator:               owner.id,
            visibility:            "private",
            pdf_path:              pdfPath,
            original_case_id:      null,
            imported_from_case_id: null,
            author_firstname:      legacy.firstname,
            author_lastname:       legacy.lastname,
            author_email:          legacy.email,
        },
        authors,
        tags:       source.tags.filter(code => targetTags.has(code)),
        files:      ["case.pdf"],
        renderJobs: [{
            status:          "pending",
            sourcePath:      pdfPath,
            sourceSha256:    source.pdfSha256,
            sourceByteCount: pdfBytes,
            reason:          "takeout_import",
        }],
    };
}

// The expected view of a design imported from `source` (designView): the
// UUID, the owner, private, linked to the case `caseUuid`, no local lineage
// references, content revision 1, and the tags the target lacks dropped.
function expectedImportedDesign(source, imported, { uuid, owner, caseUuid, targetTags }) {
    return {
        row: {
            ...source.row,
            id:                      imported.row.id,
            design_uuid:             uuid,
            creator:                 owner.id,
            case_id:                 imported.row.case_id,
            visibility:              "private",
            public:                  false,
            original_design_id:      null,
            imported_from_design_id: null,
            content_revision:        1,
        },
        caseUuid,
        tags: source.tags.filter(code => targetTags.has(code)),
    };
}

// The same document with each distinct UUID replaced, in order of first
// appearance, so that two conversions of one v1 document compare equal.
function withCanonicalKeys(document) {
    const names = new Map();
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
    return JSON.parse(JSON.stringify(document), (key, value) => {
        if (typeof value !== "string" || !uuid.test(value)) {
            return value;
        }
        if (!names.has(value)) {
            names.set(value, `key-${names.size + 1}`);
        }
        return names.get(value);
    });
}

// The md5 and number of rows of a teacher's materials in each table.
const teacherRows = ({ tables }) => Object.fromEntries(Object.entries(tables)
    .map(([table, { md5, rows }]) => [table, { md5, rows }]));

const outcomesOf = entries => entries.map(entry => [entry.sourceUuid, entry.uuid, entry.outcome]);

describe("takeout round trip from export to import (#1467)", { skip: SKIP_REASON }, () => {
    let root;
    let source;
    let target;
    let exportZone;
    let world;
    let packagePath;
    let pkg;
    let targetTags;
    let sourceTags;

    before(async () => {
        const files = await migrationFiles();
        await disposable.migrateTo(files.at(-1).version);
        root = fs.mkdtempSync(path.join(os.tmpdir(), "ethicapp-it-takeout-round-trip-"));
        source = openInstallation({
            name: "source", connectionString: DATABASE_URL, uploadsRoot: path.join(root, "source"),
        });
        target = openInstallation({
            name: "target", connectionString: disposable.url, uploadsRoot: path.join(root, "target"),
        });
        const [{ TimeZone: sourceZone }] = await source.query("SHOW TimeZone");
        exportZone = sourceZone === "Pacific/Kiritimati" ? "America/Santiago" : "Pacific/Kiritimati";

        // The same taxonomy on both installations, at other versions; the
        // target lacks one tag.
        // Tag codes are unique across taxonomies (tags_code_key), and the
        // source keeps the rows of earlier runs.
        const suffix = randomUUID().slice(0, 8);
        const taxonomy = `it-1467-${suffix}`;
        const tags = [
            { category: "theme", tag: `privacy-${suffix}`, cases: true, designs: true },
            { category: "theme", tag: `source-only-${suffix}`, cases: true, designs: true },
            { category: "format", tag: `small-groups-${suffix}`, cases: false, designs: true },
        ];
        const tagIds = await createTaxonomy(source, { code: taxonomy, version: "1.0.0", tags });
        const tagIdOf = (name) => {
            const tag = tags.find(candidate => candidate.tag === `${name}-${suffix}`);
            return tagIds.get(`${tag.category}/${tag.tag}`);
        };
        const sourceOnly = tags[1];
        await createTaxonomy(target, {
            code: taxonomy, version: "2.0.0", tags: tags.filter(tag => tag !== sourceOnly),
        });
        sourceTags = new Set(tags.map(tag => `${taxonomy}/${tag.category}/${tag.tag}`));
        targetTags = new Set(tags.filter(tag => tag !== sourceOnly)
            .map(tag => `${taxonomy}/${tag.category}/${tag.tag}`));
        world = { sourceOnly };

        const ana = await createTeacher(source, { firstname: "Ana", lastname: "Rojas" });
        const pedro = await createTeacher(source, { firstname: "Pedro", lastname: "Soto" });
        const author = (teacher, primary) => ({
            firstname: teacher.firstname, lastname: teacher.lastname, email: teacher.mail, primary,
        });
        const colleague = primary => ({
            firstname: "Carla",
            lastname:  "Muñoz",
            email:     `it-1467-carla-${randomUUID()}@integration.test`,
            primary,
        });

        const pedroCase = await createCase(source, pedro, {
            title:        "The pharmacy case",
            authors:      [author(pedro, true)],
            tagIds:       [tagIdOf("privacy")],
            visibility:   "public",
            rights:       { status: "own_work" },
            languageCode: "en_US",
        });
        const pedroDesign = await createDesign(source, pedro, {
            document:     completeDesignV2({ title: "Stakeholders in the pharmacy" }),
            visibility:   "public",
            tagIds:       [tagIdOf("small-groups")],
            languageCode: "en_US",
        });

        const ownCase = await createCase(source, ana, {
            title:     "El caso del puente",
            authors:   [author(ana, true), colleague(false)],
            tagIds:    [tagIdOf("privacy"), tagIdOf("source-only")],
            videoIds:  ["dQw4w9WgXcQ", "9bZkp7q19f0"],
            documents: [
                { kind: "drive_file", product: "document", id: "1AbCdEfGhIjKlMnOpQrStUvWxYz012345", resourceKey: "0-AbCdEfGh" },
                { kind: "published", product: "spreadsheets", id: "2PACX-1vAbCdEfGhIjKlMnOpQrStUvWxYz", resourceKey: null },
            ],
            licenseCode: "CC-BY-SA-4.0",
            attribution: "Adaptado de un caso de la Universidad de los Andes.",
            rights:      { status: "open_license", licenseNotes: "Figures redrawn." },
        });
        await completeRender(source, ownCase, 2);
        const archivedCase = await createCase(source, ana, {
            title:       "An archived case",
            authors:     [colleague(true), author(ana, false)],
            licenseCode: "USED_WITH_PERMISSION",
            rights:      {
                status:              "used_with_permission",
                permissionStatement: "Used with the publisher's permission.",
                commercialSource:    "Case Publishing Ltd.",
            },
            languageCode: "en_US",
        });
        await archiveCase(source, ana, archivedCase.id);
        const copiedCase = await copyCase(source, ana, pedroCase.id, { title: "The pharmacy case (copy)" });

        const withServices = completeDesignV2({ title: "With a tutor" });
        withServices.phases[0].externalServices = {
            enabledServiceIds: [REGISTERED_SERVICE_ID, UNREGISTERED_SERVICE_ID],
            configurations:    { [UNREGISTERED_SERVICE_ID]: { tone: "formal" } },
        };
        const designs = {
            own: await createDesign(source, ana, {
                document:    completeDesignV2({ title: "Reporting a colleague" }),
                caseId:      ownCase.id,
                tagIds:      [tagIdOf("small-groups"), tagIdOf("source-only")],
                licenseCode: "CC-BY-4.0",
                attribution: "Based on the bridge case.",
            }),
            archived: await createDesign(source, ana, {
                document: completeDesignV2({ title: "An archived design" }),
                caseId:   archivedCase.id,
            }),
            onPublicCase: await createDesign(source, ana, {
                document: completeDesignV2({ title: "On Pedro's case" }),
                caseId:   pedroCase.id,
            }),
            caseless: await createDesign(source, ana, {
                document:     completeDesignV2({ title: "Without a case" }),
                languageCode: "en_US",
            }),
            withServices: await createDesign(source, ana, { document: withServices }),
            incomplete:   await createDesign(source, ana, { document: incompleteDesignV2() }),
            copied:       await copyDesign(source, ana, pedroDesign.id, { title: "Stakeholders (copy)" }),
            storedV1:     await insertStoredDesign(source, ana, {
                document: leftoverDesignV1({ email: ana.mail }),
                caseId:   ownCase.id,
            }),
            leftOut: await insertStoredDesign(source, ana, { document: malformedDesignV2() }),
        };
        await archiveDesign(source, designs.archived.id);

        world = { ...world, ana, pedro, pedroCase, cases: { own: ownCase, archived: archivedCase, copied: copiedCase }, designs };
        packagePath = await inProcessTimeZone(exportZone,
            () => exportPackage(source, ana, path.join(root, "ana.zip")));
        pkg = await readTakeoutPackage(packagePath, { maxPackageBytes: 100 * 1024 * 1024 });
    });

    after(async () => {
        await source?.close();
        await target?.close();
        await disposable.close();
        if (root) {
            fs.rmSync(root, { recursive: true, force: true });
        }
    });

    const exportedDesigns = () => Object.entries(world.designs).filter(([name]) => name !== "leftOut");
    const caseList = () => Object.values(world.cases);

    // The views of every case and design of the source teacher, keyed by
    // their source UUID.
    async function sourceViews() {
        const cases = new Map();
        for (const { uuid } of caseList()) {
            cases.set(uuid, await caseView(source, uuid));
        }
        const designs = new Map();
        for (const [, { uuid }] of exportedDesigns()) {
            designs.set(uuid, await designView(source, uuid));
        }
        return { cases, designs };
    }

    // The source view of the design the cutover left as v1, as the target
    // stores it: the package's converted document and its completeness.
    function convertedV1(view) {
        const packaged = pkg.designs.find(design => design.designUuid === world.designs.storedV1.uuid);
        const { completenessErrors } = validateDesign(packaged.document);
        return {
            ...view,
            row: {
                ...view.row,
                design:              packaged.document,
                complete:            completenessErrors.length === 0,
                completeness_errors: completenessErrors,
            },
        };
    }

    // Compares every imported item with its source, through the expected
    // views. `uuidOf(kind, sourceUuid)` gives each item's local UUID and
    // `referencedCaseUuid` the case the design on Pedro's case links to.
    async function assertRoundTrip(installation, owner, views, { uuidOf, referencedCaseUuid, tagsThere }) {
        for (const [sourceUuid, view] of views.cases) {
            const uuid = uuidOf("case", sourceUuid);
            const imported = await caseView(installation, uuid);
            assert.ok(imported, `case ${sourceUuid} is on the ${installation.name}`);
            assert.deepEqual(imported,
                expectedImportedCase(view, imported, { uuid, owner, targetTags: tagsThere }),
                `case ${sourceUuid}`);
        }
        const caseUuidOf = (sourceCaseUuid) => {
            if (sourceCaseUuid === null) {
                return null;
            }
            return sourceCaseUuid === world.pedroCase.uuid
                ? referencedCaseUuid
                : uuidOf("case", sourceCaseUuid);
        };
        for (const [sourceUuid, view] of views.designs) {
            const uuid = uuidOf("design", sourceUuid);
            const imported = await designView(installation, uuid);
            assert.ok(imported, `design ${sourceUuid} is on the ${installation.name}`);
            const sourceView = sourceUuid === world.designs.storedV1.uuid ? convertedV1(view) : view;
            assert.deepEqual(imported, expectedImportedDesign(sourceView, imported, {
                uuid, owner, caseUuid: caseUuidOf(view.caseUuid), targetTags: tagsThere,
            }), `design ${sourceUuid}`);
        }
    }

    function expectedDesignReasons({ referencedReachable, tagsDropped }) {
        const storedV1 = pkg.designs.find(design => design.designUuid === world.designs.storedV1.uuid);
        return [
            ["own", tagsDropped ? ["tags-dropped"] : []],
            ["archived", []],
            ["onPublicCase", referencedReachable ? [] : ["case-missing"]],
            ["caseless", []],
            ["withServices", ["services-unregistered"]],
            ["incomplete", ["incomplete"]],
            ["copied", []],
            ["storedV1", [
                ...(storedV1.manifestResult.upgradeWarnings.length > 0 ? ["upgrade-warnings"] : []),
                ...(storedV1.manifestResult.complete ? [] : ["incomplete"]),
            ]],
        ];
    }

    let anaOnTarget;
    let firstSummary;

    it("a v2 package into a fresh installation keeps every UUID, field, related row and PDF", async () => {
        const views = await sourceViews();
        assert.equal(pkg.format, "ethicapp-takeout/v2");
        assert.deepEqual(pkg.counts, { cases: 3, designs: 8, leftOutDesigns: 1, activities: 0 });
        // The source's times were written by now(), and the package was
        // built with the Node process in another zone than the database's
        // (restored since): the views below compare them to the millisecond.
        assert.notEqual(process.env.TZ, exportZone);

        anaOnTarget = await createTeacher(target, { firstname: "Ana", lastname: "Rojas" });
        const { summary } = await importPackage(target, anaOnTarget, packagePath);
        firstSummary = summary;

        assert.deepEqual(outcomesOf(summary.cases),
            caseList().map(({ uuid }) => [uuid, uuid, "imported"]));
        assert.deepEqual(summary.cases.map(entry => entry.reasons), [["tags-dropped"], [], []]);
        assert.deepEqual(summary.cases[0].droppedTags.map(tag => `${tag.categoryCode}/${tag.tagCode}`),
            [`theme/${world.sourceOnly.tag}`]);
        assert.deepEqual(outcomesOf(summary.designs), [
            ...exportedDesigns().map(([, { uuid }]) => [uuid, uuid, "imported"]),
            [world.designs.leftOut.uuid, null, "left-out"],
        ]);
        assert.deepEqual(
            summary.designs.slice(0, -1).map(entry => entry.reasons),
            expectedDesignReasons({ referencedReachable: false, tagsDropped: true })
                .map(([, reasons]) => reasons));
        assert.deepEqual(summary.designs[2].missingCase,
            { caseUuid: world.pedroCase.uuid, title: "The pharmacy case", included: false });
        assert.deepEqual(summary.designs[4].unregisteredServiceIds, [UNREGISTERED_SERVICE_ID]);
        assert.equal(await designView(target, world.designs.leftOut.uuid), null);

        await assertRoundTrip(target, anaOnTarget, views, {
            uuidOf:             (kind, uuid) => uuid,
            referencedCaseUuid: null,
            tagsThere:          targetTags,
        });
    });

    it("the same package imported again changes nothing: everything is already present", async () => {
        const before = await fingerprint(target, anaOnTarget);
        assert.ok(before.tables.ethical_cases.rows === 3 && before.tables.designs.rows === 8);

        const { summary } = await importPackage(target, anaOnTarget, packagePath);

        assert.deepEqual(outcomesOf(summary.cases),
            caseList().map(({ uuid }) => [uuid, uuid, "already-present"]));
        assert.deepEqual(outcomesOf(summary.designs), [
            ...exportedDesigns().map(([, { uuid }]) => [uuid, uuid, "already-present"]),
            [world.designs.leftOut.uuid, null, "left-out"],
        ]);
        assert.deepEqual([...summary.cases, ...summary.designs.slice(0, -1)]
            .filter(entry => entry.reasons.length > 0), []);
        assert.deepEqual(summary.designs.at(-1), firstSummary.designs.at(-1));
        assert.deepEqual(await fingerprint(target, anaOnTarget), before);
    });

    it("the package imported into the source by another teacher makes copies under derived UUIDs", async () => {
        const views = await sourceViews();
        const originals = await fingerprint(source, world.ana);
        const beatriz = await createTeacher(source, { firstname: "Beatriz", lastname: "Bravo" });
        const uuidOf = (kind, sourceUuid) => derivedItemUuid({ userId: beatriz.id, kind, sourceUuid });

        const { summary } = await importPackage(source, beatriz, packagePath);

        assert.deepEqual(outcomesOf(summary.cases),
            caseList().map(({ uuid }) => [uuid, uuidOf("case", uuid), "imported-as-copy"]));
        assert.deepEqual(summary.cases.map(entry => entry.reasons), [[], [], []]);
        assert.deepEqual(outcomesOf(summary.designs), [
            ...exportedDesigns().map(([, { uuid }]) => [uuid, uuidOf("design", uuid), "imported-as-copy"]),
            [world.designs.leftOut.uuid, null, "left-out"],
        ]);
        assert.deepEqual(
            summary.designs.slice(0, -1).map(entry => entry.reasons),
            expectedDesignReasons({ referencedReachable: true, tagsDropped: false })
                .map(([, reasons]) => reasons));
        // Pedro's public case is on this installation: the design links to it.
        await assertRoundTrip(source, beatriz, views, {
            uuidOf,
            referencedCaseUuid: world.pedroCase.uuid,
            tagsThere:          sourceTags,
        });
        // Ana's materials are untouched; the copies add rows and files of
        // their own.
        const now = await fingerprint(source, world.ana);
        assert.deepEqual(teacherRows(now), teacherRows(originals));
        const originalFiles = new Set(originals.files.map(([file]) => file));
        assert.deepEqual(now.files.filter(([file]) => originalFiles.has(file)), originals.files);

        const copies = await fingerprint(source, beatriz);
        const again = await importPackage(source, beatriz, packagePath);
        assert.deepEqual(outcomesOf(again.summary.cases),
            caseList().map(({ uuid }) => [uuid, uuidOf("case", uuid), "already-present"]));
        assert.deepEqual(again.summary.designs.slice(0, -1).map(entry => entry.outcome),
            exportedDesigns().map(() => "already-present"));
        assert.deepEqual(await fingerprint(source, beatriz), copies);
    });

    it("a referenced case reconnects when the target has it public, and falls back to no case otherwise", async () => {
        const diego = await createTeacher(source, { firstname: "Diego", lastname: "Fuentes" });
        const publicCase = title => createCase(source, world.pedro, {
            title, authors:    [{ firstname: "Pedro", lastname: "Soto", email: world.pedro.mail, primary: true }],
            visibility: "public",
        });
        const [publicThere, privateThere, absent] = [
            await publicCase("Public on the target"),
            await publicCase("Private on the target"),
            await publicCase("Absent from the target"),
        ];
        const designs = [];
        for (const referenced of [publicThere, privateThere, absent]) {
            designs.push(await createDesign(source, diego, {
                document: completeDesignV2({ title: `On ${referenced.uuid}` }),
                caseId:   referenced.id,
            }));
        }
        const elena = await createTeacher(target, { firstname: "Elena", lastname: "Paz" });
        for (const [referenced, visibility] of [[publicThere, "public"], [privateThere, "private"]]) {
            await target.query(`
                INSERT INTO ethical_cases (case_uuid, title, pdf_path, creator, visibility)
                VALUES ($1, 'A case of the target', '', $2, $3)
            `, [referenced.uuid, elena.id, visibility]);
        }
        const views = [];
        for (const design of designs) {
            views.push(await designView(source, design.uuid));
        }
        const diegoPackage = await exportPackage(source, diego, path.join(root, "diego.zip"));
        const diegoOnTarget = await createTeacher(target, { firstname: "Diego", lastname: "Fuentes" });

        const { summary } = await importPackage(target, diegoOnTarget, diegoPackage);

        assert.deepEqual(summary.cases, []);
        assert.deepEqual(summary.designs.map(entry => [entry.outcome, entry.caseUuid, entry.reasons]), [
            ["imported", publicThere.uuid, []],
            ["imported", null, ["case-missing"]],
            ["imported", null, ["case-missing"]],
        ]);
        assert.deepEqual(summary.designs.map(entry => entry.missingCase?.title ?? null),
            [null, "Private on the target", "Absent from the target"]);
        const linked = [publicThere.uuid, null, null];
        for (const [index, design] of designs.entries()) {
            const imported = await designView(target, design.uuid);
            assert.deepEqual(imported, expectedImportedDesign(views[index], imported, {
                uuid: design.uuid, owner: diegoOnTarget, caseUuid: linked[index], targetTags,
            }));
        }
    });

    it("the committed v1 package imports with its envelopes' fields, and a second import changes nothing", async () => {
        const fixture = await readTakeoutPackage(V1_FIXTURE, { maxPackageBytes: 1024 * 1024 });
        await createTaxonomy(target, {
            code:    "ethicapp_default",
            version: "1.0.0",
            tags:    [
                { category: "professional_ethics", tag: "engineering_ethics", cases: true, designs: true },
                { category: "interaction", tag: "small_group_discussion", cases: false, designs: true },
            ],
        });
        const teacher = await createTeacher(target, { firstname: "Ana", lastname: "Rojas" });
        const startedAt = Date.now();

        const { summary } = await importPackage(target, teacher, V1_FIXTURE);

        assert.equal(summary.format, "ethicapp-takeout/v1");
        assert.deepEqual(outcomesOf(summary.cases), [[CASE_UUID, CASE_UUID, "imported"]]);
        assert.deepEqual(outcomesOf(summary.designs), [
            [DESIGN_UUID, DESIGN_UUID, "imported"],
            [REFERENCED_DESIGN_UUID, REFERENCED_DESIGN_UUID, "imported"],
        ]);
        assert.deepEqual(summary.designs[1].reasons.includes("case-missing"), true);

        const [packageCase] = fixture.cases;
        const pdfEntry = fixture.manifest.entries.find(entry => entry.path === packageCase.pdfPath);
        const imported = await caseView(target, CASE_UUID);
        const pdfPath = `/uploads/cases/${imported.row.id}/case.pdf`;
        assert.deepEqual(imported, {
            row: {
                id:                       imported.row.id,
                case_uuid:                CASE_UUID,
                title:                    "El caso del puente",
                author_firstname:         "Ana",
                author_lastname:          "Rojas",
                author_email:             teacher.mail,
                pdf_path:                 pdfPath,
                creator:                  teacher.id,
                created_at:               "2026-03-02T14:05:00.000Z",
                updated_at:               "2026-03-10T09:30:00.000Z",
                visibility:               "private",
                license_code:             "CC-BY-NC-SA-4.0",
                attribution_text:         "Adaptado de un caso de la Universidad de los Andes.",
                original_case_id:         null,
                imported_from_case_id:    null,
                source_case_title:        "The bridge case",
                source_case_author:       "Carla Méndez",
                source_case_license_code: "CC-BY-SA-4.0",
                is_editable_copy:         true,
                rights_status:            "open_license",
                license_notes:            null,
                permission_statement:     null,
                commercial_source:        null,
                language_code:            "es_CL",
                archived:                 false,
            },
            authors: [
                { firstname: "Ana", lastname: "Rojas", email: teacher.mail, linked: "owner", order: 1, primary: true },
                { firstname: "Pedro", lastname: "Soto", email: IMPORTED, linked: null, order: 2, primary: false },
            ],
            tags:      ["ethicapp_default/professional_ethics/engineering_ethics"],
            videos:    ["dQw4w9WgXcQ"],
            documents: [
                { kind: "drive_file", product: "document", externalId: "1AbCdEfGhIjKlMnOpQrStUvWxYz012345", resourceKey: null },
                { kind: "published", product: "spreadsheets", externalId: "2PACX-1vAbCdEfGhIjKlMnOpQrStUvWxYz", resourceKey: null },
            ],
            pdfSha256:  pdfEntry.sha256,
            files:      ["case.pdf"],
            renderJobs: [{
                status:          "pending",
                sourcePath:      pdfPath,
                sourceSha256:    pdfEntry.sha256,
                sourceByteCount: pdfEntry.byteCount,
                reason:          "takeout_import",
            }],
        });

        const expectedDesign = (uuid, fields) => {
            const packaged = fixture.designs.find(design => design.designUuid === uuid);
            const converted = upgradeDesignV1ToV2(packaged.document).document;
            const { completenessErrors } = validateDesign(converted);
            return withCanonicalKeys({
                design:                  converted,
                creator:                 teacher.id,
                visibility:              "private",
                public:                  false,
                original_design_id:      null,
                imported_from_design_id: null,
                is_editable_copy:        true,
                author_name:             null,
                content_revision:        1,
                complete:                completenessErrors.length === 0,
                completeness_errors:     completenessErrors,
                ...fields,
            });
        };
        // Without the columns compared on their own, the keys canonical.
        const comparable = (view) => {
            const { id, case_id: caseId, design_uuid: uuid, created_at: createdAt, ...row } = view.row;
            assert.ok(id && uuid && createdAt !== undefined && caseId !== undefined);
            return withCanonicalKeys(row);
        };
        const own = await designView(target, DESIGN_UUID);
        assert.deepEqual(comparable(own), expectedDesign(DESIGN_UUID, {
            license_code:               "CC-BY-SA-4.0",
            attribution_text:           null,
            source_design_title:        null,
            source_design_author:       null,
            source_design_license_code: null,
            language_code:              "es_CL",
            archived:                   false,
        }));
        assert.equal(own.row.created_at, "2026-03-11T16:20:00.000Z");
        assert.equal(own.caseUuid, CASE_UUID);
        assert.deepEqual(own.tags, ["ethicapp_default/interaction/small_group_discussion"]);

        const referenced = await designView(target, REFERENCED_DESIGN_UUID);
        assert.deepEqual(comparable(referenced), expectedDesign(REFERENCED_DESIGN_UUID, {
            license_code:               "CC-BY-SA-4.0",
            attribution_text:           null,
            source_design_title:        "Stakeholder ranking",
            source_design_author:       "Carla Méndez",
            source_design_license_code: "CC-BY-SA-4.0",
            language_code:              "en_US",
            archived:                   true,
        }));
        // The envelope has no creation time: the design is dated by its import.
        assert.ok(Math.abs(Date.parse(referenced.row.created_at) - startedAt) < 60_000);
        assert.equal(referenced.caseUuid, null);
        assert.deepEqual(referenced.tags, []);

        const before = await fingerprint(target, teacher);
        const again = await importPackage(target, teacher, V1_FIXTURE);
        assert.deepEqual(outcomesOf(again.summary.cases), [[CASE_UUID, CASE_UUID, "already-present"]]);
        assert.deepEqual(again.summary.designs.map(entry => entry.outcome),
            ["already-present", "already-present"]);
        assert.deepEqual(await fingerprint(target, teacher), before);
        assert.equal(createHash("sha256").update(fs.readFileSync(V1_FIXTURE)).digest("hex"),
            "427ccaa2dd193a55d8ca948bbadcf7da5753dd057a564d2ea59c9ce8d376b680");
    });
});
