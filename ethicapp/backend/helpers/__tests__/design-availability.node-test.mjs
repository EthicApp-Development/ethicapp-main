// Design availability (#1331, epic #1321 decision D): a design is available
// when every item type it uses is available in the item type registry.
// Converted ranking designs hold rankable-list items, which are not.
/* global URL */
import assert from "node:assert/strict";
import fs from "node:fs";
import { describe, it } from "node:test";

import {
    ITEM_TYPE_NOT_AVAILABLE_CODE,
    isDesignAvailable,
    itemTypeNotAvailableRefusal,
    unavailableItemTypes,
} from "../design-availability.js";
import { validateDesign } from "../design-validation.js";
import {
    ITEM_KEYS,
    PHASE_KEYS,
    completeDesignV2,
    individualPhase,
    rankableListItem,
    rankingDesignV2,
} from "../../controllers/__tests__/design-v2-documents.mjs";

const RANKING_EXAMPLE = JSON.parse(fs.readFileSync(new URL(
    "../../../../canonical-schemas/design/examples/ethicapp-design-v2/valid/mixed-item-types.json",
    import.meta.url,
), "utf8"));

describe("isDesignAvailable (#1331)", () => {
    it("is true for a design whose items all have an available type", () => {
        assert.equal(isDesignAvailable(completeDesignV2()), true);
    });

    it("is false for a design with a rankable list", () => {
        const design = completeDesignV2({
            phases: [
                individualPhase(PHASE_KEYS[0]),
                individualPhase(PHASE_KEYS[1], { items: [rankableListItem()] }),
            ],
        });

        assert.equal(isDesignAvailable(design), false, "a rankable list beside a semantic differential");
        assert.equal(isDesignAvailable(rankingDesignV2()), false, "a converted ranking design");
        assert.equal(isDesignAvailable(RANKING_EXAMPLE), false, "the canonical mixed example");
    });

    it("is true for a design without items or without phases: it is only incomplete", () => {
        assert.equal(isDesignAvailable(completeDesignV2({ phases: [] })), true);
        assert.equal(isDesignAvailable(completeDesignV2({
            phases: [individualPhase(PHASE_KEYS[0], { items: [] })],
        })), true);
    });

    it("is false for an item without a type or with an unknown type", () => {
        for (const type of [undefined, "word-cloud"]) {
            const design = completeDesignV2({
                phases: [individualPhase(PHASE_KEYS[0], { items: [{ key: ITEM_KEYS[0], type }] })],
            });
            assert.equal(isDesignAvailable(design), false, String(type));
        }
    });

    it("is null for a document that is not v2", () => {
        for (const document of [null, undefined, "text", [], { type: "ranking", phases: [] }]) {
            assert.equal(isDesignAvailable(document), null, JSON.stringify(document));
        }
    });

    it("reads the registry it is given", () => {
        const registry = { isAvailable: type => type === "rankable-list" };
        const design = completeDesignV2({
            phases: [individualPhase(PHASE_KEYS[0], { items: [rankableListItem()] })],
        });

        assert.equal(isDesignAvailable(design, { registry }), true);
        assert.equal(isDesignAvailable(completeDesignV2(), { registry }), false);
    });
});

describe("a converted ranking design (#1331)", () => {
    it("has the right shape and is incomplete only because its type is not available", () => {
        const { shapeErrors, completenessErrors } = validateDesign(rankingDesignV2());

        assert.deepEqual(shapeErrors, []);
        assert.deepEqual(completenessErrors.map(error => error.code), ["item-type-unavailable"]);
    });
});

describe("unavailableItemTypes (#1331)", () => {
    it("lists each unavailable type once, in document order", () => {
        const design = completeDesignV2({
            phases: [
                individualPhase(PHASE_KEYS[0], {
                    items: [rankableListItem(ITEM_KEYS[0]), { key: ITEM_KEYS[1] }],
                }),
                individualPhase(PHASE_KEYS[1], { items: [rankableListItem()] }),
            ],
        });

        assert.deepEqual(unavailableItemTypes(design), ["rankable-list", null]);
        assert.deepEqual(unavailableItemTypes(completeDesignV2()), []);
        assert.equal(unavailableItemTypes({ phases: [] }), null);
    });

    it("does not build the default registry for a document that is not v2", () => {
        const registry = { isAvailable: () => assert.fail("the registry is not read") };

        assert.equal(unavailableItemTypes({ type: "ranking" }, { registry }), null);
    });
});

describe("itemTypeNotAvailableRefusal (#1331)", () => {
    it("answers 409 with its code and the unavailable types", () => {
        const refusal = itemTypeNotAvailableRefusal(["rankable-list"]);

        assert.equal(refusal.status, 409);
        assert.equal(refusal.body.code, ITEM_TYPE_NOT_AVAILABLE_CODE);
        assert.equal(refusal.body.code, "ITEM_TYPE_NOT_AVAILABLE");
        assert.deepEqual(refusal.body.itemTypes, ["rankable-list"]);
        assert.equal(typeof refusal.body.error, "string");
    });
});
