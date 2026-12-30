// PATCH /designs/:id answers the completeness it stores (#1559): `complete`
// and `completenessErrors`, the same values GET /designs/:id answers for the
// design after the save, so the React editor's problems follow each save. The
// change is additive: refusals answer as before. PostgreSQL is a fake pg pool
// that answers by matching the SQL and keeps what the save writes, so a GET
// after the PATCH reads it back.
import assert from "node:assert/strict";
import { after, beforeEach, describe, it } from "node:test";

import designsRouter from "../designs.js";
import {
    DESIGN_HAS_ACTIVITY_SQL,
    LOCK_DESIGN_COLUMNS_SQL,
    UPDATE_DESIGN_SQL,
} from "../../helpers/design-update.js";
import {
    PHASE_KEYS,
    completeDesignV2,
    incompleteDesignV2,
    individualPhase,
    semanticDifferentialItem,
} from "./design-v2-documents.mjs";
import { installFakePgPool, requestRouter } from "./fake-pg-pool.mjs";

const OWNER_ID = 7;
const OTHER_TEACHER_ID = 8;
const DESIGN_ID = 12;

// What the design's row holds: the last save writes into it.
let row = null;
let launched = false;

function initialRow() {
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
        content_revision:    4,
        in_use:              false,
    };
}

function rowsFor(sql, params = []) {
    if (sql === LOCK_DESIGN_COLUMNS_SQL) {
        return [{
            case_id:          row.case_id,
            language_code:    row.language_code,
            content_revision: row.content_revision,
        }];
    }
    if (sql === DESIGN_HAS_ACTIVITY_SQL) {
        return launched ? [{ launched: true }] : [];
    }
    if (sql === UPDATE_DESIGN_SQL) {
        // jsonb columns come back parsed.
        row = {
            ...row,
            design:              JSON.parse(params[0]),
            complete:            params[8],
            completeness_errors: JSON.parse(params[9]),
            content_revision:    row.content_revision + 1,
        };
        return [{ id: params[2], content_revision: row.content_revision }];
    }
    if (/^\s*SELECT\b[\s\S]*\bFROM designs\b[\s\S]*WHERE id = \$1\b/u.test(sql)
        && Number(params[0]) === DESIGN_ID) {
        return [{ ...row, in_use: launched }];
    }
    return [];
}

const db = installFakePgPool(rowsFor);

after(() => db.restore());

beforeEach(() => {
    db.reset();
    row = initialRow();
    launched = false;
});

function send(request, uid = OWNER_ID) {
    return requestRouter(designsRouter, {
        ...request,
        session: { uid, role: "P" },
        headers: { "Accept-Language": "en-US" },
    });
}

function patch(body, uid) {
    return send({ method: "PATCH", path: `/designs/${DESIGN_ID}`, body: { tagIds: [], ...body } }, uid);
}

async function storedCompleteness() {
    const { status, body } = await send({ path: `/designs/${DESIGN_ID}` });
    assert.equal(status, 200, JSON.stringify(body));
    return { complete: body.result.complete, completenessErrors: body.result.completenessErrors };
}

const SAVED_KEYS = [
    "caseInputs", "complete", "completenessErrors", "contentRevision", "message", "status", "warnings",
];

describe("PATCH /designs/:id answers the stored completeness (#1559)", () => {
    it("answers complete and no errors for a complete design, as GET then does", async () => {
        const { status, body } = await patch({ design: completeDesignV2({ title: "Renamed" }) });

        assert.equal(status, 200, JSON.stringify(body));
        assert.deepEqual(Object.keys(body).sort(), SAVED_KEYS);
        assert.equal(body.complete, true);
        assert.deepEqual(body.completenessErrors, []);
        assert.deepEqual(await storedCompleteness(),
            { complete: body.complete, completenessErrors: body.completenessErrors });
    });

    it("answers the errors of an incomplete design, with their phase and item keys", async () => {
        const design = completeDesignV2({
            phases: [individualPhase(PHASE_KEYS[0], {
                instructions: "",
                items:        [semanticDifferentialItem(undefined, { l_pole: "" })],
            })],
        });

        const { status, body } = await patch({ design, expectedContentRevision: 4 });

        assert.equal(status, 200, JSON.stringify(body));
        assert.equal(body.complete, false);
        assert.ok(body.completenessErrors.length >= 2, JSON.stringify(body.completenessErrors));
        assert.deepEqual(body.completenessErrors[0],
            { code: "empty-text", path: "/phases/0/instructions", phaseKey: PHASE_KEYS[0] });
        assert.ok(body.completenessErrors.some(error => error.path.startsWith("/phases/0/items/0/")
            && error.itemKey === design.phases[0].items[0].key));
        assert.deepEqual(await storedCompleteness(),
            { complete: body.complete, completenessErrors: body.completenessErrors });
    });

    it("answers the completeness of the document it just stored, not the one before", async () => {
        await patch({ design: incompleteDesignV2() });
        assert.equal((await storedCompleteness()).complete, false);

        const { body } = await patch({ design: completeDesignV2() });

        assert.equal(body.complete, true);
        assert.deepEqual(body.completenessErrors, []);
        assert.deepEqual(await storedCompleteness(), { complete: true, completenessErrors: [] });
    });

    it("answers it for a design that activities use, when the save keeps its case and language", async () => {
        launched = true;

        const { status, body } = await patch({ design: incompleteDesignV2(), languageCode: "es_CL" });

        assert.equal(status, 200, JSON.stringify(body));
        assert.equal(body.complete, false);
        assert.deepEqual(body.completenessErrors,
            [{ code: "empty-text", path: "/phases/0/instructions", phaseKey: PHASE_KEYS[0] }]);
    });
});

describe("PATCH /designs/:id refusals answer as before (#1559)", () => {
    it("409 DESIGN_CASE_LOCKED for a design in use whose language would change", async () => {
        launched = true;

        const { status, body } = await patch({ design: incompleteDesignV2(), languageCode: "en_US" });

        assert.equal(status, 409);
        assert.deepEqual(Object.keys(body).sort(), ["code", "message", "status"]);
        assert.equal(body.code, "DESIGN_CASE_LOCKED");
        assert.equal(db.queries.some(query => query.sql === UPDATE_DESIGN_SQL), false);
    });

    it("409 DESIGN_CHANGED for an older revision", async () => {
        const { status, body } = await patch({ design: incompleteDesignV2(), expectedContentRevision: 3 });

        assert.equal(status, 409);
        assert.deepEqual(Object.keys(body).sort(), ["code", "contentRevision", "error"]);
    });

    it("404 for another teacher's design", async () => {
        const { status, body } = await patch({ design: incompleteDesignV2() }, OTHER_TEACHER_ID);

        assert.equal(status, 404);
        assert.deepEqual(body, { status: "err", message: "Design not found" });
    });

    it("400 INVALID_DESIGN_DOCUMENT for a malformed document", async () => {
        const { status, body } = await patch({ design: { title: "Not v2" } });

        assert.equal(status, 400);
        assert.deepEqual(Object.keys(body).sort(), ["code", "errors", "message", "status"]);
        assert.equal(body.code, "INVALID_DESIGN_DOCUMENT");
    });
});
