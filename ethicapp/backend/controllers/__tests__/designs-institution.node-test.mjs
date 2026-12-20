// POST /designs stores the installation's name (`institution.name`) as the
// new design's `metainfo.institution` when the document arrives without one
// (#1341): the teacher interface sends "". A non-empty value is kept, and
// without an installation name the document is stored as it arrived.
// PostgreSQL is a fake pg pool that answers by matching the SQL, so nothing
// here needs a database.
import assert from "node:assert/strict";
import { after, beforeEach, describe, it } from "node:test";

import designsRouter from "../designs.js";
import { INSTALLATION_NAME_SQL } from "../../helpers/design-institution.js";
import { validateDesignDocument } from "../../services/takeout/content-schemas.js";
import { installFakePgPool, requestRouter } from "./fake-pg-pool.mjs";

const OWNER_ID = 7;
const CREATED_ID = 500;
const INSTALLATION_NAME = "Universidad de los Andes";

let installationRows = [];

function rowsFor(sql) {
    if (sql === INSTALLATION_NAME_SQL) {
        return installationRows;
    }
    if (/^\s*INSERT INTO designs\s*\(/u.test(sql)) {
        return [{ id: CREATED_ID }];
    }
    return [];
}

const db = installFakePgPool(rowsFor);

after(() => db.restore());

beforeEach(() => {
    db.reset();
    installationRows = [{ name: INSTALLATION_NAME }];
});

// A new semantic differential design as the teacher interface sends it.
function newDesign(institution = "") {
    return {
        type:     "semantic_differential",
        valid:    true,
        public:   false,
        metainfo: {
            title:         "Bridge dilemma",
            author:        "Ana Rojas",
            institution,
            creation_date: 1767225600000,
            email:         "ana@example.org",
        },
        roles:  [],
        phases: [{
            chat:               false,
            mode:               "individual",
            anonymous:          false,
            stdntAmount:        1,
            grouping_algorithm: null,
            prevPhasesResponse: [],
            questions:          [{
                q_text:     "Should she report it?",
                ans_format: {
                    l_pole:                                "Yes",
                    r_pole:                                "No",
                    values:                                7,
                    just_required:                         false,
                    justification_minimum_length_required: false,
                    min_just_length:                       0,
                },
            }],
        }],
    };
}

async function create(design) {
    const { status, body } = await requestRouter(designsRouter, {
        method:  "POST",
        path:    "/designs",
        body:    { design, visibility: "private" },
        session: { uid: OWNER_ID, role: "P" },
    });
    assert.equal(status, 200, JSON.stringify(body));
    const insert = db.queries.find(query => /^\s*INSERT INTO designs\s*\(/u.test(query.sql));
    assert.ok(insert, "the design is inserted");
    return JSON.parse(insert.params[1]);
}

describe("the institution of a new design (#1341)", () => {
    it("is the installation's name when the document has none, and the design validates", async () => {
        const stored = await create(newDesign(""));

        assert.equal(stored.metainfo.institution, INSTALLATION_NAME);
        assert.deepEqual(stored, {
            ...newDesign(),
            metainfo: { ...newDesign().metainfo, institution: INSTALLATION_NAME },
        });
        assert.deepEqual(validateDesignDocument(stored), { valid: true, errors: [] });
        assert.equal(db.queries.filter(query => query.sql === INSTALLATION_NAME_SQL).length, 1);
    });

    it("is the installation's name when the document has no institution field", async () => {
        const design = newDesign();
        delete design.metainfo.institution;

        const stored = await create(design);

        assert.equal(stored.metainfo.institution, INSTALLATION_NAME);
    });

    it("keeps a non-empty institution the document brings", async () => {
        const stored = await create(newDesign("Pontificia Universidad Católica"));

        assert.equal(stored.metainfo.institution, "Pontificia Universidad Católica");
    });

    it("stays empty when the installation has no name", async () => {
        for (const rows of [[{ name: "" }], [{ name: "   " }], []]) {
            db.reset();
            installationRows = rows;

            const stored = await create(newDesign(""));

            assert.equal(stored.metainfo.institution, "");
            assert.equal(validateDesignDocument(stored).valid, false);
        }
    });
});
