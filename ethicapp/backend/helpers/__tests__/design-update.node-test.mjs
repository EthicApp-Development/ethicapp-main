import assert from "node:assert/strict";
import test from "node:test";
import {
    DESIGN_HAS_ACTIVITY_SQL,
    LOCK_ACTIVITY_DESIGN_REVISION_SQL,
    LOCK_DESIGN_COLUMNS_SQL,
    SET_ACTIVITY_DESIGN_REVISION_SQL,
    UPDATE_DESIGN_SQL,
    carryRevisionMatches,
    changesCaseOrLanguage,
    designCaseLockedRefusal,
    designChangedRefusal,
    designNotFoundRefusal,
    designUpdateRefusal,
    parseExpectedContentRevision,
    saveDesignContent,
} from "../design-update.js";

const OWNER = 7;

test("designUpdateRefusal: the owner may update their design, whether or not activities use it", () => {
    assert.equal(designUpdateRefusal({ id: 1, creator: OWNER }, OWNER), null);
    assert.equal(designUpdateRefusal({ id: 1, creator: "7" }, OWNER), null,
        "ids compare as numbers");
});

test("designUpdateRefusal: 404 for a missing design, including singleSQL's empty row", () => {
    for (const existing of [undefined, null, {}]) {
        assert.deepEqual(designUpdateRefusal(existing, OWNER), designNotFoundRefusal(),
            JSON.stringify(existing));
    }
});

test("designUpdateRefusal: another teacher's design gets a missing design's 404 (#929)", () => {
    const missing = designUpdateRefusal({}, OWNER);

    assert.deepEqual(designUpdateRefusal({ id: 1, creator: 8 }, OWNER), missing);
    assert.deepEqual(designUpdateRefusal({ id: 1, creator: OWNER }, undefined), missing);
});

test("the content UPDATE reports whether it ran", () => {
    const sql = UPDATE_DESIGN_SQL.replace(/\s+/gu, " ");

    assert.match(sql, /WHERE id = \$3 RETURNING id, content_revision/u);
    assert.doesNotMatch(sql, /\blocked\b/u, "designs.locked is gone (V57)");
});

// Epic #1414 decision 9 (#1434): only a changed document raises the revision.
test("the content UPDATE raises the content revision only when the document differs", () => {
    const sql = UPDATE_DESIGN_SQL.replace(/\s+/gu, " ");

    assert.match(sql, /content_revision = content_revision \+ CASE WHEN design IS DISTINCT FROM \$1::jsonb THEN 1 ELSE 0 END/u);
});

test("carryRevisionMatches: the activity's revision, the design's and the one read must agree", () => {
    assert.equal(carryRevisionMatches({ content_revision: 3 }, { design_revision: 3 }, 3), true);
    assert.equal(carryRevisionMatches({ content_revision: "3" }, { design_revision: "3" }, 3), true,
        "as pg may return them");
    assert.equal(carryRevisionMatches({ content_revision: 4 }, { design_revision: 3 }, 3), false,
        "the design changed since the launch");
    assert.equal(carryRevisionMatches({ content_revision: 4 }, { design_revision: 4 }, 3), false,
        "the design changed since the carry read it");
    assert.equal(carryRevisionMatches({ content_revision: 1 }, { design_revision: null }, 1), false,
        "an activity launched before V60");
    assert.equal(carryRevisionMatches({ content_revision: 1 }, undefined, 1), false, "no activity");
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
function saveClient({
    stored = { case_id: 9, language_code: "es_CL", content_revision: 2 }, launched = false, updated = true,
    activity = { design_revision: 2 }, newRevision = 3,
} = {}) {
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
                return { rows: updated ? [{ id: values[2], content_revision: newRevision }] : [] };
            }
            if (sql === LOCK_ACTIVITY_DESIGN_REVISION_SQL) {
                return { rows: activity ? [activity] : [] };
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
const LOCK_ACTIVITY = normalize(LOCK_ACTIVITY_DESIGN_REVISION_SQL);
const SET_ACTIVITY = normalize(SET_ACTIVITY_DESIGN_REVISION_SQL);

test("saveDesignContent: the same case and language save without reading the activities", async () => {
    const { client, log, params } = saveClient({ launched: true });

    assert.deepEqual(await saveDesignContent(SAVE, { connect: async () => client }),
        { saved: true, contentRevision: 3 });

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
        { connect: async () => client }), { saved: true, contentRevision: 3 });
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

// Epic #1414 decision 9 (#1434): a carry saves only while the activity's
// revision is still the design's, both rows locked, the design first.
const CARRY = Object.freeze({ ...SAVE, carry: { sessionId: 12, expectedRevision: 2 } });

test("saveDesignContent: a carry locks the design, then the activity, and stores the new revision", async () => {
    const { client, log, params } = saveClient();

    assert.deepEqual(await saveDesignContent(CARRY, { connect: async () => client }),
        { saved: true, contentRevision: 3 });

    assert.deepEqual(log, ["BEGIN", LOCK, LOCK_ACTIVITY, UPDATE, SET_ACTIVITY, "COMMIT"]);
    assert.match(LOCK_ACTIVITY, /FOR UPDATE$/u);
    assert.deepEqual(params[2], [12, 4]);
    assert.deepEqual(params[4], [12, 4, 3]);
    assert.ok(client.released);
});

test("saveDesignContent: a carry whose revision no longer matches writes nothing", async () => {
    for (const [label, options, save] of [
        ["edited since the launch", { activity: { design_revision: 1 } }, CARRY],
        ["launched before V60", { activity: { design_revision: null } }, CARRY],
        ["edited since the carry read it", { stored: { case_id: 9, language_code: "es_CL", content_revision: 3 },
            activity: { design_revision: 3 } }, CARRY],
        ["no activity of the design", { activity: null }, CARRY],
    ]) {
        const { client, log } = saveClient(options);

        assert.deepEqual(await saveDesignContent(save, { connect: async () => client }),
            { saved: false, reason: "design-changed" }, label);
        assert.deepEqual(log, ["BEGIN", LOCK, LOCK_ACTIVITY, "ROLLBACK"], label);
        assert.ok(client.released, label);
    }
});

test("saveDesignContent: a manual save never reads or writes the activity's revision", async () => {
    const { client, log } = saveClient({ activity: { design_revision: 1 } });

    assert.deepEqual(await saveDesignContent(SAVE, { connect: async () => client }),
        { saved: true, contentRevision: 3 });
    assert.ok(!log.includes(LOCK_ACTIVITY) && !log.includes(SET_ACTIVITY));
});

// #1438: an editor's save names the content revision it loaded, and is
// written only while the locked row still has it.
test("saveDesignContent: a save with the current revision is written and answers the next one", async () => {
    const { client, log, params } = saveClient();

    assert.deepEqual(await saveDesignContent({ ...SAVE, expectedContentRevision: 2 },
        { connect: async () => client }), { saved: true, contentRevision: 3 });

    assert.deepEqual(log, ["BEGIN", LOCK, UPDATE, "COMMIT"]);
    assert.deepEqual(params[1], [4]);
    assert.ok(client.released);
});

test("saveDesignContent: a save with another revision writes nothing and answers the stored one", async () => {
    for (const expectedContentRevision of [1, 3]) {
        const { client, log } = saveClient({ launched: true });

        assert.deepEqual(await saveDesignContent({ ...SAVE, caseId: 10, expectedContentRevision },
            { connect: async () => client }),
        { saved: false, reason: "design-changed", contentRevision: 2 }, String(expectedContentRevision));

        // Checked on the locked row, before anything else is read or written.
        assert.deepEqual(log, ["BEGIN", LOCK, "ROLLBACK"], String(expectedContentRevision));
        assert.ok(client.released);
    }
});

test("saveDesignContent: a save without a revision is written whatever the row holds", async () => {
    const { client, log } = saveClient({
        stored: { case_id: 9, language_code: "es_CL", content_revision: 7 },
    });

    assert.deepEqual(await saveDesignContent(SAVE, { connect: async () => client }),
        { saved: true, contentRevision: 3 });
    assert.deepEqual(log, ["BEGIN", LOCK, UPDATE, "COMMIT"]);
});

test("saveDesignContent: a missing design with a revision is not found", async () => {
    const { client } = saveClient({ stored: null, updated: false });

    assert.deepEqual(await saveDesignContent({ ...SAVE, expectedContentRevision: 2 },
        { connect: async () => client }), { saved: false, reason: "not-found" });
});

test("parseExpectedContentRevision: left out, or a positive integer", () => {
    assert.deepEqual(parseExpectedContentRevision(undefined), { valid: true, revision: undefined });
    assert.deepEqual(parseExpectedContentRevision(1), { valid: true, revision: 1 });
    assert.deepEqual(parseExpectedContentRevision(42), { valid: true, revision: 42 });
    for (const value of [null, 0, -1, 1.5, "2", true, Number.MAX_SAFE_INTEGER + 2, {}, [], Number.NaN]) {
        assert.deepEqual(parseExpectedContentRevision(value), { valid: false, revision: undefined },
            String(value));
    }
});

test("designChangedRefusal: 409 DESIGN_CHANGED with the stored revision, in the request's language", () => {
    assert.deepEqual(designChangedRefusal("en-US", 5), {
        status: 409,
        body:   {
            error:           "The design changed since it was opened, possibly by a change carried "
                + "from an activity. Nothing was saved.",
            code:            "DESIGN_CHANGED",
            contentRevision: 5,
        },
    });
    for (const locale of ["es", "es-CL", "es_AR"]) {
        assert.match(designChangedRefusal(locale, 5).body.error, /^El diseño cambió/u, locale);
    }
    assert.match(designChangedRefusal(null, 5).body.error, /^The design changed/u);
});
