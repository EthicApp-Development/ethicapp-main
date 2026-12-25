// Integration tests for the canonical seed's design update (#1458), against a
// real PostgreSQL database with migrations V1 to V60 applied: a seed run that
// reverts a design edited since the last seed raises its content revision
// (V60) by one, as every write of a design's document does (#1438); a run
// with nothing to change, or one that changes only the row's other columns,
// leaves the revision as it was.
//
// Run with `npm run test:integration`, setting
// ETHICAPP_INTEGRATION_DATABASE_URL to a disposable database. The tests insert
// users and designs, and do not remove them.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import process from "node:process";
import { after, describe, it } from "node:test";
import pg from "pg";

import { upsertSeedDesign } from "../canonical-design-seed.js";
import {
    completeDesignV2,
    individualPhase,
    PHASE_KEYS,
} from "../../controllers/__tests__/design-v2-documents.mjs";

const DATABASE_URL = process.env.ETHICAPP_INTEGRATION_DATABASE_URL;
const SKIP_REASON = DATABASE_URL
    ? false
    : "ETHICAPP_INTEGRATION_DATABASE_URL is not set; integration tests skipped.";

let pool = null;

function getPool() {
    pool ??= new pg.Pool({ connectionString: DATABASE_URL, max: 2 });
    return pool;
}

const query = async (sql, params = []) => (await getPool().query(sql, params)).rows;

after(async () => {
    await pool?.end();
});

async function createTeacher() {
    const [user] = await query(`
        INSERT INTO users (name, mail, role)
        VALUES ('Seed owner', $1, 'P')
        RETURNING id;
    `, [`${randomUUID()}@integration.test`]);
    return user.id;
}

function seedActivity(overrides = {}) {
    return {
        key:          "seed-revision",
        designUuid:   randomUUID(),
        visibility:   "private",
        licenseCode:  "CC-BY-SA-4.0",
        languageCode: "es_CL",
        design:       completeDesignV2({ title: `Seed revision ${randomUUID()}` }),
        ...overrides,
    };
}

async function storedDesign(id) {
    const [row] = await query(`
        SELECT design, content_revision, attribution_text
        FROM designs
        WHERE id = $1;
    `, [id]);
    return row;
}

// The seed owner's edit through the design editor: the save raises the
// revision with the document (helpers/design-update.js).
async function editDesign(id, document) {
    await query(`
        UPDATE designs
        SET design = $2::jsonb, content_revision = content_revision + 1
        WHERE id = $1;
    `, [id, JSON.stringify(document)]);
}

describe("canonical design seed and the content revision (#1458)", { skip: SKIP_REASON }, () => {
    it("raises the revision when it reverts an edited design, and only then", async () => {
        const ownerId = await createTeacher();
        const activity = seedActivity();

        const inserted = await upsertSeedDesign(getPool(), activity, ownerId, null);
        assert.equal(inserted.action, "inserted");
        assert.equal((await storedDesign(inserted.id)).content_revision, 1);

        const unchanged = await upsertSeedDesign(getPool(), activity, ownerId, null);
        assert.deepEqual(unchanged, { id: inserted.id, action: "unchanged" });
        assert.equal((await storedDesign(inserted.id)).content_revision, 1,
            "a run with nothing to change leaves the revision");

        const edited = completeDesignV2({
            title:  activity.design.title,
            phases: [individualPhase(PHASE_KEYS[0], { instructions: "Edited by the seed owner." })],
        });
        await editDesign(inserted.id, edited);
        assert.equal((await storedDesign(inserted.id)).content_revision, 2);

        const reverted = await upsertSeedDesign(getPool(), activity, ownerId, null);
        assert.deepEqual(reverted, { id: inserted.id, action: "updated" });
        const afterRevert = await storedDesign(inserted.id);
        assert.deepEqual(afterRevert.design, activity.design, "the manifest's document is back");
        assert.equal(afterRevert.content_revision, 3, "the revert raises the revision by one");

        const again = await upsertSeedDesign(getPool(), activity, ownerId, null);
        assert.equal(again.action, "unchanged");
        assert.equal((await storedDesign(inserted.id)).content_revision, 3);
    });

    it("leaves the revision when only the row's other columns change", async () => {
        const ownerId = await createTeacher();
        const activity = seedActivity();
        const { id } = await upsertSeedDesign(getPool(), activity, ownerId, null);

        const updated = await upsertSeedDesign(getPool(),
            { ...activity, attributionText: "Adapted from the EthicApp seed." }, ownerId, null);

        assert.equal(updated.action, "updated");
        const row = await storedDesign(id);
        assert.equal(row.attribution_text, "Adapted from the EthicApp seed.");
        assert.equal(row.content_revision, 1);
    });
});
