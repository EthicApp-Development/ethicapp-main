// Every design has a stable UUID, designs.design_uuid (V51, #1297, epic
// #1296). GET /designs returns it as `uuid` beside the document, which never
// carries it (#1326), so the editor saving the document back, or a duplicate
// copying its source's document, cannot give a design another design's UUID.
// A duplicate gets a fresh UUID from the column default because its insert
// does not name the column. PostgreSQL is a fake pg pool that answers by
// matching the SQL, so nothing here needs a database.
import assert from "node:assert/strict";
import { after, beforeEach, describe, it } from "node:test";

import designsRouter from "../designs.js";
import { installFakePgPool, requestRouter } from "./fake-pg-pool.mjs";

const OWNER_ID = 7;
const DESIGN_ID = 12;
const COPY_ID = 500;
const DESIGN_UUID = "0b7c1f0e-5d4a-4c55-9a43-2f3b8f6f1a01";
const STALE_UUID = "9f3e2d1c-0b0a-4f9e-8d7c-6b5a49382716";

let listRows = [];

function sourceRow() {
    return {
        id:               DESIGN_ID,
        design_uuid:      DESIGN_UUID,
        creator:          OWNER_ID,
        in_use:           false,
        archived:         false,
        design:           { schemaVersion: "ethicapp-design/v2", title: "Design", phases: [] },
        visibility:       "private",
        license_code:     "CC-BY-4.0",
        attribution_text: null,
        language_code:    "en_US",
        case_id:          null,
    };
}

function rowsFor(sql, params = []) {
    if (/\bFROM designs d\b[\s\S]*ORDER BY d\.id DESC/u.test(sql)) {
        return listRows;
    }
    if (/^\s*SELECT\b[\s\S]*\bFROM designs\b[\s\S]*WHERE (?:d\.)?id = \$1\b/u.test(sql)
        && Number(params[0]) === DESIGN_ID) {
        return [sourceRow()];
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
    listRows = [];
});

function send(request) {
    return requestRouter(designsRouter, { ...request, session: { uid: OWNER_ID, role: "P" } });
}

function designWrite(pattern) {
    const write = db.queries.find(query => pattern.test(query.sql));
    assert.ok(write, `expected a query matching ${pattern}`);
    return write;
}

function parsedDocument(value) {
    return typeof value === "string" ? JSON.parse(value) : value;
}

describe("GET /designs returns each design's UUID (#1297)", () => {
    it("reads designs.design_uuid", async () => {
        await send({ path: "/designs" });

        assert.match(db.queries[0].sql, /\bd\.design_uuid\b/u);
    });

    it("returns the column as `uuid`, whatever the stored document says", async () => {
        // A v1 document saved from the listed object before #1326 may carry
        // an `id` and a `uuid`; neither is the design's own.
        const stale = { id: 3, uuid: STALE_UUID, metainfo: { title: "Design" }, phases: [] };
        listRows = [{ ...sourceRow(), design: stale, tags: [], user_owned: true, created_at: null }];

        const { status, body } = await send({ path: "/designs" });

        assert.equal(status, 200);
        const [design] = body.result;
        assert.equal(design.id, DESIGN_ID);
        assert.equal(design.uuid, DESIGN_UUID);
        assert.deepEqual(design.design, stale, "the document comes back as stored");
    });
});

describe("POST /designs/:id/duplicate gives the copy its own UUID (#1297)", () => {
    it("inserts the copy without naming design_uuid, so the column default applies", async () => {
        const { status, body } = await send({ method: "POST", path: `/designs/${DESIGN_ID}/duplicate` });

        assert.equal(status, 200);
        assert.equal(body.id, COPY_ID);
        const insert = designWrite(/^\s*INSERT INTO designs\s*\(/u);
        assert.doesNotMatch(insert.sql, /design_uuid/u);
        assert.ok(!insert.params.includes(DESIGN_UUID), "the source's UUID is not a parameter");
    });

    it("stores the source's document with the copy's title, and nothing more (#1326)", async () => {
        await send({ method: "POST", path: `/designs/${DESIGN_ID}/duplicate` });

        const insert = designWrite(/^\s*INSERT INTO designs\s*\(/u);
        const document = parsedDocument(insert.params[1]);
        assert.deepEqual(Object.keys(document).sort(), ["phases", "schemaVersion", "title"]);
        assert.equal(document.title, "Design (copy)");
    });
});

describe("saving a design never writes its UUID (#1297, #1326)", () => {
    // The v2 document the editor sends: content only, no `id` or `uuid`.
    const sentDocument = {
        schemaVersion: "ethicapp-design/v2",
        title:         "Design",
        phases:        [],
    };

    it("POST /designs stores the sent document and leaves design_uuid to its default", async () => {
        const { status } = await send({
            method: "POST",
            path:   "/designs",
            body:   { design: sentDocument, visibility: "private" },
        });

        assert.equal(status, 200);
        const insert = designWrite(/^\s*INSERT INTO designs\s*\(/u);
        assert.doesNotMatch(insert.sql, /design_uuid/u);
        assert.deepEqual(parsedDocument(insert.params[1]), sentDocument);
    });

    it("PATCH /designs/:id stores the sent document and leaves the column alone", async () => {
        const { status } = await send({
            method: "PATCH",
            path:   `/designs/${DESIGN_ID}`,
            body:   { design: sentDocument, visibility: "private" },
        });

        assert.equal(status, 200);
        const update = designWrite(/^\s*UPDATE designs\s+SET design = \$1/u);
        assert.doesNotMatch(update.sql, /design_uuid/u);
        assert.deepEqual(parsedDocument(update.params[0]), sentDocument);
    });
});
