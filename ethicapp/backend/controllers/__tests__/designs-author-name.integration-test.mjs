// Integration tests for the name a forgotten teacher's design is attributed
// to (V55, #1353, epic #1321), against a real PostgreSQL database with
// migrations V1 to V55 applied: the column, and the designs list and the
// duplicate, whose queries select it for getDesignAuthorName.
//
// Run with `npm run test:integration`, setting ETHICAPP_INTEGRATION_DATABASE_URL
// to a disposable database. The tests insert teachers and designs that are
// not removed. The AI service registry is replaced with a stub, so no
// external service is reached and no analysis is requested.
/* global console, process */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it, mock } from "node:test";
import pg from "pg";

import { requestRouter } from "./fake-pg-pool.mjs";
import { completeDesignV2 } from "./design-v2-documents.mjs";

const DATABASE_URL = process.env.ETHICAPP_INTEGRATION_DATABASE_URL;
const SKIP_REASON = DATABASE_URL
    ? false
    : "ETHICAPP_INTEGRATION_DATABASE_URL is not set; integration tests skipped.";

if (SKIP_REASON) {
    console.warn(SKIP_REASON);
}

let pool = null;
const query = async (sql, params = []) => (await pool.query(sql, params)).rows;

// Loaded in before(): the application's database settings are read when its
// modules are imported, so DATABASE_URL must be set first.
let app = null;
let readerId = null;

async function loadApplication() {
    process.env.DATABASE_URL = DATABASE_URL;
    pool = new pg.Pool({ connectionString: DATABASE_URL, max: 4 });

    const [
        { default: router },
        { default: registry },
        config,
        rpg2,
    ] = await Promise.all([
        import("../designs.js"),
        import("../../services/external-services.service.js"),
        import("../../config/database.config.js"),
        import("../../db/rest-pg-2.js"),
    ]);
    mock.method(registry, "initialize", async () => {});
    mock.method(registry, "getCurrentPolicyVersion", async () => null);
    mock.method(registry, "usableServiceIds", async () => []);
    mock.method(registry, "getUsableServiceIdsForScope", async () => []);

    return {
        router,
        async close() {
            mock.restoreAll();
            await (await rpg2.getDBInstance(config.dbconnString)).end();
            await pool.end();
        },
    };
}

function asReader(request) {
    return requestRouter(app.router, { ...request, session: { uid: readerId, role: "P" } });
}

async function insertTeacher(firstname, lastname, { anonymized = false } = {}) {
    const [user] = await query(`
        INSERT INTO users (name, firstname, lastname, mail, role, anonymized_at)
        VALUES ($1 || ' ' || $2, $1, $2, $3, 'P', CASE WHEN $4 THEN now() END)
        RETURNING id;
    `, [firstname, lastname, `it-1353-${randomUUID()}@example.invalid`, anonymized]);
    return Number(user.id);
}

// A public v2 design of `creatorId`, with `authorName` in author_name.
async function insertPublicDesign(creatorId, authorName) {
    const [row] = await query(`
        INSERT INTO designs (creator, design, visibility, public, author_name)
        VALUES ($1, $2::jsonb, 'public', true, $3)
        RETURNING id;
    `, [creatorId, JSON.stringify(completeDesignV2({ title: `Design ${randomUUID()}` })), authorName]);
    return Number(row.id);
}

before(async () => {
    if (SKIP_REASON) {
        return;
    }
    app = await loadApplication();
    readerId = await insertTeacher("Rosa", "Reader");
});

after(async () => {
    await app?.close();
});

describe("V55: designs.author_name", { skip: SKIP_REASON }, () => {
    it("adds a nullable text column without a default", async () => {
        const columns = await query(`
            SELECT data_type, is_nullable, column_default
            FROM information_schema.columns
            WHERE table_schema = current_schema()
              AND table_name = 'designs'
              AND column_name = 'author_name';
        `);
        assert.deepEqual(columns, [{ data_type: "text", is_nullable: "YES", column_default: null }]);
    });
});

describe("a forgotten teacher's design is attributed to author_name", { skip: SKIP_REASON }, () => {
    let forgottenDesign = null;
    let unnamedDesign = null;
    let activeDesign = null;

    before(async () => {
        const forgotten = await insertTeacher("Former", "Teacher", { anonymized: true });
        const active = await insertTeacher("Ana", "Active");
        forgottenDesign = await insertPublicDesign(forgotten, "Tomasa Tejeda");
        unnamedDesign = await insertPublicDesign(forgotten, null);
        // A value the reader ignores while the creator is not anonymized.
        activeDesign = await insertPublicDesign(active, "Tomasa Tejeda");
    });

    it("in the designs list", async () => {
        const { status, body } = await asReader({ path: "/designs" });

        assert.equal(status, 200);
        const byId = new Map(body.result.map(design => [Number(design.id), design]));
        assert.deepEqual(
            [forgottenDesign, unnamedDesign, activeDesign].map(id => [byId.get(id).authorName, byId.get(id).authorEmail !== null]),
            [["Tomasa Tejeda", false], ["Former Teacher", false], ["Ana Active", true]]
        );
    });

    it("in the attribution of an imported copy, which does not inherit the column", async () => {
        const { status, body } = await asReader({ method: "POST", path: `/designs/${forgottenDesign}/duplicate` });

        assert.equal(status, 200, JSON.stringify(body));
        const [copy] = await query(`
            SELECT creator, source_design_author, attribution_text, author_name
            FROM designs
            WHERE id = $1;
        `, [body.id]);
        assert.equal(Number(copy.creator), readerId);
        assert.equal(copy.source_design_author, "Tomasa Tejeda");
        assert.match(copy.attribution_text, /, by Tomasa Tejeda, /u);
        assert.equal(copy.author_name, null);
    });
});
