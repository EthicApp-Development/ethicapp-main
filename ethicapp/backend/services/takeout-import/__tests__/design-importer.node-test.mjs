// The design import (#1464) with a fake transactional store: v1 and v2
// documents, the case links (included, referenced, missing), the UUID rules
// of epic decision 4, envelope fields and tags, unregistered AI services,
// re-runs that reuse stored outcomes, one failing design rolled back alone,
// designs the export left out, and the failures that stop the import.
/* global AbortController, structuredClone */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
    completeDesignV2,
    incompleteDesignV2,
    leftoverDesignV1,
} from "../../takeout/__tests__/takeout-design-fixtures.mjs";
import { derivedItemUuid } from "../case-import-plan.js";
import { CASE_IMPORT_ERROR_CODES } from "../case-importer.js";
import { createDesignImporter } from "../design-importer.js";

const TEACHER = 7;
const OTHER_TEACHER = 8;
const IMPORT = { id: "5d1c3f9e-2a4b-4c6d-8e0f-1a2b3c4d5e6f", userId: TEACHER };
const DESIGN_A = "8d0f6a2c-1b3e-4f5a-8c7d-9e0f1a2b3c4d";
const DESIGN_B = "c4a1e7b2-6f3d-4a8e-9b0c-2d1e3f4a5b6c";
const DESIGN_C = "e6c3a9d4-8b5f-4c0a-9d2e-4f3a5b6c7d8e";
const OWN_CASE = "3f2b8c1e-5a4d-4c6b-9e7f-1a2b3c4d5e6f";
const PUBLIC_CASE = "5e6f7a8b-9c0d-4e1f-a2b3-c4d5e6f7a8b9";
const PRIVATE_CASE = "0b7e3c9a-2d4f-4e1a-b5c6-7d8e9f0a1b2c";
const FAILED_CASE = "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d";

function counterKeys() {
    let next = 0;
    return () => {
        next += 1;
        return `00000000-0000-4000-8000-${String(next).padStart(12, "0")}`;
    };
}

function envelope(designUuid, fields = {}) {
    return {
        schemaVersion: "takeout-design-envelope/v2",
        kind:          "ethicapp_takeout_design_envelope",
        designUuid,
        title:         `Design ${designUuid.slice(0, 4)}`,
        author:        "Ana Rojas",
        case:          null,
        languageCode:  "es_CL",
        licenseCode:   "CC-BY-SA-4.0",
        attribution:   "Attribution text",
        tags:          [
            { taxonomyCode: "tx", taxonomyVersion: "1", categoryCode: "cat", tagCode: "known" },
            { taxonomyCode: "tx", taxonomyVersion: "1", categoryCode: "cat", tagCode: "case_only" },
        ],
        archived:  true,
        createdAt: "2026-03-11T16:20:00.000Z",
        lineage:   {
            originalDesignUuid:     DESIGN_C,
            importedFromDesignUuid: DESIGN_C,
            sourceTitle:            "Stakeholder ranking",
            sourceAuthor:           "Carla Méndez",
            sourceLicenseCode:      "CC-BY-SA-4.0",
        },
        document: `designs/${designUuid}/design.json`,
        ...fields,
    };
}

function packageDesign(designUuid, { fields = {}, document = completeDesignV2(), documentFormat } = {}) {
    return {
        designUuid,
        envelopePath:   `designs/${designUuid}/envelope.json`,
        envelope:       envelope(designUuid, fields),
        documentPath:   `designs/${designUuid}/design.json`,
        document,
        documentFormat: documentFormat ?? "ethicapp-design/v2",
        manifestResult: { designUuid, storedFormat: "ethicapp-design/v2", upgradeWarnings: [] },
        validation:     null,
    };
}

const included = caseUuid => ({ caseUuid, included: true, envelope: `cases/${caseUuid}/envelope.json` });
const referenced = (caseUuid, title) => ({
    caseUuid, included: false, title, attribution: null, licenseCode: null,
});

function fakePackage(designs, { leftOutDesigns = [] } = {}) {
    return {
        format: "ethicapp-takeout/v2",
        cases:  [
            { caseUuid: OWN_CASE, envelope: { title: "El caso del puente" } },
            { caseUuid: FAILED_CASE, envelope: { title: "The failed case" } },
        ],
        designs,
        leftOutDesigns,
    };
}

// An in-memory database with snapshot transactions: BEGIN copies the
// committed state, COMMIT replaces it, ROLLBACK drops the copy. Sequences do
// not roll back, as in PostgreSQL.
function createFakeDatabase({ failures = {} } = {}) {
    let committed = {
        users: [
            { id: TEACHER, anonymized: false },
            { id: OTHER_TEACHER, anonymized: false },
        ],
        imports: { [IMPORT.id]: {} },
        cases:   [
            { id: 31, uuid: OWN_CASE, creator: TEACHER, visibility: "private", archived: false },
            { id: 32, uuid: PUBLIC_CASE, creator: OTHER_TEACHER, visibility: "public", archived: false },
            { id: 33, uuid: PRIVATE_CASE, creator: OTHER_TEACHER, visibility: "private", archived: false },
        ],
        designs:    [],
        designTags: [],
    };
    let nextDesignId = 200;

    const pool = {
        async connect() {
            let tx = null;
            return {
                async query(sql) {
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
            return user ? { id: user.id } : null;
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
        async findDesignByUuid(uuid) {
            const row = client.state().designs.find(design => design.uuid === uuid);
            return row ? { id: row.id, uuid: row.uuid, creator: row.creator } : null;
        },
        async ownCase(caseId, teacherId) {
            const row = client.state().cases.find(item => item.id === caseId && item.creator === teacherId);
            return row ? { id: row.id, uuid: row.uuid } : null;
        },
        async readableCaseByUuid(caseUuid, teacherId) {
            const row = client.state().cases.find(item => item.uuid === caseUuid
                && (item.creator === teacherId || item.visibility === "public") && !item.archived);
            return row ? { id: row.id, uuid: row.uuid } : null;
        },
        async knownLicenses(codes) {
            return new Set(codes.filter(code => ["CC-BY-4.0", "CC-BY-SA-4.0"].includes(code)));
        },
        async knownLanguages(codes) {
            return new Set(codes.filter(code => ["es_CL", "en_US"].includes(code)));
        },
        async matchingTags(tags) {
            return tags.filter(tag => ["known", "case_only"].includes(tag.tagCode)).map(tag => ({
                id:                 tag.tagCode === "known" ? 3 : 4, taxonomy_code:      tag.taxonomyCode,
                category_code:      tag.categoryCode, tag_code:           tag.tagCode, usable_for_cases:   true,
                usable_for_designs: tag.tagCode === "known", is_active:          true,
            }));
        },
        async insertDesign(row) {
            nextDesignId += 1;
            fail("insertDesign", row);
            if (client.state().designs.some(design => design.uuid === row.uuid)) {
                return null;
            }
            client.state().designs.push({ id: nextDesignId, ...structuredClone(row) });
            return nextDesignId;
        },
        async insertTags(designId, tagIds, assignedBy) {
            for (const tagId of tagIds) {
                client.state().designTags.push({ designId, tagId, assignedBy });
            }
        },
    });

    return {
        pool,
        statements,
        state:  () => committed,
        update: (change) => {
            change(committed);
        },
    };
}

function makeImporter(database, { registered = ["tutor"], registryCalls = [], ...options } = {}) {
    return createDesignImporter({
        getPool:              async () => database.pool,
        registeredServiceIds: async () => {
            registryCalls.push(true);
            if (registered instanceof Error) {
                throw registered;
            }
            return registered;
        },
        statements:      database.statements,
        documentOptions: { newKey: counterKeys() },
        logger:          { warn() {} },
        ...options,
    });
}

const LOCAL_CASES = new Map([[OWN_CASE, { id: 31, uuid: OWN_CASE, outcome: "imported" }]]);

async function run(importer, pkg, { localCases = LOCAL_CASES, signal, done = [] } = {}) {
    return importer.importDesigns({
        importRequest: IMPORT,
        pkg,
        localCases,
        signal,
        onDesignDone:  async (entry) => {
            done.push(entry.sourceUuid);
        },
    });
}

const EMPTY_DETAILS = {
    droppedTags:            [], caseUuid:               null, missingCase:            null, upgradeWarnings:        [],
    completenessErrors:     [], unregisteredServiceIds: [], documentErrors:         [],
};

describe("design import (#1464)", () => {
    it("imports a v2 design with its envelope's fields, its tags and its included case", async () => {
        const database = createFakeDatabase();
        const done = [];
        const design = packageDesign(DESIGN_A, { fields: { case: included(OWN_CASE) } });

        const { entries } = await run(makeImporter(database), fakePackage([design]), { done });

        const dropped = { taxonomyCode: "tx", categoryCode: "cat", tagCode: "case_only", reason: "tag-not-usable" };
        assert.deepEqual(entries, [{
            ...EMPTY_DETAILS,
            sourceUuid:  DESIGN_A,
            uuid:        DESIGN_A,
            title:       design.envelope.title,
            outcome:     "imported",
            reasons:     ["tags-dropped"],
            droppedTags: [dropped],
            caseUuid:    OWN_CASE,
        }]);
        assert.deepEqual(done, [DESIGN_A]);
        const [row] = database.state().designs;
        assert.deepEqual(row, {
            id:                 201,
            uuid:               DESIGN_A,
            creator:            TEACHER,
            document:           completeDesignV2(),
            caseId:             31,
            licenseCode:        "CC-BY-SA-4.0",
            attribution:        "Attribution text",
            sourceTitle:        "Stakeholder ranking",
            sourceAuthor:       "Carla Méndez",
            sourceLicenseCode:  "CC-BY-SA-4.0",
            languageCode:       "es_CL",
            archived:           true,
            complete:           true,
            completenessErrors: [],
            createdAt:          "2026-03-11T16:20:00.000Z",
        });
        assert.deepEqual(database.state().designTags, [{ designId: 201, tagId: 3, assignedBy: TEACHER }]);
        assert.deepEqual(database.state().imports[IMPORT.id][`design:${DESIGN_A}`],
            { entry: entries[0], local: { id: 201, uuid: DESIGN_A } });
    });

    it("converts a v1 design, reports its warnings, and stores an incomplete design with its completeness", async () => {
        const database = createFakeDatabase();
        const v1 = packageDesign(DESIGN_A, {
            fields:         { title: null },
            document:       leftoverDesignV1(),
            documentFormat: "ethicapp-v1",
        });
        const incomplete = packageDesign(DESIGN_B, { document: incompleteDesignV2() });

        const { entries } = await run(makeImporter(database), fakePackage([v1, incomplete]));

        assert.deepEqual(entries.map(entry => [entry.title, entry.outcome, entry.reasons]), [
            ["Bridge dilemma", "imported", ["upgrade-warnings", "incomplete", "tags-dropped"]],
            ["Design c4a1", "imported", ["incomplete", "tags-dropped"]],
        ]);
        assert.deepEqual(entries[0].upgradeWarnings,
            [{ code: "field-defaulted", path: "/phases/0/instructions" }]);
        assert.deepEqual(entries[1].completenessErrors, [
            { code: "empty-text", path: "/title" },
            { code: "empty-text", path: "/phases/0/instructions" },
        ]);
        const [v1Row, incompleteRow] = database.state().designs;
        assert.equal(v1Row.document.schemaVersion, "ethicapp-design/v2");
        assert.equal(v1Row.document.metainfo, undefined);
        assert.equal(incompleteRow.complete, false);
        // Stored as the save routes store them, with the phase key.
        assert.equal(incompleteRow.completenessErrors[1].phaseKey, "6f1c2a4e-8b3d-4c5e-9f70-1a2b3c4d5e01");
    });

    it("leaves out a design whose document cannot be upgraded or validated, writing nothing", async () => {
        const database = createFakeDatabase();
        const invalid = completeDesignV2();
        invalid.phases[0].items[0].type = "unknown-item";

        const { entries } = await run(makeImporter(database), fakePackage([
            packageDesign(DESIGN_A, { document: { schemaVersion: "x" }, documentFormat: "ethicapp-v1" }),
            packageDesign(DESIGN_B, { document: invalid }),
        ]));

        assert.deepEqual(entries.map(entry => [entry.uuid, entry.outcome, entry.reasons, entry.documentErrors]), [
            [null, "failed", ["upgrade-failed"], [{ code: "unsupported-schema-version", path: "/schemaVersion" }]],
            [null, "failed", ["document-invalid"], [{ code: "unknown-type", path: "/phases/0/items/0/type" }]],
        ]);
        assert.deepEqual(database.state().designs, []);
        assert.deepEqual(database.state().imports[IMPORT.id][`design:${DESIGN_B}`],
            { entry: entries[1], local: null });
    });

    it("links included and referenced cases, and imports without a case when it cannot", async () => {
        const database = createFakeDatabase();
        database.update((state) => {
            state.cases.push({ id:         34, uuid:       "9c0d4e1f-a2b3-4c4d-8e6f-7a8b9c0d1e2f", creator:    TEACHER,
                visibility: "private", archived:   true });
        });
        const designUuids = [
            DESIGN_A, DESIGN_B, DESIGN_C,
            "a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d",
            "b2c3d4e5-f6a7-4b8c-9d0e-1f2a3b4c5d6e",
            "c3d4e5f6-a7b8-4c9d-8e1f-2a3b4c5d6e7f",
        ];
        const cases = [
            included(OWN_CASE),
            included(FAILED_CASE),
            referenced(PUBLIC_CASE, "A public case"),
            referenced(PRIVATE_CASE, "Someone's private case"),
            referenced("9c0d4e1f-a2b3-4c4d-8e6f-7a8b9c0d1e2f", "My archived case"),
            null,
        ];

        const { entries } = await run(makeImporter(database), fakePackage(
            designUuids.map((uuid, index) => packageDesign(uuid, { fields: { case: cases[index], tags: [] } }))
        ));

        assert.deepEqual(entries.map(entry => [entry.caseUuid, entry.missingCase, entry.reasons]), [
            [OWN_CASE, null, []],
            [null, { caseUuid: FAILED_CASE, title: "The failed case", included: true }, ["case-missing"]],
            [PUBLIC_CASE, null, []],
            [null, { caseUuid: PRIVATE_CASE, title: "Someone's private case", included: false }, ["case-missing"]],
            [null, { caseUuid: "9c0d4e1f-a2b3-4c4d-8e6f-7a8b9c0d1e2f", title: "My archived case", included: false },
                ["case-missing"]],
            [null, null, []],
        ]);
        assert.deepEqual(database.state().designs.map(row => row.caseId), [31, null, 32, null, null, null]);
    });

    it("imports without a case when the stored local case was deleted", async () => {
        const database = createFakeDatabase();
        database.update((state) => {
            state.cases = state.cases.filter(item => item.id !== 31);
        });

        const { entries } = await run(makeImporter(database), fakePackage([
            packageDesign(DESIGN_A, { fields: { case: included(OWN_CASE), tags: [] } }),
        ]));

        assert.deepEqual(entries[0].missingCase,
            { caseUuid: OWN_CASE, title: "El caso del puente", included: true });
        assert.equal(database.state().designs[0].caseId, null);
    });

    it("applies the UUID rules: already present, a copy under the derived UUID, and a conflict", async () => {
        const database = createFakeDatabase();
        const copyUuid = derivedItemUuid({ userId: TEACHER, kind: "design", sourceUuid: DESIGN_B });
        const conflictUuid = derivedItemUuid({ userId: TEACHER, kind: "design", sourceUuid: DESIGN_C });
        database.update((state) => {
            state.designs.push(
                { id: 11, uuid: DESIGN_A, creator: TEACHER, document: { title: "Edited" } },
                { id: 12, uuid: DESIGN_B, creator: OTHER_TEACHER },
                { id: 13, uuid: DESIGN_C, creator: OTHER_TEACHER },
                { id: 14, uuid: conflictUuid, creator: OTHER_TEACHER },
            );
        });
        const pkg = fakePackage([DESIGN_A, DESIGN_B, DESIGN_C].map(uuid => packageDesign(uuid)));

        const first = await run(makeImporter(database), pkg);

        assert.deepEqual(first.entries.map(entry => [entry.uuid, entry.outcome, entry.reasons]), [
            [DESIGN_A, "already-present", []],
            [copyUuid, "imported-as-copy", ["tags-dropped"]],
            [null, "failed", ["uuid-conflict"]],
        ]);
        assert.deepEqual(database.state().designs[0].document, { title: "Edited" });
        assert.equal(database.state().designs.length, 5);

        // A later import of the same package finds the copy.
        database.update((state) => {
            state.imports[IMPORT.id] = {};
        });
        const later = await run(makeImporter(database), pkg);
        assert.deepEqual(later.entries.slice(0, 2).map(entry => [entry.uuid, entry.outcome]),
            [[DESIGN_A, "already-present"], [copyUuid, "already-present"]]);
        assert.equal(database.state().designs.length, 5);
    });

    it("keeps unregistered AI service ids and lists them, reading the registry once", async () => {
        const database = createFakeDatabase();
        const registryCalls = [];
        const withServices = completeDesignV2();
        withServices.phases[0].externalServices = {
            enabledServiceIds: ["tutor", "ghost"],
            configurations:    { ghost: { level: "high" } },
        };

        const { entries } = await run(makeImporter(database, { registryCalls }), fakePackage([
            packageDesign(DESIGN_A, { document: withServices, fields: { tags: [] } }),
            packageDesign(DESIGN_B, { fields: { tags: [] } }),
        ]));

        assert.deepEqual(entries[0].reasons, ["services-unregistered"]);
        assert.deepEqual(entries[0].unregisteredServiceIds, ["ghost"]);
        assert.deepEqual(database.state().designs[0].document, withServices);
        assert.equal(registryCalls.length, 1);
    });

    it("fails the import, not each design, when the registry cannot be read", async () => {
        const database = createFakeDatabase();

        await assert.rejects(run(makeImporter(database, { registered: new Error("no catalog") }),
            fakePackage([packageDesign(DESIGN_A)])), /no catalog/u);
        assert.deepEqual(database.state().designs, []);
    });

    it("reports unknown languages and lineage licenses, and fails an unknown license", async () => {
        const database = createFakeDatabase();

        const { entries } = await run(makeImporter(database), fakePackage([
            packageDesign(DESIGN_A, { fields: {
                languageCode: "xx_XX", tags:         [],
                lineage:      { ...envelope(DESIGN_A).lineage, sourceLicenseCode: "OLD-LICENSE" },
            } }),
            packageDesign(DESIGN_B, { fields: { licenseCode: "NOT-HERE" } }),
            packageDesign(DESIGN_C, { fields: { licenseCode: null, tags: [] } }),
        ]));

        assert.deepEqual(entries.map(entry => [entry.outcome, entry.reasons]), [
            ["imported", ["language-unknown", "source-license-unknown"]],
            ["failed", ["license-unknown"]],
            ["imported", []],
        ]);
        const [first, last] = database.state().designs;
        assert.deepEqual([first.languageCode, first.sourceLicenseCode], [null, null]);
        assert.equal(last.licenseCode, null);
    });

    it("drops a lineage author that holds an email address, silently (no author emails)", async () => {
        const database = createFakeDatabase();

        const { entries } = await run(makeImporter(database), fakePackage([
            packageDesign(DESIGN_A, { fields: {
                tags:    [],
                lineage: { ...envelope(DESIGN_A).lineage, sourceAuthor: "carla@example.org" },
            } }),
        ]));

        const [row] = database.state().designs;
        assert.equal(row.sourceAuthor, null);
        assert.equal(row.sourceTitle, "Stakeholder ranking");
        assert.deepEqual(entries[0].reasons, []);
    });

    it("rolls back one failing design alone and goes on", async () => {
        const database = createFakeDatabase({
            failures: { insertDesign: row => row.uuid === DESIGN_B },
        });

        const { entries } = await run(makeImporter(database), fakePackage(
            [DESIGN_A, DESIGN_B, DESIGN_C].map(uuid => packageDesign(uuid))
        ));

        assert.deepEqual(entries.map(entry => [entry.sourceUuid, entry.outcome, entry.reasons]), [
            [DESIGN_A, "imported", ["tags-dropped"]],
            [DESIGN_B, "failed", ["write-failed"]],
            [DESIGN_C, "imported", ["tags-dropped"]],
        ]);
        assert.deepEqual(database.state().designs.map(row => row.uuid), [DESIGN_A, DESIGN_C]);
        assert.deepEqual(database.state().designTags.map(tag => tag.designId), [201, 203]);
        assert.deepEqual(database.state().imports[IMPORT.id][`design:${DESIGN_B}`],
            { entry: entries[1], local: null });
    });

    it("reuses stored outcomes on a re-run and writes nothing for them", async () => {
        const database = createFakeDatabase();
        const pkg = fakePackage([DESIGN_A, DESIGN_B].map(uuid => packageDesign(uuid)));
        const first = await run(makeImporter(database), pkg);
        const before = structuredClone(database.state());
        const registryCalls = [];
        const done = [];

        const again = await run(makeImporter(database, { registryCalls }), pkg, { done });

        assert.deepEqual(again, first);
        assert.deepEqual(database.state(), before);
        assert.deepEqual(done, [DESIGN_A, DESIGN_B]);
        assert.equal(registryCalls.length, 0);
    });

    it("lists the designs the export left out after the package's designs", async () => {
        const database = createFakeDatabase();
        const done = [];

        const { entries } = await run(makeImporter(database), fakePackage([packageDesign(DESIGN_A)], {
            leftOutDesigns: [{
                designUuid:   DESIGN_C, title:        "Old design", exported:     false, storedFormat: "unknown",
                errors:       [{ code: "invalid-document", path: "" }],
            }],
        }), { done });

        assert.deepEqual(entries[1], {
            ...EMPTY_DETAILS,
            sourceUuid:     DESIGN_C,
            uuid:           null,
            title:          "Old design",
            outcome:        "left-out",
            reasons:        ["not-exported"],
            documentErrors: [{ code: "invalid-document", path: "" }],
        });
        assert.deepEqual(done, [DESIGN_A]);
        assert.equal(database.state().imports[IMPORT.id][`design:${DESIGN_C}`], undefined);
    });

    it("stops the import, writing nothing, when the teacher is anonymized or the import is cancelled or gone", async () => {
        const anonymized = createFakeDatabase();
        anonymized.update((state) => {
            state.users[0].anonymized = true;
        });
        await assert.rejects(run(makeImporter(anonymized), fakePackage([packageDesign(DESIGN_A)])),
            { code: CASE_IMPORT_ERROR_CODES.TEACHER_ACCOUNT_UNAVAILABLE });
        assert.deepEqual(anonymized.state().designs, []);
        assert.deepEqual(anonymized.state().imports[IMPORT.id], {});

        const cancelled = createFakeDatabase();
        const controller = new AbortController();
        controller.abort();
        await assert.rejects(run(makeImporter(cancelled), fakePackage([packageDesign(DESIGN_A)]),
            { signal: controller.signal }), { code: CASE_IMPORT_ERROR_CODES.IMPORT_CANCELLED });
        assert.deepEqual(cancelled.state().designs, []);

        const gone = createFakeDatabase();
        gone.update((state) => {
            delete state.imports[IMPORT.id];
        });
        await assert.rejects(run(makeImporter(gone), fakePackage([packageDesign(DESIGN_A)])),
            { code: CASE_IMPORT_ERROR_CODES.IMPORT_CANCELLED });
        assert.deepEqual(gone.state().designs, []);
    });

    it("needs a pool and the registered service ids", () => {
        assert.throws(() => createDesignImporter({}), TypeError);
        assert.throws(() => createDesignImporter({ getPool: async () => null }), TypeError);
    });
});
