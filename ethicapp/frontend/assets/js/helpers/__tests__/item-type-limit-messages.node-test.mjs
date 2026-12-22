// What the design editor says about the limit of items per phase by type
// (#1397, epic #1364, decision J), in both locales.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { URL } from "node:url";

import { itemLimitReachedNote, tooManyItemsMessage } from "../item-type-limit-messages.js";

const LOCALES = Object.fromEntries(["es_CL", "en_US"].map(locale => [
    locale,
    JSON.parse(readFileSync(new URL(`../../../locales/${locale}.json`, import.meta.url), "utf8")),
]));

const MESSAGES = [
    tooManyItemsMessage({ type: "semantic-differential", limit: 3 }),
    tooManyItemsMessage({ type: "rankable-list", limit: 1 }),
    tooManyItemsMessage({ type: "open-question", limit: 1 }),
    itemLimitReachedNote("semantic-differential"),
    itemLimitReachedNote("rankable-list"),
];

describe("item limit messages (#1397)", () => {
    it("gives each type its own message, and others one that names only the limit", () => {
        assert.deepEqual(MESSAGES.map(message => message.key), [
            "design_error_too_many_semantic_differentials",
            "design_error_too_many_rankable_lists",
            "design_error_too_many_items_of_type",
            "design_item_limit_semantic_differential",
            "design_item_limit_reached",
        ]);
    });

    it("passes the error's limit, else the shared module's for its type", () => {
        assert.deepEqual(tooManyItemsMessage({ type: "semantic-differential", limit: 5 }).params, { limit: 5 });
        assert.deepEqual(tooManyItemsMessage({ type: "semantic-differential" }).params, { limit: 3 });
        assert.deepEqual(tooManyItemsMessage({ type: "rankable-list", limit: "2" }).params, { limit: 1 });
        assert.deepEqual(tooManyItemsMessage(undefined),
            { key: "design_error_too_many_items_of_type", params: { limit: null } });
    });

    it("notes the shared limit once a phase holds it, and nothing for a type without one", () => {
        assert.deepEqual(itemLimitReachedNote("semantic-differential"),
            { key: "design_item_limit_semantic_differential", params: { limit: 3 } });
        assert.deepEqual(itemLimitReachedNote("rankable-list").params, { limit: 1 });
        assert.equal(itemLimitReachedNote("open-question"), null);
        assert.equal(itemLimitReachedNote("toString"), null);
    });

    for (const [locale, translations] of Object.entries(LOCALES)) {
        it(`has every message in ${locale}, naming the limit, and says participants`, () => {
            for (const { key } of MESSAGES) {
                const text = translations[key];
                assert.equal(typeof text, "string", `${locale} ${key}`);
                assert.match(text, /\{\{limit\}\}/u, `${locale} ${key}`);
                assert.doesNotMatch(text, /student|estudiante|alumno/iu, `${locale} ${key}`);
            }
        });
    }

    it("names the type in each type's own messages", () => {
        assert.match(LOCALES.en_US.design_error_too_many_semantic_differentials, /semantic differential/u);
        assert.match(LOCALES.es_CL.design_error_too_many_semantic_differentials, /diferencial semántico/u);
        assert.match(LOCALES.en_US.design_error_too_many_rankable_lists, /ranking list/u);
        assert.match(LOCALES.es_CL.design_error_too_many_rankable_lists, /listas para ordenar/u);
        assert.match(LOCALES.en_US.design_item_limit_semantic_differential, /semantic differential/u);
        assert.match(LOCALES.es_CL.design_item_limit_semantic_differential, /diferencial semántico/u);
    });
});
