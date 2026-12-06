// POST /designs and PATCH /designs/:id refuse a phase whose mode or grouping
// algorithm is not one of the known names with 400 INVALID_PHASE_FIELDS,
// before reading or writing anything. PostgreSQL is a fake pg pool that
// answers by matching the SQL, so nothing here needs a database.
import assert from "node:assert/strict";
import { after, beforeEach, describe, it } from "node:test";

import designsRouter from "../designs.js";
import { installFakePgPool, requestRouter } from "./fake-pg-pool.mjs";

const OWNER_ID = 7;
const DESIGN_ID = 12;
const CREATED_ID = 500;

let storedDesignJson = null;

function rowsFor(sql, params = []) {
    if (/^\s*SELECT\b[\s\S]*\bFROM designs\b[\s\S]*WHERE id = \$1\b/u.test(sql)
        && Number(params[0]) === DESIGN_ID) {
        return [{
            id:               DESIGN_ID,
            creator:          OWNER_ID,
            locked:           false,
            design:           { metainfo: { title: "Design" }, phases: [] },
            visibility:       "private",
            license_code:     "CC-BY-4.0",
            attribution_text: null,
            language_code:    "en_US",
            case_id:          null,
        }];
    }
    if (/^\s*UPDATE designs\s+SET design = \$1/u.test(sql)) {
        storedDesignJson = params[0];
        return [{ id: DESIGN_ID }];
    }
    if (/^\s*INSERT INTO designs\s*\(/u.test(sql)) {
        storedDesignJson = params[1];
        return [{ id: CREATED_ID }];
    }
    return [];
}

const db = installFakePgPool(rowsFor);

after(() => db.restore());

beforeEach(() => {
    db.reset();
    storedDesignJson = null;
});

function designWithPhase(fields) {
    return {
        type:     "semantic_differential",
        metainfo: { title: "Design" },
        phases:   [
            { mode: "individual", prevPhasesResponse: [] },
            { prevPhasesResponse: [], questions: [], ...fields },
        ],
    };
}

const routes = {
    "POST /designs": design => ({
        method: "POST",
        path:   "/designs",
        body:   { design, visibility: "private" },
    }),
    "PATCH /designs/:id": design => ({
        method: "PATCH",
        path:   `/designs/${DESIGN_ID}`,
        body:   { design, visibility: "private" },
    }),
};

function send(route, design) {
    return requestRouter(designsRouter, {
        ...routes[route](design),
        session: { uid: OWNER_ID, role: "P" },
    });
}

const REFUSED = [
    [{ mode: "plenary" }, "mode"],
    [{ mode: "{{ 1 + 1 }}" }, "mode"],
    [{ mode: 1 }, "mode"],
    [{ mode: "team", grouping_algorithm: "by_score" }, "grouping_algorithm"],
    [{ mode: "team", grouping_algorithm: "{{ 1 + 1 }}" }, "grouping_algorithm"],
    [{ mode: "team", grouping_algorithm: "constructor" }, "grouping_algorithm"],
];

const STORED = [
    { mode: "individual", grouping_algorithm: null },
    { mode: "individual" },
    { mode: "team", grouping_algorithm: "random" },
    { mode: "team", grouping_algorithm: "preserve" },
];

for (const route of Object.keys(routes)) {
    describe(`${route} checks phase modes and grouping algorithms`, () => {
        for (const [fields, field] of REFUSED) {
            it(`refuses ${JSON.stringify(fields)} before touching the database`, async () => {
                const { status, body } = await send(route, designWithPhase(fields));

                assert.equal(status, 400);
                assert.equal(body.code, "INVALID_PHASE_FIELDS");
                assert.deepEqual(body.errors, [{ phaseIndex: 1, field }]);
                assert.deepEqual(db.queries, []);
            });
        }

        for (const fields of STORED) {
            it(`stores ${JSON.stringify(fields)}`, async () => {
                const { status } = await send(route, designWithPhase(fields));

                assert.equal(status, 200);
                const stored = JSON.parse(storedDesignJson);
                assert.equal(stored.phases[1].mode, fields.mode);
                assert.equal(stored.phases[1].grouping_algorithm, fields.grouping_algorithm);
            });
        }
    });
}
