// The designs API reads and saves v2 design documents (#1326, epic #1321).
// GET /designs and GET /designs/:id return the stored document and the row's
// fields side by side, `{ design, ...row }`, without merging anything into the
// document. POST /designs and PATCH /designs/:id store the sent `design`
// exactly as sent and take the column fields (case, visibility, license,
// attribution, language, tags) only from their own top-level fields. A
// duplicate keeps every key of its source. PostgreSQL is a fake pg pool that
// answers by matching the SQL, so nothing here needs a database.
import assert from "node:assert/strict";
import fs from "node:fs";
import { after, beforeEach, describe, it } from "node:test";
import { URL } from "node:url";

import designsRouter from "../designs.js";
import { PHASE_KEYS, completeDesignV2, overLimitDesignV2 } from "./design-v2-documents.mjs";
import { installFakePgPool, requestRouter } from "./fake-pg-pool.mjs";

const OWNER_ID = 7;
const OTHER_ID = 8;
const DESIGN_ID = 12;
const COPY_ID = 500;
const CASE_ID = 44;
const CASE_AUTHOR_EMAIL = "case.author@example.org";
const CREATOR_EMAIL = "creator@example.org";

const V2_EXAMPLE = JSON.parse(fs.readFileSync(new URL(
    "../../../../canonical-schemas/design/examples/ethicapp-design-v2/valid/mixed-item-types.json",
    import.meta.url
), "utf8"));

// A v2 document with phase keys, item keys and rankable-list element keys.
function v2Document() {
    return JSON.parse(JSON.stringify(V2_EXAMPLE));
}

// The same document without its AI service settings, which the save routes
// check against a registry this test does not set up. Its rankable list is an
// item type not available yet, so it is saved incomplete (#1325).
function savedV2Document() {
    const document = v2Document();
    for (const phase of document.phases) {
        delete phase.externalServices;
    }
    return document;
}

function allKeys(document) {
    return document.phases.flatMap(phase => [
        phase.key,
        ...phase.items.flatMap(item => [
            item.key,
            ...(item.definition.elements ?? []).map(element => element.key),
        ]),
    ]);
}

// A row of the list query, with every column normalizeDesignRow reads.
function listRow(overrides = {}) {
    return {
        id:                            DESIGN_ID,
        design_uuid:                   "0b7c1f0e-5d4a-4c55-9a43-2f3b8f6f1a01",
        design:                        v2Document(),
        creator:                       OWNER_ID,
        public:                        false,
        visibility:                    "private",
        locked:                        false,
        archived:                      false,
        license_code:                  "CC-BY-SA-4.0",
        language_code:                 "es_CL",
        attribution_text:              null,
        original_design_id:            3,
        imported_from_design_id:       3,
        source_design_title:           "Source design",
        source_design_author:          "Sam Source",
        source_design_license_code:    "CC-BY-SA-4.0",
        is_editable_copy:              true,
        case_id:                       CASE_ID,
        case_found:                    true,
        case_creator:                  OWNER_ID,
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
        creator_firstname:             "Olivia",
        creator_lastname:              "Owner",
        creator_name:                  "Olivia Owner",
        creator_email:                 CREATOR_EMAIL,
        creator_anonymized:            false,
        user_owned:                    true,
        created_at:                    new Date("2026-04-01T12:00:00Z"),
        complete:                      true,
        completeness_errors:           [],
        ...overrides,
    };
}

const LISTED_FIELDS = [
    "archived", "associatedCase", "attributionText", "authorEmail", "authorName", "available", "caseId",
    "complete", "createdAt", "design", "id", "importedFromDesignId", "isEditableCopy", "languageCode",
    "licenseCode", "locked", "originalDesignId", "public", "sourceDesignAuthor",
    "sourceDesignLicenseCode", "sourceDesignTitle", "tags", "userOwned", "usesAiServices",
    "uuid", "visibility",
];

let listRows = [];
let sourceRow = listRow();

function rowsFor(sql, params = []) {
    if (/\bFROM designs d\b[\s\S]*ORDER BY d\.id DESC/u.test(sql)) {
        return listRows;
    }
    if (/FROM ethical_cases AS c\s+WHERE c\.id = \$1/u.test(sql)) {
        return Number(params[0]) === CASE_ID ? [{ id: CASE_ID }] : [];
    }
    if (/^\s*SELECT\b[\s\S]*\bFROM designs\b[\s\S]*WHERE (?:d\.)?id = \$1\b/u.test(sql)
        && Number(params[0]) === DESIGN_ID) {
        return [{ ...sourceRow, case_id: null }];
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
    sourceRow = listRow();
});

function send(request) {
    return requestRouter(designsRouter, { ...request, session: { uid: OWNER_ID, role: "P" } });
}

async function listedDesigns() {
    const { status, body } = await send({ path: "/designs" });
    assert.equal(status, 200);
    return body.result;
}

function writeOf(pattern) {
    const write = db.queries.find(query => pattern.test(query.sql));
    assert.ok(write, `expected a query matching ${pattern}`);
    return write;
}

function parsedDocument(value) {
    return typeof value === "string" ? JSON.parse(value) : value;
}

const LIST_QUERY = /\bFROM designs d\b[\s\S]*ORDER BY d\.id DESC/u;
const SOURCE_QUERY = /^\s*SELECT\b[\s\S]*\bFROM designs d\b[\s\S]*WHERE d\.id = \$1\b/u;
const INSERT_DESIGN = /^\s*INSERT INTO designs\s*\(creator, design, case_id/u;
const INSERT_COPY = /^\s*INSERT INTO designs\s*\(/u;
const UPDATE_DESIGN = /^\s*UPDATE designs\s+SET design = \$1/u;

function insertedTagIds() {
    return db.queries
        .filter(query => /^\s*INSERT INTO designs_tags\b/u.test(query.sql))
        .map(query => query.params[1]);
}

describe("GET /designs returns the document beside the row (#1326)", () => {
    it("returns the stored document unchanged under `design`", async () => {
        const [design] = await listedDesigns();

        assert.deepEqual(design.design, v2Document());
    });

    it("gives the row's fields at the top level and none inside the document", async () => {
        const [design] = await listedDesigns();

        assert.deepEqual(Object.keys(design).sort(), [...LISTED_FIELDS].sort());
        assert.equal(design.id, DESIGN_ID);
        assert.equal(design.caseId, CASE_ID);
        assert.equal(design.languageCode, "es_CL");
        assert.deepEqual(design.tags, [{ id: 1, label: "Privacy" }]);
        assert.equal(design.associatedCase.authorEmail, CASE_AUTHOR_EMAIL);
        assert.equal(design.usesAiServices, true, "read from the document's phases");
        assert.equal(design.complete, true, "the stored completeness, beside the document");
        assert.deepEqual(Object.keys(design.design), Object.keys(v2Document()));
    });

    it("says whether the design is available, from its item types (#1331)", async () => {
        listRows = [
            listRow(),
            listRow({ id: DESIGN_ID + 1, design: completeDesignV2() }),
            listRow({ id: DESIGN_ID + 2, design: { metainfo: { title: "v1" }, phases: [] } }),
        ];

        const designs = await listedDesigns();

        assert.deepEqual(designs.map(design => [design.id, design.available]), [
            [DESIGN_ID, false],
            [DESIGN_ID + 1, true],
            [DESIGN_ID + 2, null],
        ], "a rankable list is not available yet; a v1 document has no availability");
    });

    it("does not let the design document override availability (#1331)", async () => {
        listRows = [listRow({ design: { ...v2Document(), available: true } })];

        const [design] = await listedDesigns();

        assert.equal(design.available, false);
    });

    it("names no author for the teacher's own design", async () => {
        const [design] = await listedDesigns();

        assert.equal(design.authorName, null);
        assert.equal(design.authorEmail, null);
    });

    it("names another teacher's design's author beside the document, and never inside it", async () => {
        listRows = [listRow({ creator: OTHER_ID, user_owned: false, visibility: "public" })];

        const [design] = await listedDesigns();

        assert.equal(design.authorName, "Olivia Owner");
        assert.equal(design.authorEmail, CREATOR_EMAIL);
        assert.equal(design.importable, true);
        assert.deepEqual(design.design, v2Document());
    });

    it("gives no address for an anonymized creator", async () => {
        listRows = [listRow({
            creator:            OTHER_ID,
            user_owned:         false,
            visibility:         "public",
            creator_firstname:  "Former",
            creator_lastname:   "Teacher 31",
            creator_name:       "Former Teacher 31",
            creator_email:      "anon-teacher-31@anonymous.invalid",
            creator_anonymized: true,
        })];

        const [design] = await listedDesigns();

        assert.equal(design.authorName, "Former Teacher 31");
        assert.equal(design.authorEmail, null);
    });

    it("selects author_name and attributes an anonymized creator's design to it (#1353)", async () => {
        listRows = [listRow({
            creator:            OTHER_ID,
            user_owned:         false,
            visibility:         "public",
            creator_firstname:  "Former",
            creator_lastname:   "Teacher 31",
            creator_name:       "Former Teacher 31",
            creator_email:      "anon-teacher-31@anonymous.invalid",
            creator_anonymized: true,
            author_name:        "Tomasa Teacher",
        })];

        const [design] = await listedDesigns();

        assert.match(writeOf(LIST_QUERY).sql, /\bd\.author_name\b/u);
        assert.equal(design.authorName, "Tomasa Teacher");
        assert.equal(design.authorEmail, null);
        assert.equal(Object.hasOwn(design, "author_name"), false, "a row field the list does not return");
    });

    it("ignores author_name while the creator is not anonymized (#1353)", async () => {
        listRows = [listRow({
            creator:     OTHER_ID,
            user_owned:  false,
            visibility:  "public",
            author_name: "Tomasa Teacher",
        })];

        const [design] = await listedDesigns();

        assert.equal(design.authorName, "Olivia Owner");
    });
});

describe("GET /designs/:id returns the document beside the row (#1326)", () => {
    it("returns the stored document and the design's own columns", async () => {
        const { status, body } = await send({ path: `/designs/${DESIGN_ID}` });

        assert.equal(status, 200);
        assert.deepEqual(body.result.design, v2Document());
        assert.equal(body.result.id, DESIGN_ID);
        assert.equal(body.result.userOwned, true);
        assert.equal(body.result.languageCode, "es_CL");
        assert.equal(body.result.caseId, null);
        assert.equal(body.result.complete, true);
        assert.deepEqual(body.result.completenessErrors, []);
        assert.equal(body.result.available, false, "its rankable list is not available yet (#1331)");
    });

    it("says a design with only available item types is available (#1331)", async () => {
        sourceRow = listRow({ design: completeDesignV2() });

        const { status, body } = await send({ path: `/designs/${DESIGN_ID}` });

        assert.equal(status, 200);
        assert.equal(body.result.available, true);
    });
});

describe("POST /designs stores the sent document as it is (#1326)", () => {
    it("stores exactly `design`, with every key", async () => {
        const sent = savedV2Document();

        const { status } = await send({
            method: "POST",
            path:   "/designs",
            body:   {
                design:          sent,
                caseId:          CASE_ID,
                visibility:      "private",
                licenseCode:     "CC-BY-4.0",
                attributionText: "By Olivia",
                languageCode:    "en_US",
                tagIds:          [3, 4],
            },
        });

        assert.equal(status, 200);
        const insert = writeOf(INSERT_DESIGN);
        const stored = parsedDocument(insert.params[1]);
        assert.deepEqual(stored, sent);
        assert.deepEqual(allKeys(stored), allKeys(sent));
        assert.deepEqual(insert.params.slice(2, 8), [
            CASE_ID, "private", false, "CC-BY-4.0", "By Olivia", "en_US",
        ]);
        assert.deepEqual(insertedTagIds(), [3, 4]);
        // The stored completeness is the sent document's (#1325).
        assert.equal(insert.params[8], false);
        assert.deepEqual(JSON.parse(insert.params[9]).map(error => error.code),
            ["item-type-unavailable"]);
    });

    it("stores a complete document as complete", async () => {
        const { status } = await send({ method: "POST", path: "/designs", body: { design: completeDesignV2() } });

        assert.equal(status, 200);
        const insert = writeOf(INSERT_DESIGN);
        assert.deepEqual(parsedDocument(insert.params[1]), completeDesignV2());
        assert.equal(insert.params[8], true);
        assert.equal(insert.params[9], "[]");
    });

    it("refuses row fields sent inside the document, and writes nothing", async () => {
        // The stored document is exactly the sent one, and a v2 document is
        // closed, so design validation refuses them (#1325).
        for (const [field, value] of Object.entries({
            caseId:       CASE_ID,
            visibility:   "public",
            licenseCode:  "CC-BY-4.0",
            languageCode: "en_US",
            tags:         [{ id: 9 }],
            metainfo:     { title: "Old" },
        })) {
            db.reset();
            const { status, body } = await send({
                method: "POST",
                path:   "/designs",
                body:   { design: { ...savedV2Document(), [field]: value } },
            });

            assert.equal(status, 400, field);
            assert.equal(body.code, "INVALID_DESIGN_DOCUMENT", field);
            assert.equal(db.queries.some(query => /^\s*INSERT INTO designs/u.test(query.sql)), false);
        }
    });

    it("refuses a listed design sent back whole", async () => {
        const [listed] = await listedDesigns();
        db.reset();

        const { status, body } = await send({ method: "POST", path: "/designs", body: { design: listed } });

        assert.equal(status, 400);
        assert.equal(body.code, "INVALID_DESIGN_DOCUMENT");
        assert.equal(db.queries.some(query => /^\s*INSERT INTO designs/u.test(query.sql)), false);
    });

    it("writes no metainfo and reads no installation name", async () => {
        await send({ method: "POST", path: "/designs", body: { design: savedV2Document() } });

        const stored = parsedDocument(writeOf(INSERT_DESIGN).params[1]);
        assert.equal(Object.hasOwn(stored, "metainfo"), false);
        assert.equal(db.queries.some(query => /\bFROM\s+institution\b/u.test(query.sql)), false);
    });
});

describe("PATCH /designs/:id stores the sent document as it is (#1326)", () => {
    // Epic #1364, decision J (#1397): a phase over an item limit is a draft,
    // saved with its completeness, not a refused save.
    it("stores a phase over an item limit as incomplete, with the type and the limit", async () => {
        const sent = overLimitDesignV2();

        const { status } = await send({ method: "PATCH", path: `/designs/${DESIGN_ID}`, body: { design: sent } });

        assert.equal(status, 200);
        const update = writeOf(UPDATE_DESIGN);
        assert.deepEqual(parsedDocument(update.params[0]), sent);
        assert.equal(update.params[8], false, "complete");
        assert.deepEqual(JSON.parse(update.params[9]), [{
            code:     "too-many-items-of-type",
            path:     "/phases/0/items",
            type:     "semantic-differential",
            limit:    3,
            phaseKey: PHASE_KEYS[0],
        }]);
    });

    it("stores exactly `design` and the column fields from their own fields", async () => {
        const sent = savedV2Document();

        const { status } = await send({
            method: "PATCH",
            path:   `/designs/${DESIGN_ID}`,
            body:   { design: sent, caseId: CASE_ID, languageCode: "en_US", tagIds: [5] },
        });

        assert.equal(status, 200);
        const update = writeOf(UPDATE_DESIGN);
        assert.deepEqual(parsedDocument(update.params[0]), sent);
        assert.equal(update.params[1], CASE_ID);
        assert.equal(update.params[7], "en_US");
        assert.deepEqual(insertedTagIds(), [5]);
    });

    it("refuses row fields sent inside the document, and writes nothing", async () => {
        const sent = { ...savedV2Document(), caseId: CASE_ID, languageCode: "en_US" };

        const { status, body } = await send({
            method: "PATCH",
            path:   `/designs/${DESIGN_ID}`,
            body:   { design: sent },
        });

        assert.equal(status, 400);
        assert.equal(body.code, "INVALID_DESIGN_DOCUMENT");
        assert.equal(db.queries.some(query => UPDATE_DESIGN.test(query.sql)), false);
    });

    it("keeps the stored columns that the request leaves out", async () => {
        const { status } = await send({
            method: "PATCH",
            path:   `/designs/${DESIGN_ID}`,
            body:   { design: savedV2Document() },
        });

        assert.equal(status, 200);
        const update = writeOf(UPDATE_DESIGN);
        assert.equal(update.params[1], null, "no case: the stored design has none");
        assert.equal(update.params[3], "private", "the stored visibility");
        assert.equal(update.params[7], "es_CL", "the stored language");
        assert.deepEqual(insertedTagIds(), []);
    });
});

describe("POST /designs/:id/duplicate keeps every key (#1326)", () => {
    it("stores the source's document with the copy's title and nothing else changed", async () => {
        const { status, body } = await send({ method: "POST", path: `/designs/${DESIGN_ID}/duplicate` });

        assert.equal(status, 200);
        assert.equal(body.id, COPY_ID);
        const copy = parsedDocument(writeOf(INSERT_COPY).params[1]);
        assert.deepEqual(copy, { ...v2Document(), title: "Reporting a colleague (copia)" });
        assert.deepEqual(allKeys(copy), allKeys(v2Document()));
        assert.equal(Object.hasOwn(copy, "metainfo"), false);
    });

    it("imports another teacher's public design with every key, attributed in the row", async () => {
        sourceRow = listRow({ creator: OTHER_ID, visibility: "public", user_owned: false });

        const { status } = await send({ method: "POST", path: `/designs/${DESIGN_ID}/duplicate` });

        assert.equal(status, 200);
        const insert = writeOf(INSERT_COPY);
        const copy = parsedDocument(insert.params[1]);
        assert.deepEqual(allKeys(copy), allKeys(v2Document()));
        assert.equal(Object.hasOwn(copy, "metainfo"), false);
        assert.equal(
            insert.params[5],
            "\"Reporting a colleague\", by Olivia Owner, licensed CC-BY-SA-4.0"
        );
        assert.equal(insert.params[8], "Reporting a colleague", "source_design_title");
        assert.equal(insert.params[9], "Olivia Owner", "source_design_author");
    });

    it("attributes an import of a forgotten teacher's design to the author_name it selects (#1353)", async () => {
        sourceRow = listRow({
            creator:            OTHER_ID,
            visibility:         "public",
            user_owned:         false,
            creator_firstname:  "Former",
            creator_lastname:   "Teacher 31",
            creator_name:       "Former Teacher 31",
            creator_email:      "anon-teacher-31@anonymous.invalid",
            creator_anonymized: true,
            author_name:        "Tomasa Teacher",
        });

        const { status } = await send({ method: "POST", path: `/designs/${DESIGN_ID}/duplicate` });

        assert.equal(status, 200);
        assert.match(writeOf(SOURCE_QUERY).sql, /\bd\.author_name\b/u);
        const insert = writeOf(INSERT_COPY);
        assert.equal(insert.params[9], "Tomasa Teacher", "source_design_author");
        assert.equal(
            insert.params[5],
            "\"Reporting a colleague\", by Tomasa Teacher, licensed CC-BY-SA-4.0"
        );
        assert.doesNotMatch(insert.sql, /\bauthor_name\b/u, "the copy does not inherit author_name");
    });

    it("stores a complete source's copy as complete, with every key unchanged (#1325)", async () => {
        const source = completeDesignV2();
        sourceRow = listRow({ design: source });

        const { status } = await send({ method: "POST", path: `/designs/${DESIGN_ID}/duplicate` });

        assert.equal(status, 200);
        const insert = writeOf(INSERT_COPY);
        const copy = parsedDocument(insert.params[1]);
        assert.deepEqual(copy, { ...source, title: "Reporting a colleague (copia)" });
        assert.deepEqual(allKeys(copy), allKeys(source));
        for (const field of ["public", "locked", "metainfo"]) {
            assert.equal(Object.hasOwn(copy, field), false, field);
        }
        assert.equal(insert.params[12], true, "complete");
        assert.equal(insert.params[13], "[]", "completeness_errors");
    });

    it("keeps an unavailable source's item types, so the copy is unavailable too (#1331)", async () => {
        const { status } = await send({ method: "POST", path: `/designs/${DESIGN_ID}/duplicate` });

        assert.equal(status, 200);
        const insert = writeOf(INSERT_COPY);
        const copy = parsedDocument(insert.params[1]);
        const types = document => document.phases.flatMap(phase => phase.items.map(item => item.type));
        assert.deepEqual(types(copy), types(v2Document()));
        assert.ok(types(copy).includes("rankable-list"));
        assert.equal(insert.params[12], false, "complete");
        assert.ok(JSON.parse(insert.params[13]).some(error => error.code === "item-type-unavailable"));
    });

    it("gives the copy a title no other design of the teacher has, compared at the root", async () => {
        await send({ method: "POST", path: `/designs/${DESIGN_ID}/duplicate` });

        const titleCheck = writeOf(/WHERE creator = \$1\s+AND design ->> 'title' = \$2/u);
        assert.deepEqual(titleCheck.params, [OWNER_ID, "Reporting a colleague (copia)"]);
    });
});
