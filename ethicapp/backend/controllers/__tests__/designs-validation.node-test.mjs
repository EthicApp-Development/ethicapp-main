// POST /designs and PATCH /designs/:id validate the design document (#1325,
// epic #1321, decision B). A document that is not a well-formed
// ethicapp-design/v2 document is refused with 400 INVALID_DESIGN_DOCUMENT and
// its errors, before reading or writing anything; a well-formed one is stored
// with its completeness, complete or not. PostgreSQL is a fake pg pool that
// answers by matching the SQL, so nothing here needs a database.
import assert from "node:assert/strict";
import { after, beforeEach, describe, it } from "node:test";

import designsRouter from "../designs.js";
import {
    ITEM_KEYS,
    PHASE_KEYS,
    completeDesignV2,
    incompleteDesignV2,
    individualPhase,
    semanticDifferentialItem,
} from "./design-v2-documents.mjs";
import { installFakePgPool, requestRouter } from "./fake-pg-pool.mjs";

const OWNER_ID = 7;
const DESIGN_ID = 12;
const CREATED_ID = 500;

let stored = null;
let insertParams = null;
let sourceDocument = completeDesignV2();

function rowsFor(sql, params = []) {
    // POST /designs/:id/duplicate reads its source.
    if (/\bFROM designs d\b[\s\S]*WHERE d\.id = \$1\b/u.test(sql) && Number(params[0]) === DESIGN_ID) {
        return [{
            id:            DESIGN_ID,
            creator:       OWNER_ID,
            design:        sourceDocument,
            visibility:    "private",
            license_code:  "CC-BY-4.0",
            language_code: "en_US",
            archived:      false,
            case_id:       null,
        }];
    }
    if (/^\s*SELECT\b[\s\S]*\bFROM designs\b[\s\S]*WHERE id = \$1\b/u.test(sql)
        && Number(params[0]) === DESIGN_ID) {
        return [{
            id:               DESIGN_ID,
            creator:          OWNER_ID,
            locked:           false,
            design:           completeDesignV2(),
            visibility:       "private",
            license_code:     "CC-BY-4.0",
            attribution_text: null,
            language_code:    "en_US",
            case_id:          null,
        }];
    }
    if (/^\s*UPDATE designs\s+SET design = \$1/u.test(sql)) {
        stored = { document: params[0], complete: params[8], errors: params[9] };
        return [{ id: DESIGN_ID }];
    }
    if (/^\s*INSERT INTO designs\s*\(/u.test(sql)) {
        insertParams = params;
        stored = { document: params[1], complete: params[8], errors: params[9] };
        return [{ id: CREATED_ID }];
    }
    return [];
}

const db = installFakePgPool(rowsFor);

after(() => db.restore());

beforeEach(() => {
    db.reset();
    stored = null;
    insertParams = null;
    sourceDocument = completeDesignV2();
});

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

function withPhase(fields) {
    return completeDesignV2({ phases: [individualPhase(PHASE_KEYS[0], fields)] });
}

// Malformed documents, and the errors each one is refused with.
const MALFORMED = [
    {
        label:  "a v1 document",
        design: {
            type:     "semantic_differential",
            metainfo: { title: "Design" },
            phases:   [{ mode: "individual", prevPhasesResponse: [], questions: [] }],
        },
        errors: [{
            code:     "unsupported-schema-version",
            path:     "/schemaVersion",
            expected: "ethicapp-design/v2",
        }],
    },
    {
        label:  "a phase duration out of range (#1107)",
        design: withPhase({ durationMinutes: 181 }),
        errors: [{
            code:     "schema-violation",
            path:     "/phases/0/durationMinutes",
            keyword:  "maximum",
            phaseKey: PHASE_KEYS[0],
        }],
    },
    {
        label:  "an unknown phase mode (#1281)",
        design: withPhase({ mode: "plenary" }),
        errors: [{
            code:     "schema-violation",
            path:     "/phases/0/mode",
            keyword:  "enum",
            phaseKey: PHASE_KEYS[0],
        }],
    },
    {
        label:  "an item definition the registry refuses",
        design: withPhase({ items: [semanticDifferentialItem(ITEM_KEYS[0], { points: "7" })] }),
        errors: [{
            code:     "schema-violation",
            path:     "/phases/0/items/0/definition/points",
            keyword:  "type",
            phaseKey: PHASE_KEYS[0],
            itemKey:  ITEM_KEYS[0],
        }],
    },
    {
        label:  "a key used twice",
        design: withPhase({ items: [semanticDifferentialItem(PHASE_KEYS[0])] }),
        errors: [{
            code:     "unique-key",
            path:     "/phases/0/items/0/key",
            key:      PHASE_KEYS[0],
            phaseKey: PHASE_KEYS[0],
            itemKey:  PHASE_KEYS[0],
        }],
    },
];

// The validator's English message is for logs; the tests check the rest.
function withoutMessages(errors) {
    return errors.map(({ message, ...error }) => {
        void message;
        return error;
    });
}

for (const route of Object.keys(routes)) {
    describe(`${route} validates the design document (#1325)`, () => {
        for (const { label, design, errors } of MALFORMED) {
            it(`refuses ${label} with its errors, before touching the database`, async () => {
                const { status, body } = await send(route, design);

                assert.equal(status, 400);
                assert.equal(body.status, "err");
                assert.equal(body.code, "INVALID_DESIGN_DOCUMENT");
                assert.deepEqual(withoutMessages(body.errors), errors);
                assert.deepEqual(db.queries, []);
            });
        }

        it("stores an incomplete design with complete = false and its errors", async () => {
            const design = incompleteDesignV2();
            const { status, body } = await send(route, design);

            assert.equal(status, 200);
            assert.equal(body.status, "ok");
            assert.deepEqual(JSON.parse(stored.document), design);
            assert.equal(stored.complete, false);
            assert.deepEqual(JSON.parse(stored.errors), [
                { code: "empty-text", path: "/phases/0/instructions", phaseKey: PHASE_KEYS[0] },
            ]);
        });

        it("stores a complete design with complete = true and no errors", async () => {
            const design = completeDesignV2();
            const { status } = await send(route, design);

            assert.equal(status, 200);
            assert.deepEqual(JSON.parse(stored.document), design);
            assert.equal(stored.complete, true);
            assert.deepEqual(JSON.parse(stored.errors), []);
        });

        it("stores a design without phases as incomplete", async () => {
            const { status } = await send(route, completeDesignV2({ phases: [] }));

            assert.equal(status, 200);
            assert.equal(stored.complete, false);
            assert.deepEqual(JSON.parse(stored.errors), [{ code: "no-phases", path: "/phases" }]);
        });
    });
}

// A copy stores the completeness of its own document. Until the copy writes
// v2 documents (#1326), it holds the v1 fields helpers/design-copy.js adds,
// so it has no completeness, like the copy of a v1 design.
describe("POST /designs/:id/duplicate stores the copy's completeness (#1325)", () => {
    function duplicate() {
        return requestRouter(designsRouter, {
            method:  "POST",
            path:    `/designs/${DESIGN_ID}/duplicate`,
            session: { uid: OWNER_ID, role: "P" },
        });
    }

    it("stores none for the copy of a v1 design", async () => {
        sourceDocument = { type: "semantic_differential", metainfo: { title: "Design" }, phases: [] };

        const { status } = await duplicate();

        assert.equal(status, 200);
        assert.match(db.queries.find(query => /^\s*INSERT INTO designs\s*\(/u.test(query.sql)).sql,
            /archived, complete, completeness_errors\)/u);
        assert.deepEqual(insertParams.slice(12), [null, null]);
    });
});
