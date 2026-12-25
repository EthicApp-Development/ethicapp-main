// The design editor's save names the content revision it loaded (#1438):
// GET /designs/:id returns `contentRevision`, PATCH /designs/:id takes an
// optional `expectedContentRevision`, answers 409 DESIGN_CHANGED with the
// stored revision when the locked row has another, and answers the new
// revision when it saves. Without it the save behaves as before. PostgreSQL
// is a fake pg pool that answers by matching the SQL.
import assert from "node:assert/strict";
import { after, beforeEach, describe, it } from "node:test";

import designsRouter from "../designs.js";
import { LOCK_DESIGN_COLUMNS_SQL, UPDATE_DESIGN_SQL } from "../../helpers/design-update.js";
import { completeDesignV2 } from "./design-v2-documents.mjs";
import { installFakePgPool, requestRouter } from "./fake-pg-pool.mjs";

const OWNER_ID = 7;
const DESIGN_ID = 12;

let storedRevision = 4;

function ownRow() {
    return {
        id:                  DESIGN_ID,
        design_uuid:         "0b7c1f0e-5d4a-4c55-9a43-2f3b8f6f1a01",
        creator:             OWNER_ID,
        design:              completeDesignV2(),
        visibility:          "private",
        public:              false,
        archived:            false,
        case_id:             null,
        language_code:       "es_CL",
        license_code:        "CC-BY-SA-4.0",
        attribution_text:    null,
        created_at:          new Date("2026-12-01T12:00:00Z"),
        complete:            true,
        completeness_errors: [],
        content_revision:    storedRevision,
        in_use:              false,
    };
}

function rowsFor(sql, params = []) {
    if (sql === LOCK_DESIGN_COLUMNS_SQL) {
        return [{ case_id: null, language_code: "es_CL", content_revision: storedRevision }];
    }
    if (sql === UPDATE_DESIGN_SQL) {
        return [{ id: params[2], content_revision: storedRevision + 1 }];
    }
    if (/^\s*SELECT\b[\s\S]*\bFROM designs\b[\s\S]*WHERE id = \$1\b/u.test(sql)
        && Number(params[0]) === DESIGN_ID) {
        return [ownRow()];
    }
    return [];
}

const db = installFakePgPool(rowsFor);

after(() => db.restore());

beforeEach(() => {
    db.reset();
    storedRevision = 4;
});

function send(request) {
    return requestRouter(designsRouter, {
        ...request,
        session: { uid: OWNER_ID, role: "P" },
        headers: { "Accept-Language": "en-US" },
    });
}

function patch(body) {
    return send({ method: "PATCH", path: `/designs/${DESIGN_ID}`, body });
}

const wrote = sql => db.queries.some(query => query.sql === sql);
const wroteTags = () => db.queries.some(query => /\bdesigns_tags\b/u.test(query.sql));

describe("GET /designs/:id returns the content revision (#1438)", () => {
    it("adds contentRevision beside the row's fields", async () => {
        const { status, body } = await send({ path: `/designs/${DESIGN_ID}` });

        assert.equal(status, 200);
        assert.equal(body.result.contentRevision, 4);
        assert.equal(body.result.id, DESIGN_ID);
        assert.ok(db.queries.some(query => /\bcontent_revision\b/u.test(query.sql)
            && /\bFROM designs\b/u.test(query.sql)));
    });
});

describe("PATCH /designs/:id with expectedContentRevision (#1438)", () => {
    it("saves with the current revision and answers the next one", async () => {
        const { status, body } = await patch({
            design: completeDesignV2({ title: "Renamed" }), expectedContentRevision: 4, tagIds: [3],
        });

        assert.equal(status, 200, JSON.stringify(body));
        assert.equal(body.status, "ok");
        assert.equal(body.contentRevision, 5);
        assert.ok(wrote(UPDATE_DESIGN_SQL));
        assert.ok(wroteTags());
    });

    it("refuses an older revision with 409 DESIGN_CHANGED and writes nothing, the tags included",
        async () => {
            const { status, body } = await patch({
                design: completeDesignV2({ title: "Renamed" }), expectedContentRevision: 3, tagIds: [3],
            });

            assert.equal(status, 409);
            assert.deepEqual(Object.keys(body).sort(), ["code", "contentRevision", "error"]);
            assert.equal(body.code, "DESIGN_CHANGED");
            assert.equal(body.contentRevision, 4);
            assert.match(body.error, /^The design changed since it was opened/u);
            assert.equal(wrote(UPDATE_DESIGN_SQL), false);
            assert.equal(wroteTags(), false);
            assert.ok(db.queries.some(query => query.sql === "ROLLBACK"));
        });

    it("saves without a revision as before, whatever the stored one", async () => {
        storedRevision = 9;

        const { status, body } = await patch({ design: completeDesignV2({ title: "Renamed" }) });

        assert.equal(status, 200, JSON.stringify(body));
        assert.equal(body.contentRevision, 10);
        assert.ok(wrote(UPDATE_DESIGN_SQL));
    });

    it("refuses anything but a positive integer with 400, before anything is read", async () => {
        for (const expectedContentRevision of [null, 0, -2, 1.5, "4", true, {}]) {
            db.reset();

            const { status, body } = await patch({
                design: completeDesignV2(), expectedContentRevision,
            });

            assert.equal(status, 400, JSON.stringify(expectedContentRevision));
            assert.equal(body.status, "err");
            assert.equal(body.code, "INVALID_EXPECTED_CONTENT_REVISION");
            assert.deepEqual(db.queries, [], JSON.stringify(expectedContentRevision));
        }
    });

    it("words the 400 in the request's language", async () => {
        const spanish = await requestRouter(designsRouter, {
            method:  "PATCH",
            path:    `/designs/${DESIGN_ID}`,
            body:    { design: completeDesignV2(), expectedContentRevision: "4" },
            session: { uid: OWNER_ID, role: "P" },
            headers: { "Accept-Language": "es-CL" },
        });
        const english = await patch({ design: completeDesignV2(), expectedContentRevision: "4" });

        assert.equal(spanish.status, 400);
        assert.equal(spanish.body.message,
            "expectedContentRevision debe ser un número entero positivo.");
        assert.equal(english.body.message, "expectedContentRevision must be a positive integer.");
    });
});
