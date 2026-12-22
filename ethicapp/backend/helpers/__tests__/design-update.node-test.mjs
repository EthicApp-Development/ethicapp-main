import assert from "node:assert/strict";
import test from "node:test";
import {
    DESIGN_HAS_ACTIVITY_SQL,
    LOCK_DESIGN_COLUMNS_SQL,
    UPDATE_DESIGN_SQL,
    changesCaseOrLanguage,
    designCaseLockedRefusal,
    designNotFoundRefusal,
    designUpdateRefusal,
    saveDesignContent,
} from "../design-update.js";

const OWNER = 7;

test("designUpdateRefusal: the owner may update an unlocked design", () => {
    assert.equal(designUpdateRefusal({ id: 1, creator: OWNER, locked: false }, OWNER), null);
    assert.equal(designUpdateRefusal({ id: 1, creator: "7", locked: null }, OWNER), null,
        "ids compare as numbers and a null lock is unlocked");
});

// Epic #1364, decision D (#1368): activities run their snapshots, so a
// launched design is saved like any other.
test("designUpdateRefusal: the owner may update a locked design", () => {
    assert.equal(designUpdateRefusal({ id: 1, creator: OWNER, locked: true }, OWNER), null);
});

test("designUpdateRefusal: 404 for a missing design, including singleSQL's empty row", () => {
    for (const existing of [undefined, null, {}]) {
        assert.deepEqual(designUpdateRefusal(existing, OWNER), designNotFoundRefusal(),
            JSON.stringify(existing));
    }
});

test("designUpdateRefusal: another teacher's design gets a missing design's 404 (#929)", () => {
    const missing = designUpdateRefusal({}, OWNER);

    assert.deepEqual(designUpdateRefusal({ id: 1, creator: 8, locked: true }, OWNER), missing,
        "ownership is checked before the lock");
    assert.deepEqual(designUpdateRefusal({ id: 1, creator: 8, locked: false }, OWNER), missing);
    const unlocked = { id: 1, creator: OWNER, locked: false };
    assert.deepEqual(designUpdateRefusal(unlocked, undefined), missing);
});

test("the content UPDATE ignores the lock and reports whether it ran", () => {
    const sql = UPDATE_DESIGN_SQL.replace(/\s+/gu, " ");

    assert.match(sql, /WHERE id = \$3 RETURNING id/u);
    assert.doesNotMatch(sql, /\blocked\b/u, "the update neither reads nor changes the lock");
});

// Review of wave 2 (epic #1364): activities read the design's case and
// language from its row, so a design with activities keeps them.
test("changesCaseOrLanguage: a different, added or cleared case, or another language", () => {
    const stored = { case_id: 9, language_code: "es_CL" };

    assert.equal(changesCaseOrLanguage(stored, { caseId: 9, languageCode: "es_CL" }), false);
    assert.equal(changesCaseOrLanguage(stored, { caseId: "9", languageCode: "es_CL" }), false,
        "ids compare as numbers");
    assert.equal(changesCaseOrLanguage(stored, { caseId: 10, languageCode: "es_CL" }), true);
    assert.equal(changesCaseOrLanguage(stored, { caseId: null, languageCode: "es_CL" }), true, "cleared");
    assert.equal(changesCaseOrLanguage(stored, { caseId: 9, languageCode: "en_US" }), true);
    assert.equal(changesCaseOrLanguage({ case_id: null, language_code: "en_US" },
        { caseId: null, languageCode: "en_US" }), false);
    assert.equal(changesCaseOrLanguage({ case_id: null, language_code: "en_US" },
        { caseId: 3, languageCode: "en_US" }), true, "added");
    assert.equal(changesCaseOrLanguage({ case_id: 9, language_code: null }, { caseId: 9, languageCode: "es_CL" }),
        false, "no stored language is the default one");
    assert.equal(changesCaseOrLanguage({ case_id: 9, language_code: null }, { caseId: 9, languageCode: "en_US" }),
        true);
});

test("designCaseLockedRefusal: a 409 with its own code, in the request's language", () => {
    const english = designCaseLockedRefusal("en-GB");
    assert.equal(english.status, 409);
    assert.equal(english.body.code, "DESIGN_CASE_LOCKED");
    assert.equal(english.body.status, "err");
    assert.match(english.body.message, /^This design has activities/u);
    assert.deepEqual(designCaseLockedRefusal(null), english, "English unless Spanish");

    for (const locale of ["es", "es-CL", "es_AR"]) {
        assert.match(designCaseLockedRefusal(locale).body.message, /^Este diseño tiene actividades/u, locale);
    }
});

const normalize = sql => sql.replace(/\s+/gu, " ").trim();

// A fake `pg` client: `stored` is the locked row (undefined for none),
// `launched` whether the design has an activity, `updated` whether the
// UPDATE returns a row.
function saveClient({ stored = { case_id: 9, language_code: "es_CL" }, launched = false, updated = true } = {}) {
    const log = [];
    const params = [];
    const client = {
        released: false,
        async query(sql, values = []) {
            log.push(normalize(sql));
            params.push(values);
            if (sql === LOCK_DESIGN_COLUMNS_SQL) {
                return { rows: stored ? [stored] : [] };
            }
            if (sql === DESIGN_HAS_ACTIVITY_SQL) {
                return { rows: [{ launched }] };
            }
            if (sql === UPDATE_DESIGN_SQL) {
                return { rows: updated ? [{ id: values[2] }] : [] };
            }
            return { rows: [] };
        },
        release() {
            client.released = true;
        },
    };
    return { client, log, params };
}

const SAVE = Object.freeze({
    designId:           4,
    document:           { schemaVersion: "ethicapp-design/v2", title: "Renamed", phases: [] },
    caseId:             9,
    visibility:         "private",
    isPublic:           false,
    licenseCode:        "CC-BY-SA-4.0",
    attributionText:    null,
    languageCode:       "es_CL",
    complete:           true,
    completenessErrors: [],
});

const LOCK = normalize(LOCK_DESIGN_COLUMNS_SQL);
const HAS_ACTIVITY = normalize(DESIGN_HAS_ACTIVITY_SQL);
const UPDATE = normalize(UPDATE_DESIGN_SQL);

test("saveDesignContent: the same case and language save without reading the activities", async () => {
    const { client, log, params } = saveClient({ launched: true });

    assert.deepEqual(await saveDesignContent(SAVE, { connect: async () => client }), { saved: true });

    assert.deepEqual(log, ["BEGIN", LOCK, UPDATE, "COMMIT"]);
    assert.match(LOCK, /FOR UPDATE$/u);
    assert.deepEqual(params[1], [4]);
    assert.deepEqual(params[2], [JSON.stringify(SAVE.document), 9, 4, "private", false, "CC-BY-SA-4.0", null,
        "es_CL", true, "[]"]);
    assert.ok(client.released);
});

test("saveDesignContent: a design with an activity keeps its case and language", async () => {
    for (const change of [{ caseId: 10 }, { caseId: null }, { languageCode: "en_US" }]) {
        const { client, log, params } = saveClient({ launched: true });

        assert.deepEqual(await saveDesignContent({ ...SAVE, ...change }, { connect: async () => client }),
            { saved: false, reason: "case-locked" }, JSON.stringify(change));

        // The activities are read after the row is locked, in a statement of their own.
        assert.deepEqual(log, ["BEGIN", LOCK, HAS_ACTIVITY, "ROLLBACK"], JSON.stringify(change));
        assert.deepEqual(params[2], [4]);
        assert.ok(client.released);
    }
});

test("saveDesignContent: a design without activities changes its case and language", async () => {
    const { client, log } = saveClient({ launched: false });

    assert.deepEqual(await saveDesignContent({ ...SAVE, caseId: null, languageCode: "en_US" },
        { connect: async () => client }), { saved: true });
    assert.deepEqual(log, ["BEGIN", LOCK, HAS_ACTIVITY, UPDATE, "COMMIT"]);
});

test("saveDesignContent: a missing design is not found, and a failure rolls back", async () => {
    const missing = saveClient({ stored: null, updated: false });
    assert.deepEqual(await saveDesignContent(SAVE, { connect: async () => missing.client }),
        { saved: false, reason: "not-found" });

    const failing = saveClient();
    const query = failing.client.query.bind(failing.client);
    failing.client.query = async (sql, values) => {
        if (sql === UPDATE_DESIGN_SQL) {
            throw new Error("update failed");
        }
        return query(sql, values);
    };
    await assert.rejects(saveDesignContent(SAVE, { connect: async () => failing.client }), /update failed/u);
    assert.equal(failing.log.at(-1), "ROLLBACK");
    assert.ok(failing.client.released);
});
