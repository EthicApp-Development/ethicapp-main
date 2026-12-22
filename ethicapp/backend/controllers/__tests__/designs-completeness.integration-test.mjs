// Integration tests for the stored completeness of designs (V54, #1325,
// epic #1321), against a real PostgreSQL database with migrations V1 to V54
// applied: the columns and their check, the values POST /designs and
// PATCH /designs/:id store, and the readers that use them (GET
// /designs/:id/valid, the designs list and detail, the launch check and the
// design analyses' row).
//
// Run with `npm run test:integration`, setting ETHICAPP_INTEGRATION_DATABASE_URL
// to a disposable database. The tests insert a teacher and designs that are
// not removed. The AI service registry is replaced with a stub, so no
// external service is reached and no analysis is requested.
/* global console, process */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it, mock } from "node:test";
import pg from "pg";

import { requestRouter } from "./fake-pg-pool.mjs";
import {
    completeDesignV2,
    incompleteDesignV2,
    overLimitDesignV2,
    rankingDesignV2,
} from "./design-v2-documents.mjs";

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
let teacherId = null;

async function loadApplication() {
    process.env.DATABASE_URL = DATABASE_URL;
    pool = new pg.Pool({ connectionString: DATABASE_URL, max: 4 });

    const [
        { default: router },
        { requireLaunchableDesign },
        { readDesignForAnalyses },
        { validateDesign },
        { default: registry },
        config,
        rpg2,
    ] = await Promise.all([
        import("../designs.js"),
        import("../../helpers/activity-owner-helper.js"),
        import("../../helpers/design-analyses-lifecycle-helper.js"),
        import("../../helpers/design-validation.js"),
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
        requireLaunchableDesign,
        readDesignForAnalyses,
        validateDesign,
        async close() {
            mock.restoreAll();
            await (await rpg2.getDBInstance(config.dbconnString)).end();
            await pool.end();
        },
    };
}

function asTeacher(request) {
    return requestRouter(app.router, { ...request, session: { uid: teacherId, role: "P" } });
}

async function storedCompleteness(designId) {
    const [row] = await query(`
        SELECT complete, completeness_errors
        FROM designs
        WHERE id = $1;
    `, [designId]);
    return row;
}

async function createDesign(design) {
    const { status, body } = await asTeacher({
        method: "POST",
        path:   "/designs",
        body:   { design, visibility: "private" },
    });
    assert.equal(status, 200, JSON.stringify(body));
    return Number(body.id);
}

// What requireLaunchableDesign answers for the teacher: `{ designId }` when the
// launch may go on, or the response it sent.
async function launchCheck(designId) {
    let sent = null;
    const res = {
        status(code) {
            sent = { status: code };
            return this;
        },
        json(body) {
            sent.body = body;
            return this;
        },
    };
    const req = { session: { uid: teacherId, role: "P" } };
    const result = await app.requireLaunchableDesign(req, res, designId);
    return result ?? sent;
}

before(async () => {
    if (SKIP_REASON) {
        return;
    }
    app = await loadApplication();
    const [user] = await query(`
        INSERT INTO users (name, mail, role)
        VALUES ('Integration teacher', $1, 'P')
        RETURNING id;
    `, [`${randomUUID()}@integration.test`]);
    teacherId = Number(user.id);
});

after(async () => {
    await app?.close();
});

describe("V54: designs.complete and designs.completeness_errors", { skip: SKIP_REASON }, () => {
    it("adds two nullable columns without defaults", async () => {
        const columns = await query(`
            SELECT column_name, data_type, is_nullable, column_default
            FROM information_schema.columns
            WHERE table_schema = current_schema()
              AND table_name = 'designs'
              AND column_name IN ('complete', 'completeness_errors')
            ORDER BY column_name;
        `);
        assert.deepEqual(columns, [
            { column_name: "complete", data_type: "boolean", is_nullable: "YES", column_default: null },
            {
                column_name:    "completeness_errors",
                data_type:      "jsonb",
                is_nullable:    "YES",
                column_default: null,
            },
        ]);
    });

    it("leaves a design stored without them unknown", async () => {
        const [row] = await query(`
            INSERT INTO designs (creator, design)
            VALUES ($1, $2::jsonb)
            RETURNING id, complete, completeness_errors;
        `, [teacherId, JSON.stringify({ type: "semantic_differential", valid: true, phases: [] })]);
        assert.equal(row.complete, null);
        assert.equal(row.completeness_errors, null);
    });

    it("refuses columns that disagree with each other", async () => {
        const inconsistent = [
            [true, JSON.stringify([{ code: "no-phases", path: "/phases" }])],
            [false, "[]"],
            [true, null],
            [null, "[]"],
            [true, "{}"],
        ];
        for (const [complete, errors] of inconsistent) {
            await assert.rejects(
                query(`
                    INSERT INTO designs (creator, design, complete, completeness_errors)
                    VALUES ($1, '{}'::jsonb, $2, $3::jsonb);
                `, [teacherId, complete, errors]),
                error => error.code === "23514" && error.constraint === "designs_completeness_check",
                JSON.stringify([complete, errors]),
            );
        }
    });
});

describe("saving a design stores its completeness", { skip: SKIP_REASON }, () => {
    it("stores a complete design with complete = true and no errors", async () => {
        const designId = await createDesign(completeDesignV2());

        assert.deepEqual(await storedCompleteness(designId), {
            complete:            true,
            completeness_errors: [],
        });
    });

    it("stores an incomplete design with complete = false and its errors", async () => {
        const design = incompleteDesignV2();
        const designId = await createDesign(design);

        assert.deepEqual(await storedCompleteness(designId), {
            complete:            false,
            completeness_errors: app.validateDesign(design).completenessErrors,
        });
    });

    it("refuses a malformed design without writing a row", async () => {
        const [{ count: before }] = await query(
            "SELECT count(*)::int AS count FROM designs WHERE creator = $1;",
            [teacherId],
        );

        const { status, body } = await asTeacher({
            method: "POST",
            path:   "/designs",
            body:   { design: { type: "semantic_differential", phases: [] }, visibility: "private" },
        });

        assert.equal(status, 400);
        assert.equal(body.code, "INVALID_DESIGN_DOCUMENT");
        const [{ count: afterwards }] = await query(
            "SELECT count(*)::int AS count FROM designs WHERE creator = $1;",
            [teacherId],
        );
        assert.equal(afterwards, before);
    });

    it("updates the completeness with the document on PATCH", async () => {
        const designId = await createDesign(completeDesignV2());

        const incomplete = await asTeacher({
            method: "PATCH",
            path:   `/designs/${designId}`,
            body:   { design: incompleteDesignV2(), visibility: "private" },
        });
        assert.equal(incomplete.status, 200, JSON.stringify(incomplete.body));
        assert.equal((await storedCompleteness(designId)).complete, false);

        const refused = await asTeacher({
            method: "PATCH",
            path:   `/designs/${designId}`,
            body:   { design: { phases: [] }, visibility: "private" },
        });
        assert.equal(refused.status, 400);
        assert.equal((await storedCompleteness(designId)).complete, false, "a refused save changes nothing");

        const complete = await asTeacher({
            method: "PATCH",
            path:   `/designs/${designId}`,
            body:   { design: completeDesignV2(), visibility: "private" },
        });
        assert.equal(complete.status, 200);
        assert.deepEqual(await storedCompleteness(designId), {
            complete:            true,
            completeness_errors: [],
        });
    });
});

describe("the readers of the stored completeness", { skip: SKIP_REASON }, () => {
    let completeId = null;
    let incompleteId = null;
    let unconvertedId = null;

    before(async () => {
        completeId = await createDesign(completeDesignV2());
        incompleteId = await createDesign(incompleteDesignV2());
        // A v1 design with its own `valid` flag, as stored before the cutover.
        [{ id: unconvertedId }] = await query(`
            INSERT INTO designs (creator, design)
            VALUES ($1, $2::jsonb)
            RETURNING id;
        `, [teacherId, JSON.stringify({ type: "semantic_differential", valid: true, phases: [] })]);
        unconvertedId = Number(unconvertedId);
    });

    it("GET /designs/:id/valid answers the stored completeness", async () => {
        const answers = {};
        for (const [label, designId] of [
            ["complete", completeId],
            ["incomplete", incompleteId],
            ["unconverted", unconvertedId],
        ]) {
            const { status, body } = await asTeacher({ path: `/designs/${designId}/valid` });
            assert.equal(status, 200);
            answers[label] = body.valid;
        }
        assert.deepEqual(answers, { complete: true, incomplete: false, unconverted: false });
    });

    it("the list and the detail return it beside the document", async () => {
        const { body: list } = await asTeacher({ path: "/designs" });
        const byId = new Map(list.result.map(design => [Number(design.id), design]));
        assert.equal(byId.get(completeId).complete, true);
        assert.equal(byId.get(incompleteId).complete, false);
        assert.equal(byId.get(unconvertedId).complete, null);

        // The document and the row's fields side by side (#1326).
        const { body: detail } = await asTeacher({ path: `/designs/${incompleteId}` });
        assert.deepEqual(detail.result.design, incompleteDesignV2());
        assert.equal(detail.result.complete, false);
        assert.deepEqual(detail.result.completenessErrors,
            app.validateDesign(incompleteDesignV2()).completenessErrors);
    });

    it("the launch check lets only a complete design through", async () => {
        assert.deepEqual(await launchCheck(completeId), { designId: completeId });
        for (const designId of [incompleteId, unconvertedId]) {
            assert.deepEqual(await launchCheck(designId), {
                status: 409,
                body:   {
                    error: "This design is not complete and cannot be launched.",
                    code:  "DESIGN_INCOMPLETE",
                },
            });
        }
    });

    it("a phase over an item limit is saved incomplete and refused at launch (#1397)", async () => {
        const design = overLimitDesignV2();
        const designId = await createDesign(design);

        const stored = await storedCompleteness(designId);
        assert.equal(stored.complete, false);
        assert.deepEqual(stored.completeness_errors, [{
            code:     "too-many-items-of-type",
            path:     "/phases/0/items",
            type:     "semantic-differential",
            limit:    3,
            phaseKey: design.phases[0].key,
        }]);
        assert.deepEqual(await launchCheck(designId), {
            status: 409,
            body:   {
                error: "This design is not complete and cannot be launched.",
                code:  "DESIGN_INCOMPLETE",
            },
        });
    });

    it("a converted ranking design is listed as not available and refused before its completeness (#1331)", async () => {
        const rankingId = await createDesign(rankingDesignV2());
        assert.equal((await storedCompleteness(rankingId)).complete, false);

        const { body: list } = await asTeacher({ path: "/designs" });
        const byId = new Map(list.result.map(design => [Number(design.id), design]));
        assert.equal(byId.get(rankingId).available, false);
        assert.equal(byId.get(completeId).available, true);
        assert.equal(byId.get(unconvertedId).available, null);

        const { body: detail } = await asTeacher({ path: `/designs/${rankingId}` });
        assert.equal(detail.result.available, false);

        assert.deepEqual(await launchCheck(rankingId), {
            status: 409,
            body:   {
                error:     "This design uses an item type that is not available yet and cannot be launched.",
                code:      "ITEM_TYPE_NOT_AVAILABLE",
                itemTypes: ["rankable-list"],
            },
        });
    });

    it("the design analyses read it with the design row", async () => {
        const rows = await Promise.all([completeId, incompleteId, unconvertedId]
            .map(designId => app.readDesignForAnalyses(designId, ({ sql, sqlParams }) => query(sql, sqlParams))));
        assert.deepEqual(rows.map(row => row.complete), [true, false, null]);
    });
});
