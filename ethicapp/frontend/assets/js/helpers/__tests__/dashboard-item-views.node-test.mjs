// The activity dashboard's view registry by item type (#1378, epic #1364):
// semantic differential is implemented, any other type gets the unavailable
// view, and a phase may mix types (decision J).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import {
    ITEM_VIEWS,
    UNAVAILABLE_ITEM_VIEW,
    itemAnswer,
    itemGroupFigures,
    itemGroupsFigures,
    itemView,
    phaseItems,
} from "../dashboard-item-views.js";

const readAsset = path => readFileSync(new URL(path, import.meta.url), "utf8");
const locale = name => JSON.parse(readAsset(`../../../locales/${name}.json`));
const FRAGMENT_ROOT = "../../../static/views/teacher/fragments";
const fragment = url => readAsset(`${FRAGMENT_ROOT}/${url.split("/").at(-1)}`);

const SD_DEFINITION = {
    q_text:                                "¿Es **justo** publicar\nlos datos?",
    q_text_content_type:                   "text/markdown",
    l_pole:                                "Nada justo",
    r_pole:                                "Muy justo",
    points:                                7,
    just_required:                         true,
    justification_minimum_length_required: false,
    min_just_length:                       0,
};

describe("itemView", () => {
    it("has a view for semantic differential and the unavailable view for any other type", () => {
        assert.deepEqual(Object.keys(ITEM_VIEWS), ["semantic-differential"]);
        assert.equal(itemView("semantic-differential").available, true);
        for (const type of ["rankable-list", "semantic_differential", "", null, undefined, "toString"]) {
            assert.equal(itemView(type), UNAVAILABLE_ITEM_VIEW, String(type));
        }
    });

    it("has a detail template for every view, and the unavailable one is translated", () => {
        const templates = [...Object.values(ITEM_VIEWS), UNAVAILABLE_ITEM_VIEW]
            .map(view => fragment(view.detailTemplate));
        assert.match(templates[0], /\$ctrl\.itemAnswers\(item\)/u);
        assert.match(templates.at(-1), /'dashboard_item_type_unavailable'/u);
        for (const name of ["es_CL", "en_US"]) {
            const catalog = locale(name);
            assert.equal(typeof catalog.dashboard_item_type_unavailable, "string");
            assert.equal(typeof catalog.dashboard_item_type_unavailable_short, "string");
        }
    });
});

describe("phaseItems", () => {
    it("numbers a mixed phase's items by position, each through its type's view", () => {
        const items = phaseItems({
            items: [
                { itemInstanceId: 21, itemKey: "b", itemType: "rankable-list", position: 1,
                    definition: { q_text: "Ordena", elements: [] } },
                { itemInstanceId: 20, itemKey: "a", itemType: "semantic-differential", position: 0,
                    definition: SD_DEFINITION },
                { itemInstanceId: "22", itemKey: "c", itemType: "semantic-differential", position: 2,
                    revision: 3,
                    definition: { ...SD_DEFINITION, q_text: "", q_text_content_type: undefined,
                        l_pole: "", points: 0, just_required: false } },
            ],
        });

        assert.deepEqual(items.map(item => [item.number, item.itemInstanceId, item.available]),
            [[1, 20, true], [2, 21, false], [3, 22, true]]);
        assert.deepEqual({ ...items[0], detailTemplate: undefined }, {
            number:         1,
            itemInstanceId: 20,
            itemKey:        "a",
            itemType:       "semantic-differential",
            available:      true,
            detailTemplate: undefined,
            text:           SD_DEFINITION.q_text,
            contentType:    "text/markdown",
            plainText:      "¿Es justo publicar los datos?",
            leftPole:       "Nada justo",
            rightPole:      "Muy justo",
            range:          7,
            justify:        true,
            revision:       1,
        });
        assert.equal(items[2].revision, 3, "a corrected item keeps its revision (#1423)");
        assert.equal(items[1].plainText, "", "an unavailable item shows no text");
        assert.equal(items[1].range, 0);
        assert.deepEqual([items[2].leftPole, items[2].range, items[2].justify], [null, 0, false]);
    });

    it("has no items for a descriptor without them, such as the legacy questions", () => {
        assert.deepEqual(phaseItems({ questions: [{ id: 1, q_text: "Old" }] }), []);
        assert.deepEqual(phaseItems(null), []);
    });
});

describe("answers and group figures", () => {
    const [sd, other] = phaseItems({ items: [
        { itemInstanceId: 20, itemType: "semantic-differential", position: 0, definition: SD_DEFINITION },
        { itemInstanceId: 21, itemType: "rankable-list", position: 1, definition: {} },
    ] });

    it("reads a semantic differential body's value and justification", () => {
        assert.deepEqual(itemAnswer(sd, { body: { value: 3, justification: "Porque" } }),
            { value: 3, comment: "Porque" });
        assert.deepEqual(itemAnswer(sd, { body: { value: 3 } }), { value: 3, comment: null });
        assert.deepEqual(itemAnswer(sd, { body: null, sel: 3, comment: "legacy" }),
            { value: null, comment: null }, "the legacy fields are not read");
        assert.deepEqual(itemAnswer(other, { body: { order: [1, 2] } }), { value: null, comment: null });
    });

    it("gives a semantic differential the mean and the coefficient of variation, others none", () => {
        assert.deepEqual(itemGroupFigures(sd, [2, 4, null]), { average: "3.00", cv: "0.33" });
        assert.deepEqual(itemGroupFigures(sd, [null, undefined]), { average: "-", cv: "-" });
        assert.equal(itemGroupFigures(other, [1, 2]), null);
    });

    it("gives each group's figures from the statistics module, by group id (#1525)", () => {
        const figures = itemGroupsFigures(sd, [
            { groupId: 7, members: [
                { participantId: 1, value: 2, comment: "Porque" },
                { participantId: 2, value: 4, comment: null },
            ] },
            { groupId: 8, members: [{ participantId: 3, value: null, comment: null }] },
            { groupId: 9, members: [] },
        ]);

        assert.deepEqual([...figures], [
            [7, { average: "3.00", cv: "0.33" }],
            [8, { average: "-", cv: "-" }],
            [9, { average: "-", cv: "-" }],
        ]);
        assert.equal(itemGroupsFigures(other, [{ groupId: 1, members: [] }]), null);
    });
});
