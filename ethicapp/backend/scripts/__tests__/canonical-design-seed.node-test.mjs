// The designs of the canonical activity seed (#1328, epic #1321), with a fake
// client that keeps a designs table in memory and runs the module's four
// statements: a fresh insert with its completeness, a reseed that writes
// nothing, no `locked` column written (V57), the match by design UUID and by owner and title
// (a v1 row's by the title its conversion gives it),
// and the refusal of a manifest the seed cannot store. The manifest itself
// is checked against design validation (the v2 schema, the key rules and the
// item type registry) and must be complete.
/* global URL, structuredClone */
import assert from "node:assert/strict";
import fs from "node:fs";
import { describe, it } from "node:test";

import { validateDesign } from "../../helpers/design-validation.js";
import {
    FIND_DESIGN_BY_TITLE_SQL,
    FIND_DESIGN_BY_UUID_SQL,
    INSERT_DESIGN_SQL,
    SEED_MANIFEST_VERSION,
    SeedManifestError,
    UPDATE_DESIGN_SQL,
    checkSeedManifest,
    upsertSeedDesign,
} from "../canonical-design-seed.js";

const OWNER_ID = 7;
const CASE_ID = 3;
const SEED_UUID = "8f4ccfbc-f344-4570-9447-09949735b662";
const OTHER_UUID = "0b0e2f53-8a0e-4d39-9d65-0d4a8c6f1e21";

function key(count) {
    return `00000000-0000-4000-8000-${String(count).padStart(12, "0")}`;
}

function v2Design({ title = "Seed design", qText = "Do you agree?" } = {}) {
    return {
        schemaVersion: "ethicapp-design/v2",
        title,
        phases:        [{
            key:                key(1),
            mode:               "individual",
            chat:               false,
            anonymous:          true,
            stdntAmount:        3,
            grouping_algorithm: null,
            instructions:       "Answer the question.",
            prevPhasesResponse: [],
            externalServices:   {
                enabledServiceIds: ["mock-ai-response-review"],
                configurations:    {},
                contextItemKeys:   [key(2)],
            },
            items: [{
                key:              key(2),
                type:             "semantic-differential",
                definitionSchema: "semantic-differential/v1",
                definition:       {
                    q_text:                                qText,
                    l_pole:                                "No",
                    r_pole:                                "Yes",
                    points:                                4,
                    just_required:                         true,
                    justification_minimum_length_required: true,
                    min_just_length:                       10,
                },
            }],
        }],
    };
}

function activity(overrides = {}) {
    return {
        key:          "seed-design",
        designUuid:   SEED_UUID,
        ownerEmail:   "owner@example.test",
        title:        "Seed design",
        public:       false,
        visibility:   "private",
        licenseCode:  "CC-BY-SA-4.0",
        languageCode: "es_CL",
        archived:     false,
        design:       v2Design(),
        ...overrides,
    };
}

function same(left, right) {
    return JSON.stringify(left) === JSON.stringify(right);
}

const UPDATED_COLUMNS = [
    "design", "design_uuid", "public", "visibility", "case_id", "license_code",
    "attribution_text", "language_code", "archived", "complete", "completeness_errors",
];

/**
 * A designs table in memory. Documents and completeness errors are kept
 * parsed, as jsonb compares them by value. `writes` counts the rows each
 * insert or update wrote.
 */
function fakeClient(rows = []) {
    const table = rows.map(row => structuredClone(row));
    const statements = [];
    let nextId = 100;
    let writes = 0;

    const query = async (sql, params) => {
        statements.push(sql);
        if (sql === FIND_DESIGN_BY_UUID_SQL) {
            const found = table.filter(row => row.design_uuid === params[0]);
            return { rowCount: found.length, rows: found.map(({ id }) => ({ id })) };
        }
        if (sql === FIND_DESIGN_BY_TITLE_SQL) {
            const titleOf = design => (design?.schemaVersion === "ethicapp-design/v2"
                ? design.title ?? ""
                : design?.metainfo?.title || (design?.title ?? ""));
            const found = table
                .filter(row => row.creator === params[0] && titleOf(row.design) === params[1])
                .sort((left, right) => left.id - right.id)
                .slice(0, 1);
            return { rowCount: found.length, rows: found.map(({ id }) => ({ id })) };
        }
        if (sql === UPDATE_DESIGN_SQL) {
            const [id, design, uuid, isPublic, visibility, caseId, license, attribution,
                language, complete, errors] = params;
            const row = table.find(candidate => candidate.id === id);
            const next = {
                design:              JSON.parse(design),
                design_uuid:         uuid ?? row.design_uuid,
                public:              isPublic,
                visibility,
                case_id:             caseId,
                license_code:        license,
                attribution_text:    attribution,
                language_code:       language,
                archived:            false,
                complete,
                completeness_errors: JSON.parse(errors),
            };
            if (UPDATED_COLUMNS.every(column => same(row[column], next[column]))) {
                return { rowCount: 0, rows: [] };
            }
            Object.assign(row, next);
            writes += 1;
            return { rowCount: 1, rows: [{ id }] };
        }
        if (sql === INSERT_DESIGN_SQL) {
            const [creator, uuid, design, isPublic, visibility, caseId, license,
                attribution, language, complete, errors] = params;
            const row = {
                id:                  nextId++,
                creator,
                design_uuid:         uuid ?? `generated-${nextId}`,
                design:              JSON.parse(design),
                public:              isPublic,
                visibility,
                case_id:             caseId,
                license_code:        license,
                attribution_text:    attribution,
                language_code:       language,
                archived:            false,
                complete,
                completeness_errors: JSON.parse(errors),
            };
            table.push(row);
            writes += 1;
            return { rowCount: 1, rows: [{ id: row.id }] };
        }
        throw new Error(`unexpected statement: ${sql}`);
    };

    return { query, table, statements, writes: () => writes };
}

function storedRow(overrides = {}) {
    return {
        id:                  41,
        creator:             OWNER_ID,
        design_uuid:         SEED_UUID,
        design:              v2Design(),
        public:              false,
        visibility:          "private",
        case_id:             CASE_ID,
        license_code:        "CC-BY-SA-4.0",
        attribution_text:    null,
        language_code:       "es_CL",
        archived:            false,
        complete:            true,
        completeness_errors: [],
        ...overrides,
    };
}

describe("upsertSeedDesign", () => {
    it("inserts a new design as the manifest holds it, with its UUID and completeness", async () => {
        const client = fakeClient();

        const result = await upsertSeedDesign(client, activity(), OWNER_ID, CASE_ID);

        assert.deepEqual(result, { id: 100, action: "inserted" });
        const [row] = client.table;
        assert.deepEqual(row.design, v2Design());
        assert.equal(row.design_uuid, SEED_UUID);
        assert.equal(row.creator, OWNER_ID);
        assert.equal(row.case_id, CASE_ID);
        assert.equal(row.complete, true);
        assert.deepEqual(row.completeness_errors, []);
        assert.equal(row.visibility, "private");
        assert.equal(row.public, false);
    });

    it("stores an incomplete design with its completeness errors", async () => {
        const client = fakeClient();
        const incomplete = activity({ design: v2Design({ qText: "" }) });

        await upsertSeedDesign(client, incomplete, OWNER_ID, CASE_ID);

        const [row] = client.table;
        assert.equal(row.complete, false);
        assert.ok(row.completeness_errors.length > 0);
        assert.deepEqual(row.completeness_errors, validateDesign(incomplete.design).completenessErrors);
    });

    it("writes nothing when the manifest is unchanged", async () => {
        const client = fakeClient();
        await upsertSeedDesign(client, activity(), OWNER_ID, CASE_ID);
        const before = structuredClone(client.table);

        const result = await upsertSeedDesign(client, activity(), OWNER_ID, CASE_ID);

        assert.deepEqual(result, { id: 100, action: "unchanged" });
        assert.equal(client.writes(), 1);
        assert.deepEqual(client.table, before);
    });

    it("writes no lock column, and updates an existing design when its document changes", async () => {
        assert.doesNotMatch(UPDATE_DESIGN_SQL, /\blocked\b/u);
        assert.doesNotMatch(INSERT_DESIGN_SQL, /\blocked\b/u);
        const client = fakeClient([storedRow()]);

        const unchanged = await upsertSeedDesign(client, activity(), OWNER_ID, CASE_ID);
        const changed = await upsertSeedDesign(
            client,
            activity({ design: v2Design({ qText: "A new question?" }) }),
            OWNER_ID,
            CASE_ID,
        );

        assert.equal(unchanged.action, "unchanged");
        assert.equal(changed.action, "updated");
        assert.equal(client.table[0].design.phases[0].items[0].definition.q_text, "A new question?");
    });

    it("raises the content revision by one only when the document differs (#1458)", () => {
        assert.match(UPDATE_DESIGN_SQL, new RegExp(
            String.raw`content_revision = content_revision\s+`
            + String.raw`\+ CASE WHEN design IS DISTINCT FROM \$2::jsonb THEN 1 ELSE 0 END`, "u"));
        assert.doesNotMatch(INSERT_DESIGN_SQL, /content_revision/u,
            "a new design starts at V60's default");
    });

    it("finds a design by its UUID before its title, and keeps its creator", async () => {
        const client = fakeClient([
            storedRow({ id: 12, creator: OWNER_ID, design_uuid: OTHER_UUID }),
            storedRow({ id: 13, creator: 99, design: v2Design({ title: "Renamed" }) }),
        ]);

        const result = await upsertSeedDesign(client, activity(), OWNER_ID, CASE_ID);

        assert.deepEqual(result, { id: 13, action: "updated" });
        assert.deepEqual(client.statements, [FIND_DESIGN_BY_UUID_SQL, UPDATE_DESIGN_SQL]);
        const row = client.table.find(candidate => candidate.id === 13);
        assert.equal(row.creator, 99);
        assert.equal(row.design.title, "Seed design");
        assert.equal(client.table.find(candidate => candidate.id === 12).design_uuid, OTHER_UUID);
    });

    it("replaces a v1 seed row found by UUID with the v2 document and its completeness", async () => {
        const v1 = {
            type:     "semantic_differential",
            metainfo: { title: "Seed design", author: "Seed Teacher" },
            phases:   [],
        };
        const client = fakeClient([storedRow({ design: v1, complete: null, completeness_errors: null })]);

        const result = await upsertSeedDesign(client, activity(), OWNER_ID, CASE_ID);

        assert.deepEqual(result, { id: 41, action: "updated" });
        assert.deepEqual(client.table[0].design, v2Design());
        assert.equal(client.table[0].complete, true);
        assert.deepEqual(client.table[0].completeness_errors, []);
    });

    it("replaces a v1 seed row of an earlier seed, found by its metainfo title, and gives it the manifest's UUID", async () => {
        // An earlier seed stored the v1 document with V51's random UUID; the
        // entrypoint runs the seed before the cutover converts it.
        const v1 = {
            type:     "semantic_differential",
            metainfo: { title: "Seed design", author: "Seed Teacher" },
            phases:   [],
        };
        const client = fakeClient([storedRow({
            design_uuid:         OTHER_UUID,
            design:              v1,
            complete:            null,
            completeness_errors: null,
        })]);

        const first = await upsertSeedDesign(client, activity(), OWNER_ID, CASE_ID);
        const second = await upsertSeedDesign(client, activity(), OWNER_ID, CASE_ID);

        assert.deepEqual(first, { id: 41, action: "updated" });
        assert.deepEqual(client.table[0].design, v2Design());
        assert.equal(client.table[0].design_uuid, SEED_UUID);
        assert.equal(client.table[0].complete, true);
        assert.deepEqual(client.table[0].completeness_errors, []);
        assert.deepEqual(second, { id: 41, action: "unchanged" });
        assert.equal(client.table.length, 1);
    });

    it("matches a v2 row by its root title only, and a v1 row's root title without a metainfo title", async () => {
        assert.match(FIND_DESIGN_BY_TITLE_SQL, /design #>> '\{metainfo,title\}'/u);
        const client = fakeClient([
            storedRow({
                id:          50,
                design_uuid: OTHER_UUID,
                design:      { ...v2Design({ title: "Other" }), metainfo: { title: "Seed design" } },
            }),
            storedRow({
                id:          51,
                design_uuid: "5f0a3a64-6a0c-4f38-9a52-3f1d2b7c9e10",
                design:      { type: "semantic_differential", title: "Seed design", phases: [] },
            }),
        ]);

        const result = await upsertSeedDesign(client, activity(), OWNER_ID, CASE_ID);

        assert.deepEqual(result, { id: 51, action: "updated" });
    });

    it("falls back to owner and root title, and gives the design the manifest's UUID", async () => {
        const client = fakeClient([storedRow({ design_uuid: OTHER_UUID })]);

        const first = await upsertSeedDesign(client, activity(), OWNER_ID, CASE_ID);
        const second = await upsertSeedDesign(client, activity(), OWNER_ID, CASE_ID);

        assert.deepEqual(first, { id: 41, action: "updated" });
        assert.equal(client.table[0].design_uuid, SEED_UUID);
        assert.deepEqual(second, { id: 41, action: "unchanged" });
        assert.equal(client.table.length, 1);
    });

    it("matches by owner and root title when the manifest gives no UUID", async () => {
        const client = fakeClient([storedRow({ design_uuid: OTHER_UUID })]);

        const result = await upsertSeedDesign(
            client,
            activity({ designUuid: undefined }),
            OWNER_ID,
            CASE_ID,
        );

        assert.deepEqual(result, { id: 41, action: "unchanged" });
        assert.deepEqual(client.statements, [FIND_DESIGN_BY_TITLE_SQL, UPDATE_DESIGN_SQL]);
        assert.equal(client.table[0].design_uuid, OTHER_UUID);
    });

    it("refuses a malformed design before any statement", async () => {
        const client = fakeClient();
        const malformed = activity({ design: { ...v2Design(), metainfo: { title: "x" } } });

        await assert.rejects(
            upsertSeedDesign(client, malformed, OWNER_ID, CASE_ID),
            SeedManifestError,
        );
        assert.deepEqual(client.statements, []);
    });
});

describe("checkSeedManifest", () => {
    const manifest = activities => ({ version: SEED_MANIFEST_VERSION, activities });

    it("accepts a version 2 manifest of v2 designs, incomplete ones included", () => {
        checkSeedManifest(manifest([
            activity(),
            activity({ key: "other", designUuid: OTHER_UUID, design: v2Design({ qText: "" }) }),
            activity({ key: "no-uuid", designUuid: undefined }),
        ]));
    });

    it("refuses another manifest version and a manifest without activities", () => {
        assert.throws(() => checkSeedManifest({ version: 1, activities: [] }), /must be version 2, found 1/u);
        assert.throws(() => checkSeedManifest({ version: 2 }), /activities array/u);
    });

    it("refuses a v1 design and a design with shape errors, naming each one", () => {
        const missingKey = v2Design();
        delete missingKey.phases[0].items[0].key;
        const v1 = { type: "semantic_differential", metainfo: { title: "Old" }, phases: [] };

        assert.throws(
            () => checkSeedManifest(manifest([
                activity({ key: "v1", design: v1 }),
                activity({ key: "missing-key", designUuid: OTHER_UUID, design: missingKey }),
            ])),
            error => {
                assert.ok(error instanceof SeedManifestError);
                assert.equal(error.problems.length, 2);
                assert.match(error.problems[0], /^activities\[0\] \(v1\): design \/schemaVersion unsupported-schema-version/u);
                assert.match(error.problems[1], /^activities\[1\] \(missing-key\): design \/phases\/0\/items\/0/u);
                return true;
            },
        );
    });

    it("refuses a malformed or repeated design UUID", () => {
        assert.throws(
            () => checkSeedManifest(manifest([activity({ designUuid: "8F4CCFBC-F344-4570-9447-09949735B662" })])),
            /designUuid is not a lowercase UUID/u,
        );
        assert.throws(
            () => checkSeedManifest(manifest([activity(), activity({ key: "copy" })])),
            /designUuid is repeated/u,
        );
    });
});

describe("the canonical seed manifest", () => {
    // ethicapp/backend/scripts/__tests__ -> repository root; the ethicapp
    // image's test stage copies the manifest to the same relative path.
    const manifestUrl = new URL(
        "../../../../database/seeds/canonical-activities/manifest.json",
        import.meta.url,
    );
    const seedManifest = fs.existsSync(manifestUrl)
        ? JSON.parse(fs.readFileSync(manifestUrl, "utf8"))
        : null;
    const skip = seedManifest ? false : "database/seeds is not available here";

    it("passes the seed's checks", { skip }, () => {
        checkSeedManifest(seedManifest);
    });

    it("holds valid, complete v2 designs with fixed design UUIDs", { skip }, () => {
        assert.ok(seedManifest.activities.length > 0);
        for (const entry of seedManifest.activities) {
            const { shapeErrors, completenessErrors } = validateDesign(entry.design);
            assert.deepEqual(shapeErrors, [], `${entry.key} should have the v2 shape`);
            assert.deepEqual(completenessErrors, [], `${entry.key} should be complete`);
            assert.match(entry.designUuid, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u);
        }
    });
});
