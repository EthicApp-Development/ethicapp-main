// The language the server answers in (helpers/request-locale.js): the
// canonical rule, the order of the sources, and the stored preferred_locale
// read through a fake pg pool.
import assert from "node:assert/strict";
import { after, beforeEach, describe, it } from "node:test";

import { installFakePgPool } from "../../controllers/__tests__/fake-pg-pool.mjs";
import {
    loadPreferredLocale,
    normalizeLocale,
    resolveLocale,
    resolveRequestLocale,
} from "../request-locale.js";

let storedLocale = "es_CL";
let failQuery = false;
const db = installFakePgPool(() => {
    if (failQuery) {
        throw new Error("connection refused");
    }
    return storedLocale === undefined ? [] : [{ preferred_locale: storedLocale }];
});

after(() => db.restore());

beforeEach(() => {
    db.reset();
    storedLocale = "es_CL";
    failQuery = false;
});

// The part of an Express request resolveRequestLocale reads.
function request({ session, acceptLanguage = [] } = {}) {
    return { session, acceptsLanguages: () => acceptLanguage };
}

describe("normalizeLocale", () => {
    it("gives es_CL only for Spanish", () => {
        for (const value of ["es", "es_CL", "es-AR", "ES-mx", " es "]) {
            assert.equal(normalizeLocale(value), "es_CL", value);
        }
        for (const value of ["en_US", "pt_BR", "fr", "esperanto", "", null, undefined]) {
            assert.equal(normalizeLocale(value), "en_US", String(value));
        }
    });
});

describe("resolveLocale", () => {
    it("takes preferred_locale, then Accept-Language, by the canonical rule", () => {
        const cases = [
            [{ preferredLocale: "es_CL", acceptedLanguages: ["en-US"] }, "es_CL"],
            [{ preferredLocale: "en_US", acceptedLanguages: ["es-CL"] }, "en_US"],
            [{ preferredLocale: "es-AR" }, "es_CL"],
            [{ preferredLocale: "pt_BR" }, "en_US"],
            [{ preferredLocale: null, acceptedLanguages: ["es-CL", "en"] }, "es_CL"],
            [{ preferredLocale: "", acceptedLanguages: ["*", "es"] }, "es_CL"],
            [{ preferredLocale: null, acceptedLanguages: ["fr", "es"] }, "en_US"],
            [{ preferredLocale: null, acceptedLanguages: [] }, "en_US"],
        ];

        for (const [input, expected] of cases) {
            assert.equal(resolveLocale(input), expected, JSON.stringify(input));
        }
    });

    it("puts the page's locale before the stored and browser ones", () => {
        const cases = [
            [{ requestedLocale: "es_CL", preferredLocale: "en_US", acceptedLanguages: ["en"] },
                "es_CL"],
            [{ requestedLocale: "en_US", preferredLocale: "es_CL", acceptedLanguages: ["es"] },
                "en_US"],
            [{ requestedLocale: "es", preferredLocale: "en_US" }, "es_CL"],
            [{ requestedLocale: "fr_FR", preferredLocale: "es_CL" }, "en_US"],
            [{ requestedLocale: "  ", preferredLocale: "es_CL" }, "es_CL"],
            [{ requestedLocale: null, acceptedLanguages: ["es-CL"] }, "es_CL"],
        ];

        for (const [input, expected] of cases) {
            assert.equal(resolveLocale(input), expected, JSON.stringify(input));
        }
    });
});

describe("loadPreferredLocale", () => {
    it("reads the user's preferred_locale by id", async () => {
        assert.equal(await loadPreferredLocale(7), "es_CL");
        assert.equal(db.queries.length, 1);
        assert.match(db.queries[0].sql, /SELECT preferred_locale FROM users WHERE id = \$1/u);
        assert.deepEqual(db.queries[0].params, [7]);
    });

    it("gives null for an unknown user and when the read fails", async () => {
        storedLocale = undefined;
        assert.equal(await loadPreferredLocale(7), null);

        failQuery = true;
        assert.equal(await loadPreferredLocale(7), null);
    });
});

describe("resolveRequestLocale", () => {
    it("prefers a signed-in user's stored locale to Accept-Language, whatever the role", async () => {
        for (const role of ["P", "A", "S"]) {
            storedLocale = "es_CL";
            assert.equal(await resolveRequestLocale(request({
                session: { uid: 7, role }, acceptLanguage: ["en-US"],
            })), "es_CL", role);

            storedLocale = "en_US";
            assert.equal(await resolveRequestLocale(request({
                session: { uid: 7, role }, acceptLanguage: ["es-CL"],
            })), "en_US", role);
        }
    });

    it("takes Accept-Language without a session, without a stored locale, or when it cannot be read", async () => {
        assert.equal(await resolveRequestLocale(request({ acceptLanguage: ["es-CL", "en"] })),
            "es_CL");
        assert.equal(await resolveRequestLocale(request({ session: {}, acceptLanguage: ["en"] })),
            "en_US");
        assert.equal(db.queries.length, 0, "no read without a signed-in user");

        storedLocale = null;
        assert.equal(await resolveRequestLocale(request({
            session: { uid: 7 }, acceptLanguage: ["es"],
        })), "es_CL");

        failQuery = true;
        assert.equal(await resolveRequestLocale(request({
            session: { uid: 7 }, acceptLanguage: ["es-AR"],
        })), "es_CL");
        assert.equal(await resolveRequestLocale(request({ session: { uid: 7 } })), "en_US");
    });

    it("takes a replacement reader", async () => {
        const read = [];
        const locale = await resolveRequestLocale(request({ session: { uid: 9 } }), {
            loadPreferredLocale: async (userId) => {
                read.push(userId);
                return "es-CL";
            },
        });
        assert.equal(locale, "es_CL");
        assert.deepEqual(read, [9]);
        assert.equal(db.queries.length, 0);
    });
});
