// The editor's actions on an ethicapp-design/v2 document (#1329, epic #1321):
// the builders, keys that stay when phases and items move or are deleted, new
// keys for copies, and previous phases named by key.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { newSemanticDifferentialDesign } from "../../../../../common/modules/design-templates/sd.template.js";
import {
    NEW_ITEM_TYPE,
    addItem,
    addPhase,
    canAddItem,
    canDuplicateItemAt,
    duplicateItemAt,
    duplicatePhaseAt,
    hasInvalidGroupSize,
    isPreviousPhaseSelected,
    keepEarlierPreviousPhases,
    moveItem,
    movePhase,
    previousPhaseChoices,
    removeItemAt,
    removePhaseAt,
    togglePreviousPhase,
    updatePhaseMode,
} from "../phase-edition-helpers.js";

const clone = value => JSON.parse(JSON.stringify(value));

const KEY = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

const PHASE_SETTINGS = [
    "anonymous",
    "chat",
    "externalServices",
    "grouping_algorithm",
    "instructions",
    "items",
    "key",
    "mode",
    "prevPhasesResponse",
    "stdntAmount",
];

// A design of three phases with two questions each.
function design() {
    const document = { schemaVersion: "ethicapp-design/v2", title: "Design", phases: [] };
    for (let index = 0; index < 3; index += 1) {
        const phase = addPhase(document);
        addItem(phase);
        addItem(phase);
    }
    return document;
}

function allKeys(document) {
    return document.phases.flatMap(phase => [phase.key, ...phase.items.map(item => item.key)]);
}

describe("the v2 builders (#1329)", () => {
    it("builds the create page's document: one phase with one question", () => {
        const document = newSemanticDifferentialDesign("A design");

        assert.deepEqual(Object.keys(document).sort(), ["phases", "schemaVersion", "title"]);
        assert.equal(document.schemaVersion, "ethicapp-design/v2");
        assert.equal(document.title, "A design");
        const [phase] = document.phases;
        assert.deepEqual(Object.keys(phase).sort(), PHASE_SETTINGS);
        assert.match(phase.key, KEY);
        assert.equal(phase.mode, "individual");
        assert.equal(phase.grouping_algorithm, null);
        assert.equal(phase.instructions, "");
        assert.deepEqual(phase.prevPhasesResponse, []);
        assert.deepEqual(phase.items[0], {
            key:              phase.items[0].key,
            type:             "semantic-differential",
            definitionSchema: "semantic-differential/v1",
            definition:       {
                q_text:                                "",
                l_pole:                                "",
                r_pole:                                "",
                points:                                7,
                just_required:                         true,
                justification_minimum_length_required: true,
                min_just_length:                       5,
            },
        });
        assert.match(phase.items[0].key, KEY);
        assert.notEqual(phase.items[0].key, phase.key);
    });

    it("never writes metainfo, a type, a valid flag or row fields", () => {
        const document = newSemanticDifferentialDesign(undefined);

        for (const field of ["metainfo", "type", "valid", "public", "caseId", "tags", "languageCode"]) {
            assert.equal(Object.hasOwn(document, field), false, field);
        }
        assert.equal(document.title, "");
    });

    it("adds a phase with every setting, a new key and no items", () => {
        const document = { phases: [] };

        const phase = addPhase(document);

        assert.equal(document.phases.length, 1);
        assert.deepEqual(Object.keys(phase).sort(), PHASE_SETTINGS);
        assert.match(phase.key, KEY);
        assert.deepEqual(phase.items, []);
        assert.equal(phase.stdntAmount, 3);
        assert.equal(Object.hasOwn(phase, "durationMinutes"), false, "no clock (#1107)");
    });

    it("adds a question without justification and a new key", () => {
        const phase = addPhase({ phases: [] });

        const item = addItem(phase);

        assert.match(item.key, KEY);
        assert.equal(item.type, "semantic-differential");
        assert.equal(item.definition.points, 7);
        assert.equal(item.definition.just_required, false);
        assert.equal(item.definition.justification_minimum_length_required, false);
        assert.equal(item.definition.min_just_length, 0);
    });

    it("gives every phase and item of a design a different key", () => {
        const keys = allKeys(design());

        assert.equal(new Set(keys).size, keys.length);
        assert.ok(keys.every(key => KEY.test(key)));
    });
});

describe("key stability (#1329)", () => {
    it("moving phases and items keeps every key", () => {
        const document = design();
        const before = new Set(allKeys(document));
        const [first, second] = document.phases;
        const [itemA, itemB] = second.items;

        movePhase(document, 0, 1);
        moveItem(document.phases[0], 0, 1);

        assert.deepEqual(new Set(allKeys(document)), before);
        assert.equal(document.phases[0], second);
        assert.equal(document.phases[1], first);
        assert.deepEqual(second.items, [itemB, itemA]);
    });

    it("deleting a phase or an item keeps the other keys", () => {
        const document = design();
        const [, second, third] = document.phases;
        const keptItem = third.items[1];
        const before = allKeys(document);

        const removedPhase = removePhaseAt(document, 0);
        const removedItem = removeItemAt(third, 0);

        assert.equal(removedPhase.key, before[0]);
        assert.deepEqual(document.phases, [second, third]);
        assert.deepEqual(third.items, [keptItem]);
        const removed = new Set([removedPhase.key, ...removedPhase.items.map(item => item.key),
            removedItem.key]);
        assert.deepEqual(allKeys(document), before.filter(key => !removed.has(key)));
        assert.equal(removePhaseAt(document, 7), null);
        assert.equal(removeItemAt(third, 7), null);
    });

    it("a copied phase gets new keys for itself and its items, and keeps its settings", () => {
        const document = design();
        const source = document.phases[1];
        source.mode = "team";
        source.grouping_algorithm = "random";
        source.durationMinutes = 20;
        source.prevPhasesResponse = [document.phases[0].key];
        source.externalServices.enabledServiceIds = ["svc"];
        source.externalServices.contextItemKeys = [source.items[1].key];

        const copy = duplicatePhaseAt(document, 1);

        assert.equal(document.phases[2], copy);
        assert.notEqual(copy.key, source.key);
        assert.deepEqual(copy.prevPhasesResponse, [document.phases[0].key]);
        assert.equal(copy.durationMinutes, 20);
        assert.equal(copy.grouping_algorithm, "random");
        copy.items.forEach((item, index) => {
            assert.notEqual(item.key, source.items[index].key);
            assert.deepEqual(item.definition, source.items[index].definition);
        });
        assert.deepEqual(copy.externalServices.contextItemKeys, [copy.items[1].key],
            "the copy's agents receive the copied item");
        const keys = allKeys(document);
        assert.equal(new Set(keys).size, keys.length);
        copy.items[0].definition.q_text = "Changed";
        assert.notEqual(source.items[0].definition.q_text, "Changed");
    });

    it("a copied item gets a new key and keeps its definition", () => {
        const phase = design().phases[0];
        phase.items[0].definition.q_text = "Question";

        const copy = duplicateItemAt(phase, 0);

        assert.equal(phase.items.length, 3);
        assert.equal(phase.items[1], copy);
        assert.notEqual(copy.key, phase.items[0].key);
        assert.equal(copy.definition.q_text, "Question");
        assert.equal(duplicateItemAt(phase, 9), null);
    });
});

// Epic #1364, decision J (#1397): a phase holds at most three semantic
// differentials and one rankable list, and the editor's actions refuse to go
// past a limit.
describe("items per phase by type (#1397)", () => {
    function rankableList() {
        return {
            key:              "66666666-6666-4666-8666-666666666666",
            type:             "rankable-list",
            definitionSchema: "rankable-list/v1",
            definition:       { elements: [] },
        };
    }

    it("adds semantic differentials up to three, then refuses and changes nothing", () => {
        const phase = addPhase({ phases: [] });
        assert.equal(NEW_ITEM_TYPE, "semantic-differential");
        for (let count = 0; count < 3; count += 1) {
            assert.equal(canAddItem(phase), true, `with ${count}`);
            assert.ok(addItem(phase));
        }
        const before = clone(phase);

        assert.equal(canAddItem(phase), false);
        assert.equal(addItem(phase), null);
        assert.deepEqual(phase, before, "no item and no context item added");
    });

    it("copies an item while its type has room, then refuses and changes nothing", () => {
        const phase = addPhase({ phases: [] });
        addItem(phase);
        addItem(phase);
        assert.equal(canDuplicateItemAt(phase, 0), true);
        assert.ok(duplicateItemAt(phase, 0));
        const before = clone(phase);

        assert.equal(canDuplicateItemAt(phase, 0), false);
        assert.equal(duplicateItemAt(phase, 0), null);
        assert.deepEqual(phase, before);
        assert.equal(canDuplicateItemAt(phase, 9), false, "no item at that index");
    });

    it("counts each type apart in a phase that mixes them", () => {
        const phase = addPhase({ phases: [] });
        phase.items.push(rankableList());
        addItem(phase);

        assert.equal(canDuplicateItemAt(phase, 0), false, "one rankable list per phase");
        assert.equal(duplicateItemAt(phase, 0), null);
        assert.equal(canDuplicateItemAt(phase, 1), true);
        assert.ok(duplicateItemAt(phase, 1));
        assert.ok(addItem(phase));
        assert.deepEqual(phase.items.map(item => item.type),
            ["rankable-list", "semantic-differential", "semantic-differential", "semantic-differential"]);
        assert.equal(canAddItem(phase), false);
    });

    it("refuses a phase already over the limit, as a converted design can be", () => {
        const phase = addPhase({ phases: [] });
        for (let count = 0; count < 3; count += 1) {
            addItem(phase);
        }
        phase.items.push(clone(phase.items[0]));

        assert.equal(addItem(phase), null);
        assert.equal(duplicateItemAt(phase, 3), null);
        assert.equal(phase.items.length, 4);
    });
});

describe("previous phases by key (#1329)", () => {
    it("offers the phases before the phase, numbered", () => {
        const document = design();
        const [first, second] = document.phases;

        assert.deepEqual(previousPhaseChoices(document, 0), []);
        assert.deepEqual(previousPhaseChoices(document, 2), [
            { key: first.key, number: 1 },
            { key: second.key, number: 2 },
        ]);
    });

    it("stores phase keys in the design's order", () => {
        const document = design();
        const [first, second, third] = document.phases;

        togglePreviousPhase(document, third, second.key);
        togglePreviousPhase(document, third, first.key);

        assert.deepEqual(third.prevPhasesResponse, [first.key, second.key]);
        assert.equal(isPreviousPhaseSelected(third, first.key), true);

        togglePreviousPhase(document, third, first.key);
        assert.deepEqual(third.prevPhasesResponse, [second.key]);
        assert.equal(isPreviousPhaseSelected(third, first.key), false);
    });

    it("deleting a phase removes its key from later phases and from nothing else", () => {
        const document = design();
        const [first, second, third] = document.phases;
        second.prevPhasesResponse = [first.key];
        third.prevPhasesResponse = [first.key, second.key];
        const thirdItems = clone(third.items);

        removePhaseAt(document, 0);

        assert.deepEqual(second.prevPhasesResponse, []);
        assert.deepEqual(third.prevPhasesResponse, [second.key]);
        assert.deepEqual(third.items, thirdItems);
    });

    it("moving a phase keeps only the phases that still come before each phase", () => {
        const document = design();
        const [first, second, third] = document.phases;
        second.prevPhasesResponse = [first.key];
        third.prevPhasesResponse = [first.key, second.key];

        movePhase(document, 0, 1);

        assert.deepEqual(document.phases, [second, first, third]);
        assert.deepEqual(second.prevPhasesResponse, [], "the first phase is now after it");
        assert.deepEqual(third.prevPhasesResponse, [second.key, first.key], "in the new order");
    });

    it("keeps valid previous phases untouched", () => {
        const document = design();
        const [first, second, third] = document.phases;
        const kept = [first.key, second.key];
        third.prevPhasesResponse = kept;

        keepEarlierPreviousPhases(document);

        assert.equal(third.prevPhasesResponse, kept);
    });
});

describe("phase modes (#1329)", () => {
    it("an individual phase keeps its settings and has no grouping algorithm", () => {
        const phase = {
            mode:               "individual",
            chat:               false,
            anonymous:          false,
            stdntAmount:        4,
            grouping_algorithm: "random",
            durationMinutes:    30,
        };

        updatePhaseMode(phase);

        assert.deepEqual(phase, {
            mode:               "individual",
            chat:               false,
            anonymous:          false,
            stdntAmount:        4,
            grouping_algorithm: null,
            durationMinutes:    30,
        });
    });

    it("a team phase keeps its grouping algorithm and gets a team size when it has none", () => {
        const phase = { mode: "team", chat: true, anonymous: true, stdntAmount: null,
            grouping_algorithm: "preserve" };

        updatePhaseMode(phase);

        assert.equal(phase.grouping_algorithm, "preserve");
        assert.equal(phase.stdntAmount, 3);
    });

    it("finds team phases whose group size the server would refuse", () => {
        assert.equal(hasInvalidGroupSize([{ mode: "team", stdntAmount: 2 }]), false);
        assert.equal(hasInvalidGroupSize([{ mode: "individual", stdntAmount: null }]), false);
        assert.equal(hasInvalidGroupSize([{ mode: "team", stdntAmount: null }]), true);
        assert.equal(hasInvalidGroupSize([{ mode: "team", stdntAmount: 2.5 }]), true);
        assert.equal(hasInvalidGroupSize(undefined), false);
    });
});
