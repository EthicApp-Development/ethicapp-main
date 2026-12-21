// GET /designs merges fields of the designs row and its joins into each design
// it returns, among them the associated case with its author's email. The
// editor sends that object back on save. The stored document keeps none of
// those fields (helpers/design-document.js, epic #1296, decision "No author
// emails"): not on POST, not on PATCH, not in a duplicate. The first test
// keeps ROW_DERIVED_DESIGN_FIELDS in step with what GET /designs adds.
// PostgreSQL is a fake pg pool that answers by matching the SQL, so nothing
// here needs a database.
import assert from "node:assert/strict";
import { after, beforeEach, describe, it } from "node:test";

import designsRouter from "../designs.js";
import { ROW_DERIVED_DESIGN_FIELDS } from "../../helpers/design-document.js";
import { completeDesignV2 } from "./design-v2-documents.mjs";
import { installFakePgPool, requestRouter } from "./fake-pg-pool.mjs";

const OWNER_ID = 7;
const DESIGN_ID = 12;
const COPY_ID = 500;
const OWNER_EMAIL = "owner@example.org";
const CASE_AUTHOR_EMAIL = "case.author@example.org";

// The fields of a listed design that come from the row and that
// ethicapp-v1.schema.json defines, so the stored document keeps them.
const SCHEMA_DEFINED_ROW_FIELDS = ["public", "locked", "userOwned"];

function authoredDocument() {
    return {
        type:     "semantic_differential",
        valid:    true,
        metainfo: {
            title:         "Design",
            author:        "Olivia Owner",
            institution:   "Universidad",
            creation_date: 1767225600000,
            email:         OWNER_EMAIL,
        },
        phases: [],
    };
}

// A row of the list query, with every column normalizeDesignRow reads.
function listRow(design = authoredDocument()) {
    return {
        id:                            DESIGN_ID,
        design_uuid:                   "0b7c1f0e-5d4a-4c55-9a43-2f3b8f6f1a01",
        design,
        creator:                       OWNER_ID,
        public:                        false,
        visibility:                    "private",
        locked:                        false,
        archived:                      false,
        license_code:                  "CC-BY-SA-4.0",
        language_code:                 "es_CL",
        attribution_text:              "\"Design\", by Olivia Owner",
        original_design_id:            3,
        imported_from_design_id:       3,
        source_design_title:           "Source design",
        source_design_author:          "Sam Source",
        source_design_license_code:    "CC-BY-SA-4.0",
        is_editable_copy:              true,
        case_id:                       44,
        case_title:                    "Case",
        case_author_firstname:         "Carla",
        case_author_lastname:          "Author",
        case_author_email:             CASE_AUTHOR_EMAIL,
        case_visibility:               "public",
        case_license_code:             "CC-BY-4.0",
        case_language_code:            "es_CL",
        case_archived:                 false,
        case_attribution_text:         null,
        case_original_case_id:         null,
        case_imported_from_case_id:    null,
        case_source_case_title:        null,
        case_source_case_author:       null,
        case_source_case_license_code: null,
        case_is_editable_copy:         true,
        case_rights_status:            "own_work",
        case_license_notes:            null,
        case_permission_statement:     null,
        case_commercial_source:        null,
        tags:                          [{ id: 1, label: "Privacy" }],
        user_owned:                    true,
        created_at:                    new Date("2026-04-01T12:00:00Z"),
    };
}

let listRows = [];
let storedDocument = authoredDocument();

function rowsFor(sql, params = []) {
    if (/\bFROM designs d\b[\s\S]*ORDER BY d\.id DESC/u.test(sql)) {
        return listRows;
    }
    if (/^\s*SELECT\b[\s\S]*\bFROM designs\b[\s\S]*WHERE (?:d\.)?id = \$1\b/u.test(sql)
        && Number(params[0]) === DESIGN_ID) {
        return [{ ...listRow(storedDocument), case_id: null }];
    }
    if (/^\s*UPDATE designs\s+SET design = \$1/u.test(sql)) {
        return [{ id: DESIGN_ID }];
    }
    if (/^\s*INSERT INTO designs\s*\(/u.test(sql)) {
        return [{ id: COPY_ID }];
    }
    return [];
}

const db = installFakePgPool(rowsFor);

after(() => db.restore());

beforeEach(() => {
    db.reset();
    listRows = [listRow()];
    storedDocument = authoredDocument();
});

function send(request) {
    return requestRouter(designsRouter, { ...request, session: { uid: OWNER_ID, role: "P" } });
}

async function listedDesign() {
    const { status, body } = await send({ path: "/designs" });
    assert.equal(status, 200);
    return body.result[0];
}

function writtenDocument(pattern, paramIndex) {
    const write = db.queries.find(query => pattern.test(query.sql));
    assert.ok(write, `expected a query matching ${pattern}`);
    const value = write.params[paramIndex];
    return typeof value === "string" ? JSON.parse(value) : value;
}

function emailLikeStrings(value, at = []) {
    if (typeof value === "string") {
        return /[^\s@]+@[^\s@]+\.[^\s@]+/u.test(value) ? [`${at.join(".")}=${value}`] : [];
    }
    if (value && typeof value === "object") {
        return Object.entries(value).flatMap(([key, child]) => emailLikeStrings(child, [...at, key]));
    }
    return [];
}

function assertStorable(document, { emails = [`metainfo.email=${OWNER_EMAIL}`] } = {}) {
    for (const field of ROW_DERIVED_DESIGN_FIELDS) {
        assert.equal(Object.hasOwn(document, field), false, `${field} is not stored`);
    }
    assert.deepEqual(emailLikeStrings(document), emails);
}

describe("the row-derived fields of a listed design (epic #1296)", () => {
    it("are every field GET /designs adds that the v1 schema does not define", async () => {
        const design = await listedDesign();

        const added = Object.keys(design).filter(key => !Object.hasOwn(authoredDocument(), key));
        assert.deepEqual(
            added.filter(key => !SCHEMA_DEFINED_ROW_FIELDS.includes(key)).sort(),
            [...ROW_DERIVED_DESIGN_FIELDS].sort()
        );
        assert.equal(design.associatedCase.authorEmail, CASE_AUTHOR_EMAIL, "the editor gets the case author");
    });

    // A save validates the document it stores, without the row-derived fields
    // (#1325): a v2 document sent with them is stored without them. The v1
    // fields the list returns beside them (`public`, `locked`, `userOwned`,
    // `metainfo`) are not v2 fields, so a listed v1 design sent back as it is
    // is refused.
    async function v2DocumentWithRowFields() {
        const listed = await listedDesign();
        const rowFields = Object.fromEntries(ROW_DERIVED_DESIGN_FIELDS
            .filter(field => Object.hasOwn(listed, field))
            .map(field => [field, listed[field]]));
        return { ...rowFields, ...completeDesignV2() };
    }

    it("are not stored by POST /designs", async () => {
        const design = await v2DocumentWithRowFields();

        const { status } = await send({
            method: "POST",
            path:   "/designs",
            body:   { design, visibility: "private" },
        });

        assert.equal(status, 200);
        const document = writtenDocument(/^\s*INSERT INTO designs\s*\(/u, 1);
        assertStorable(document, { emails: [] });
        assert.deepEqual(document, completeDesignV2());
    });

    it("are not stored by PATCH /designs/:id", async () => {
        const design = await v2DocumentWithRowFields();

        const { status } = await send({
            method: "PATCH",
            path:   `/designs/${DESIGN_ID}`,
            body:   { design, languageCode: design.languageCode, tagIds: [] },
        });

        assert.equal(status, 200);
        const document = writtenDocument(/^\s*UPDATE designs\s+SET design = \$1/u, 0);
        assertStorable(document, { emails: [] });
        assert.deepEqual(document, completeDesignV2());
    });

    it("leave a listed v1 design refused as it is", async () => {
        const design = await listedDesign();

        const { status, body } = await send({
            method: "POST",
            path:   "/designs",
            body:   { design, visibility: "private" },
        });

        assert.equal(status, 400);
        assert.equal(body.code, "INVALID_DESIGN_DOCUMENT");
    });

    it("are not copied by POST /designs/:id/duplicate from a document saved with them", async () => {
        storedDocument = { ...(await listedDesign()) };

        const { status } = await send({ method: "POST", path: `/designs/${DESIGN_ID}/duplicate` });

        assert.equal(status, 200);
        const document = writtenDocument(/^\s*INSERT INTO designs\s*\(/u, 1);
        // Nor the source author's email (#1342).
        assertStorable(document, { emails: [] });
        assert.equal(document.public, false);
        assert.equal(document.locked, false);
        assert.deepEqual(document.phases, []);
    });
});
