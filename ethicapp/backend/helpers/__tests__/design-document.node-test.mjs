// The stored design document carries none of the fields GET /designs derives
// from the row (#1297, epic #1296), and keeps the ones the v1 schema defines.
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { URL } from "node:url";
import { ROW_DERIVED_DESIGN_FIELDS, withoutRowDerivedFields } from "../design-document.js";

const SCHEMA = JSON.parse(fs.readFileSync(
    new URL("../../../../canonical-schemas/ethicapp-v1.schema.json", import.meta.url),
    "utf8"
));

test("withoutRowDerivedFields drops the row's fields and keeps the authored ones", () => {
    const document = {
        id:             12,
        uuid:           "0b7c1f0e-5d4a-4c55-9a43-2f3b8f6f1a01",
        type:           "ranking",
        valid:          true,
        public:         false,
        locked:         false,
        userOwned:      true,
        metainfo:       { title: "Design", email: "owner@example.org" },
        phases:         [{ mode: "individual" }],
        caseId:         4,
        tags:           [{ id: 1 }],
        languageCode:   "es_CL",
        visibility:     "private",
        associatedCase: { id: 4, authorEmail: "colleague@example.org" },
        createdAt:      "2026-12-19T10:00:00.000Z",
        usesAiServices: false,
    };

    assert.deepEqual(withoutRowDerivedFields(document), {
        type:      "ranking",
        valid:     true,
        public:    false,
        locked:    false,
        userOwned: true,
        metainfo:  { title: "Design", email: "owner@example.org" },
        phases:    [{ mode: "individual" }],
    });
});

test("withoutRowDerivedFields leaves its argument as it was", () => {
    const document = { id: 12, uuid: "0b7c1f0e-5d4a-4c55-9a43-2f3b8f6f1a01", phases: [] };

    withoutRowDerivedFields(document);

    assert.deepEqual(Object.keys(document), ["id", "uuid", "phases"]);
});

test("withoutRowDerivedFields accepts a document without row-derived fields", () => {
    assert.deepEqual(withoutRowDerivedFields({ phases: [] }), { phases: [] });
});

test("no row-derived field is one the v1 schema defines at the top level", () => {
    const { baseDesign, semanticDifferentialDesign, rankingDesign } = SCHEMA.$defs;
    const defined = new Set();
    for (const part of [baseDesign, ...semanticDifferentialDesign.allOf, ...rankingDesign.allOf]) {
        Object.keys(part.properties ?? {}).forEach(key => defined.add(key));
    }
    for (const field of ["type", "phases", "public", "locked", "userOwned", "metainfo"]) {
        assert.ok(defined.has(field), `the schema defines ${field}`);
    }

    assert.deepEqual(ROW_DERIVED_DESIGN_FIELDS.filter(field => defined.has(field)), []);
});
