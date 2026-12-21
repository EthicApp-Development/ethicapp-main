// Integration tests for the cutover script of design documents v2 (#1327,
// epic #1321), against a real PostgreSQL database with migrations applied:
// seeded v1 designs read in batches, converted in one transaction per batch,
// designs already v2 and malformed ones left as they are (a key rule broken
// included), the completeness of design validation (#1325) reported in the
// dry run as apply's documents have it, a second run that changes nothing, a
// design saved between the read and the write left as saved, and dry-run
// sessions that cannot write.
//
// The script converts every design in the database, not only the ones these
// tests insert, so point ETHICAPP_INTEGRATION_DATABASE_URL at a disposable
// database. Run with `npm run test:integration`.
/* global URL, structuredClone */
import assert from "node:assert/strict";
import fs from "node:fs";
import { randomUUID } from "node:crypto";
import process from "node:process";
import test from "node:test";
import pg from "pg";

import { upgradeDesignV1ToV2 } from "../../../services/design-upgrade/upgrade-design-v1-to-v2.js";
import { validateDesign } from "../../../helpers/design-validation.js";
import { main } from "../../upgrade-designs-to-v2.js";
import { createPgDesignStore } from "../pg-design-store.js";
import { OUTCOMES, RUN_MODES, runDesignUpgrade } from "../run-design-upgrade.js";

const DATABASE_URL = process.env.ETHICAPP_INTEGRATION_DATABASE_URL;
const SKIP_REASON = DATABASE_URL
    ? false
    : "ETHICAPP_INTEGRATION_DATABASE_URL is not set; integration tests skipped.";

const UPGRADE_FIXTURES = new URL(
    "../../../services/design-upgrade/__tests__/fixtures/",
    import.meta.url,
);

function fixture(name) {
    return JSON.parse(fs.readFileSync(new URL(name, UPGRADE_FIXTURES), "utf8"));
}

let pool = null;

function getPool() {
    pool ??= new pg.Pool({ connectionString: DATABASE_URL, max: 4 });
    return pool;
}

const query = async (sql, params = []) => (await getPool().query(sql, params)).rows;

test.after(async () => {
    await pool?.end();
});

async function createTeacher() {
    const [user] = await query(`
        INSERT INTO users (name, mail, role)
        VALUES ('Integration teacher', $1, 'P')
        RETURNING id;
    `, [`${randomUUID()}@integration.test`]);
    return user.id;
}

async function insertDesign(creator, document) {
    const [row] = await query(`
        INSERT INTO designs (creator, design)
        VALUES ($1, $2::jsonb)
        RETURNING id, design_uuid::text AS uuid;
    `, [creator, document === null ? null : JSON.stringify(document)]);
    return row;
}

async function storedDesigns(ids) {
    const rows = await query(`
        SELECT id, design_uuid::text AS uuid, design::text AS text, design
        FROM designs
        WHERE id = ANY($1::int[])
        ORDER BY id;
    `, [ids]);
    return new Map(rows.map(row => [row.id, row]));
}

function entriesFor(report, ids) {
    return new Map(report.designs.filter(({ id }) => ids.includes(id)).map(entry => [entry.id, entry]));
}

// A v1 design that design validation calls incomplete for its phases only:
// blank instructions, and a team phase without a grouping algorithm.
function incompletePhasesDesign() {
    const design = fixture("seed-one-phase-ai.json");
    const [phase] = design.phases;
    phase.instructions = "   ";
    design.phases.push({ ...structuredClone(phase), mode: "team", grouping_algorithm: null });
    return design;
}

// A v2 design that repeats a key, which a save refuses.
function duplicateKeyDesign() {
    const design = upgradeDesignV1ToV2(fixture("seed-three-phases-ai.json")).document;
    design.phases[1].key = design.phases[0].key;
    return design;
}

async function seed() {
    const creator = await createTeacher();
    const semanticDifferential = await insertDesign(creator, fixture("seed-five-phases-ai.json"));
    const ranking = await insertDesign(creator, fixture("ranking-root-roles.json"));
    const v2 = await insertDesign(
        creator,
        upgradeDesignV1ToV2(fixture("seed-one-phase-ai.json")).document,
    );
    const unsupported = await insertDesign(creator, {
        schemaVersion: "ethicapp-design/v9",
        phases:        [],
    });
    const empty = await insertDesign(creator, null);
    const incomplete = await insertDesign(creator, incompletePhasesDesign());
    const duplicateKey = await insertDesign(creator, duplicateKeyDesign());
    const ids = [semanticDifferential, ranking, v2, unsupported, empty, incomplete, duplicateKey]
        .map(({ id }) => id);
    return {
        creator, semanticDifferential, ranking, v2, unsupported, empty, incomplete, duplicateKey, ids,
    };
}

const codes = errors => errors.map(({ code }) => code);

test("upgrade designs: a dry run converts in memory and changes no row", {
    skip: SKIP_REASON,
}, async () => {
    const seeded = await seed();
    const before = await storedDesigns(seeded.ids);

    const report = await runDesignUpgrade({
        store:     createPgDesignStore(getPool()),
        batchSize: 2,
    });

    const after = await storedDesigns(seeded.ids);
    for (const id of seeded.ids) {
        assert.equal(after.get(id).text, before.get(id).text);
    }
    const entries = entriesFor(report, seeded.ids);
    assert.equal(entries.get(seeded.semanticDifferential.id).outcome, OUTCOMES.CONVERTIBLE);
    assert.equal(entries.get(seeded.ranking.id).outcome, OUTCOMES.CONVERTIBLE);
    assert.equal(entries.get(seeded.v2.id).outcome, OUTCOMES.ALREADY_V2);
    assert.equal(entries.get(seeded.unsupported.id).outcome, OUTCOMES.SHAPE_ERRORS);
    assert.equal(entries.get(seeded.empty.id).outcome, OUTCOMES.SHAPE_ERRORS);
    assert.equal(entries.get(seeded.ranking.id).uuid, seeded.ranking.uuid);
    assert.equal(entries.get(seeded.ranking.id).creatorId, seeded.creator);
    const ids = report.designs.map(({ id }) => id);
    assert.deepEqual(ids, [...ids].sort((a, b) => a - b));

    assert.equal(report.completenessSource, "design-validation");
    assert.deepEqual(entries.get(seeded.semanticDifferential.id).completenessErrors, []);
    // Not available (decision D), and its only phase has no instructions.
    assert.deepEqual(entries.get(seeded.ranking.id).completenessErrors, [
        { code: "empty-text", path: "/phases/0/instructions" },
        { code: "item-type-unavailable", path: "/phases/0/items/0/type" },
    ]);
    const incomplete = entries.get(seeded.incomplete.id);
    assert.equal(incomplete.outcome, OUTCOMES.CONVERTIBLE);
    assert.deepEqual(incomplete.completenessErrors, [
        { code: "empty-text", path: "/phases/0/instructions" },
        { code: "empty-text", path: "/phases/1/instructions" },
        { code: "grouping-algorithm-missing", path: "/phases/1/grouping_algorithm" },
    ]);
    const duplicateKey = entries.get(seeded.duplicateKey.id);
    assert.equal(duplicateKey.outcome, OUTCOMES.SHAPE_ERRORS);
    assert.deepEqual(codes(duplicateKey.shapeErrors), ["unique-key"]);
    assert.equal(duplicateKey.completenessErrors, null);
});

test("upgrade designs: apply converts v1 rows in batches and a second run changes nothing", {
    skip: SKIP_REASON,
}, async () => {
    const seeded = await seed();
    const before = await storedDesigns(seeded.ids);
    const dryRun = entriesFor(await runDesignUpgrade({
        store:     createPgDesignStore(getPool()),
        batchSize: 2,
    }), seeded.ids);

    const first = await runDesignUpgrade({
        store:     createPgDesignStore(getPool()),
        mode:      RUN_MODES.APPLY,
        batchSize: 2,
    });

    const after = await storedDesigns(seeded.ids);
    const entries = entriesFor(first, seeded.ids);
    for (const { id, uuid } of [seeded.semanticDifferential, seeded.ranking, seeded.incomplete]) {
        assert.equal(entries.get(id).outcome, OUTCOMES.CONVERTED);
        const stored = after.get(id);
        assert.equal(stored.uuid, uuid);
        assert.equal(stored.design.schemaVersion, "ethicapp-design/v2");
        // What a save of the written document would store, as the dry run
        // reported it.
        const { shapeErrors, completenessErrors } = validateDesign(stored.design);
        assert.deepEqual(shapeErrors, []);
        assert.deepEqual(
            completenessErrors.map(({ code, path }) => ({ code, path })),
            dryRun.get(id).completenessErrors,
        );
    }
    assert.equal(
        after.get(seeded.semanticDifferential.id).design.title,
        fixture("seed-five-phases-ai.json").metainfo.title,
    );
    assert.equal(after.get(seeded.semanticDifferential.id).design.phases.length, 5);
    assert.equal(after.get(seeded.ranking.id).design.phases[0].items[0].type, "rankable-list");
    for (const { id } of [seeded.v2, seeded.unsupported, seeded.empty, seeded.duplicateKey]) {
        assert.equal(after.get(id).text, before.get(id).text);
    }
    assert.equal(entries.get(seeded.duplicateKey.id).outcome, OUTCOMES.SHAPE_ERRORS);

    const second = await runDesignUpgrade({
        store:     createPgDesignStore(getPool()),
        mode:      RUN_MODES.APPLY,
        batchSize: 2,
    });

    assert.equal(second.counts.converted, 0);
    assert.equal(second.counts.convertible, 0);
    const again = await storedDesigns(seeded.ids);
    for (const id of seeded.ids) {
        assert.equal(again.get(id).text, after.get(id).text);
    }
    const secondEntries = entriesFor(second, seeded.ids);
    assert.equal(secondEntries.get(seeded.ranking.id).outcome, OUTCOMES.ALREADY_V2);
    assert.equal(secondEntries.get(seeded.unsupported.id).outcome, OUTCOMES.SHAPE_ERRORS);
});

test("upgrade designs: a design saved between the read and the write is left as saved", {
    skip: SKIP_REASON,
}, async () => {
    const creator = await createTeacher();
    const kept = await insertDesign(creator, fixture("seed-one-phase-ai.json"));
    const edited = await insertDesign(creator, fixture("seed-one-phase-ai.json"));
    const teacherSave = { ...fixture("seed-one-phase-ai.json"), description: "Saved meanwhile" };
    const store = createPgDesignStore(getPool());
    let saved = false;
    const racingStore = {
        readBatch: store.readBatch,
        async writeBatch(designs) {
            if (!saved && designs.some(({ id }) => id === edited.id)) {
                saved = true;
                await query("UPDATE designs SET design = $2::jsonb WHERE id = $1;", [
                    edited.id,
                    JSON.stringify(teacherSave),
                ]);
            }
            return store.writeBatch(designs);
        },
    };

    const report = await runDesignUpgrade({ store: racingStore, mode: RUN_MODES.APPLY });

    const entries = entriesFor(report, [kept.id, edited.id]);
    assert.equal(entries.get(kept.id).outcome, OUTCOMES.CONVERTED);
    assert.equal(entries.get(edited.id).outcome, OUTCOMES.CHANGED_CONCURRENTLY);
    const stored = await storedDesigns([kept.id, edited.id]);
    assert.equal(stored.get(kept.id).design.schemaVersion, "ethicapp-design/v2");
    assert.deepEqual(stored.get(edited.id).design, teacherSave);
});

test("upgrade designs: the command line's dry run cannot write", {
    skip: SKIP_REASON,
}, async () => {
    const creator = await createTeacher();
    const design = await insertDesign(creator, fixture("seed-three-phases-ai.json"));
    let stdout = "";
    let readOnlyPool = null;

    const code = await main(["--batch-size", "3"], {
        connectionString: DATABASE_URL,
        createPool:       options => {
            readOnlyPool = new pg.Pool(options);
            const end = readOnlyPool.end.bind(readOnlyPool);
            // Kept open to try a write through the same settings below.
            readOnlyPool.end = async () => {};
            readOnlyPool.endForReal = end;
            return readOnlyPool;
        },
        stdout: { write: chunk => { stdout += chunk; } },
        stderr: { write: () => {} },
    });

    try {
        assert.equal(code, 0);
        const report = JSON.parse(stdout);
        assert.equal(report.mode, RUN_MODES.DRY_RUN);
        assert.equal(entriesFor(report, [design.id]).get(design.id).outcome, OUTCOMES.CONVERTIBLE);
        await assert.rejects(
            createPgDesignStore(readOnlyPool).writeBatch([{
                id:       design.id,
                version:  JSON.stringify(fixture("seed-three-phases-ai.json")),
                document: { schemaVersion: "ethicapp-design/v2", title: "", phases: [] },
            }]),
            /read-only transaction/u,
        );
        const stored = await storedDesigns([design.id]);
        assert.equal(Object.hasOwn(stored.get(design.id).design, "schemaVersion"), false);
    } finally {
        await readOnlyPool?.endForReal();
    }
});
