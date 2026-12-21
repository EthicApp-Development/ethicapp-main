import assert from "node:assert/strict";
import test from "node:test";
import {
    DESIGN_LOCKED_CODE,
    UPDATE_DESIGN_SQL,
    designLockedRefusal,
    designNotFoundRefusal,
    designUpdateRefusal,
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

test("designLockedRefusal: the design analyses' 409 DESIGN_LOCKED", () => {
    const refusal = designLockedRefusal();

    assert.equal(refusal.status, 409);
    assert.equal(refusal.body.code, DESIGN_LOCKED_CODE);
    assert.equal(refusal.body.status, "err");
    assert.doesNotMatch(refusal.body.message, /duplicate/iu);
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
