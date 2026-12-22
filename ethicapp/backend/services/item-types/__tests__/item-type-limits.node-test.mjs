// The limits of items per phase by type (#1397, epic #1364, decision J),
// shared by the item type registry and the design editor.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
    ITEM_LIMITS_PER_PHASE,
    countItemsByType,
    fitsAnotherItemOfType,
    itemLimitPerPhase,
} from "../../../../common/modules/item-type-limits.js";

const SD = "semantic-differential";
const RL = "rankable-list";

function phaseOf(...types) {
    return { items: types.map(type => ({ type })) };
}

describe("item type limits per phase (#1397)", () => {
    it("allows three semantic differentials and one rankable list, and cannot be changed", () => {
        assert.deepEqual({ ...ITEM_LIMITS_PER_PHASE }, { [SD]: 3, [RL]: 1 });
        assert.ok(Object.isFrozen(ITEM_LIMITS_PER_PHASE));
        assert.equal(itemLimitPerPhase(SD), 3);
        assert.equal(itemLimitPerPhase(RL), 1);
    });

    it("has no limit for an unknown type, a non-string or an inherited property", () => {
        for (const type of ["open-question", "", undefined, null, 1, "toString", "__proto__"]) {
            assert.equal(itemLimitPerPhase(type), null, String(type));
        }
    });

    it("counts a phase's items by type, in the order each type first appears", () => {
        const counts = countItemsByType(phaseOf(RL, SD, SD, "open-question", SD));
        assert.deepEqual([...counts], [[RL, 1], [SD, 3], ["open-question", 1]]);
    });

    it("skips items without a type and reads a phase without items as empty", () => {
        const phase = { items: [{ type: SD }, {}, null, { type: 4 }] };
        assert.deepEqual([...countItemsByType(phase)], [[SD, 1]]);
        for (const empty of [{}, { items: null }, null, undefined]) {
            assert.equal(countItemsByType(empty).size, 0);
        }
    });

    it("fits another item while the phase holds fewer than the type's limit", () => {
        assert.equal(fitsAnotherItemOfType(phaseOf(), SD), true);
        assert.equal(fitsAnotherItemOfType(phaseOf(SD, SD), SD), true);
        assert.equal(fitsAnotherItemOfType(phaseOf(SD, SD, SD), SD), false);
        assert.equal(fitsAnotherItemOfType(phaseOf(SD, SD, SD, SD), SD), false, "over the limit");
        assert.equal(fitsAnotherItemOfType(phaseOf(SD, SD, SD), RL), true, "types count apart");
        assert.equal(fitsAnotherItemOfType(phaseOf(RL), RL), false);
        assert.equal(fitsAnotherItemOfType(phaseOf(RL), SD), true);
    });

    it("leaves a type without a limit to the registry's availability", () => {
        assert.equal(fitsAnotherItemOfType(phaseOf("open-question", "open-question"), "open-question"),
            true);
    });
});
