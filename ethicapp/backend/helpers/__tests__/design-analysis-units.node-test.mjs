import assert from "node:assert/strict";
import test from "node:test";

import { sha256Text } from "../analysis-input-hash.js";
import {
    explainDesignAnalysisUnits,
    findQuestionUnitByKey,
    NO_UNITS_REASONS,
    QUESTION_UNIT,
    selectDesignAnalysisUnits,
    selectQuestionUnits,
} from "../design-analysis-units.js";
import { upgradeDesignV1ToV2 } from "../../services/design-upgrade/upgrade-design-v1-to-v2.js";
import {
    designV2,
    itemKey,
    phaseKey,
    questionItem,
    rankableListItem,
} from "./design-v2-analysis-fixtures.mjs";

const TUTOR_ID = "argumentation-tutor-system";
const TUTOR = { externalServices: { enabledServiceIds: [" argumentation-tutor-system "] } };
const ids = units => units.map(unit => unit.id);

// ─── selectQuestionUnits ─────────────────────────────────────────────────────

test("selectQuestionUnits: non-empty questions of the phases, keyed by item, with their positions", () => {
    const design = designV2([
        { questions: ["Phase without the tutor."] },
        {
            ...TUTOR,
            questions: [
                "",
                "  Should Ana report it?  ",
                { q_text: "_Why_?", q_text_content_type: "text/markdown" },
            ],
        },
    ]);

    assert.deepEqual(selectQuestionUnits(design, { serviceIds: [TUTOR_ID] }), [
        {
            id:             itemKey(2, 2),
            phaseKey:       phaseKey(2),
            phaseNumber:    2,
            questionNumber: 2,
            text:           "Should Ana report it?",
            textHash:       sha256Text("Should Ana report it?"),
        },
        {
            id:             itemKey(2, 3),
            phaseKey:       phaseKey(2),
            phaseNumber:    2,
            questionNumber: 3,
            text:           "Why?",
            textHash:       sha256Text("Why?"),
        },
    ]);
});

test("selectQuestionUnits: reordering items or phases keeps each unit's id and hash (#1330)", () => {
    const first = { key: itemKey(1, 1), q_text: "Should Ana report it?" };
    const second = { key: itemKey(1, 2), q_text: "Should Ana tell her manager?" };
    const other = { ...TUTOR, key: phaseKey(9), questions: [{ key: itemKey(9, 1), q_text: "Other?" }] };
    const original = designV2([{ ...TUTOR, key: phaseKey(1), questions: [first, second] }, other]);
    const reordered = designV2([other, { ...TUTOR, key: phaseKey(1), questions: [second, first] }]);

    const byId = units => Object.fromEntries(units.map(({ id, phaseKey: key, textHash }) => [
        id, { phaseKey: key, textHash },
    ]));
    const before = selectQuestionUnits(original, { serviceIds: [TUTOR_ID] });
    const after = selectQuestionUnits(reordered, { serviceIds: [TUTOR_ID] });

    assert.deepEqual(byId(after), byId(before));
    assert.deepEqual(ids(after), [itemKey(9, 1), itemKey(1, 2), itemKey(1, 1)], "in the new design order");
    assert.deepEqual(after.map(unit => [unit.phaseNumber, unit.questionNumber]), [[1, 1], [2, 1], [2, 2]],
        "positions follow the items");
});

test("selectQuestionUnits: a changed text keeps the id and changes the hash", () => {
    const design = text => designV2([{ ...TUTOR, questions: [text] }]);
    const [before] = selectQuestionUnits(design("Should Ana report it?"), { serviceIds: [TUTOR_ID] });
    const [after] = selectQuestionUnits(design("Should Ana report it now?"), { serviceIds: [TUTOR_ID] });

    assert.equal(after.id, before.id);
    assert.notEqual(after.textHash, before.textHash);
});

test("selectQuestionUnits: only semantic differential items with a key are questions", () => {
    const design = designV2([{
        ...TUTOR,
        items: [
            rankableListItem(itemKey(1, 1)),
            questionItem("No key?", undefined),
            questionItem("Not a key?", "P1-Q3"),
            questionItem("Uppercase key?", "ABCDEF00-0000-4000-8000-000000000004"),
            questionItem("A key?", itemKey(1, 5)),
        ],
    }]);

    assert.deepEqual(selectQuestionUnits(design, { serviceIds: [TUTOR_ID] }).map(unit => [
        unit.id, unit.questionNumber,
    ]), [[itemKey(1, 5), 5]], "positions count every item");
});

test("selectQuestionUnits: v1 designs, malformed designs and no services select nothing", () => {
    const options = { serviceIds: [TUTOR_ID] };
    const v1 = {
        type:   "semantic_differential",
        phases: [{ ...TUTOR, questions: [{ q_text: "Should Ana report it?" }] }],
    };
    assert.deepEqual(selectQuestionUnits(v1, options), [], "designs are not upgraded on read");
    assert.deepEqual(selectQuestionUnits({ type: "ranking", phases: [{ ...TUTOR }] }, options), []);
    assert.deepEqual(selectQuestionUnits(null, options), []);
    assert.deepEqual(selectQuestionUnits({ schemaVersion: "ethicapp-design/v2" }, options), []);
    const malformed = designV2([{ ...TUTOR, questions: "not a list" }, null]);
    assert.deepEqual(selectQuestionUnits(malformed, options), []);

    const design = designV2([{ ...TUTOR, questions: ["Q"] }]);
    assert.deepEqual(selectQuestionUnits(design), []);
    assert.deepEqual(selectQuestionUnits(design, { serviceIds: [] }), []);
});

test("selectQuestionUnits: a phase without a valid key still has units, with no phase key", () => {
    const design = designV2([{ ...TUTOR, key: "phase-1", questions: ["Q"] }]);

    const [unit] = selectQuestionUnits(design, { serviceIds: [TUTOR_ID] });
    assert.equal(unit.id, itemKey(1, 1));
    assert.equal(unit.phaseKey, null);
});

test("selectQuestionUnits: an upgraded v1 design is keyed by the keys the upgrade gave its items", () => {
    const v1 = {
        type:     "semantic_differential",
        metainfo: { title: "Reporting", author: "A", institution: "I", creationDate: 1 },
        phases:   [{
            mode:               "individual",
            chat:               false,
            anonymous:          false,
            stdntAmount:        1,
            instructions:       "Answer.",
            prevPhasesResponse: [],
            externalServices:   { enabledServiceIds: [TUTOR_ID] },
            questions:          [{
                q_text:     "Should Ana report it?",
                ans_format: { l_pole: "Yes", r_pole: "No", values: 7, just_required: false },
            }],
        }],
    };
    const { document } = upgradeDesignV1ToV2(v1);

    const units = selectQuestionUnits(document, { serviceIds: [TUTOR_ID] });
    assert.deepEqual(units.map(unit => [unit.id, unit.phaseKey, unit.text]), [[
        document.phases[0].items[0].key,
        document.phases[0].key,
        "Should Ana report it?",
    ]]);
});

test("selectQuestionUnits: a phase is selected when it enables any of the services", () => {
    const design = designV2([
        { externalServices: { enabledServiceIds: ["other-service"] }, questions: ["Q1"] },
        { ...TUTOR, questions: ["Q2"] },
        { externalServices: { enabledServiceIds: ["unrelated"] }, questions: ["Q3"] },
    ]);

    assert.deepEqual(ids(selectQuestionUnits(design, { serviceIds: ["other-service"] })), [itemKey(1, 1)]);
    assert.deepEqual(
        ids(selectQuestionUnits(design, { serviceIds: new Set([TUTOR_ID, "other-service"]) })),
        [itemKey(1, 1), itemKey(2, 1)]
    );
});

test("the question unit", () => {
    assert.equal(QUESTION_UNIT, "question");
});

test("findQuestionUnitByKey: the unit of an item key, wherever the item sits (#1369)", () => {
    const design = designV2([
        { questions: ["No tutor here."] },
        { ...TUTOR, questions: [" ", "Should Ana report it?"] },
    ]);
    const find = key => findQuestionUnitByKey(design, key, { serviceIds: [TUTOR_ID] });

    assert.equal(find(itemKey(2, 2)).text, "Should Ana report it?");
    assert.equal(find(itemKey(2, 2)).id, itemKey(2, 2));
    assert.equal(find(itemKey(2, 2)).questionNumber, 2);
    assert.equal(find(itemKey(2, 1)), null, "an empty question");
    assert.equal(find(itemKey(1, 1)), null, "a phase without the tutor");
    assert.equal(find(itemKey(9, 9)), null, "an unknown key");
    assert.equal(find("p2-q2"), null, "a positional id is no key");
    assert.equal(find(null), null);
    assert.equal(findQuestionUnitByKey(null, itemKey(2, 2), { serviceIds: [TUTOR_ID] }), null);
    assert.equal(findQuestionUnitByKey(design, itemKey(2, 2)), null, "no services");

    const moved = designV2([
        { ...TUTOR, questions: [{ q_text: "Should Ana report it?", key: itemKey(2, 2) }] },
    ]);
    assert.equal(findQuestionUnitByKey(moved, itemKey(2, 2), { serviceIds: [TUTOR_ID] }).phaseNumber, 1,
        "the key follows the item");
});

// ─── contextItemKeys (#1369) ─────────────────────────────────────────────────

function contextPhase(contextItemKeys, questions) {
    return {
        externalServices: {
            enabledServiceIds: [TUTOR_ID],
            ...(contextItemKeys === undefined ? {} : { contextItemKeys }),
        },
        questions,
    };
}

test("selectQuestionUnits: without contextItemKeys every non-empty question of the phase is a unit", () => {
    const questions = ["First?", " ", "Third?"];
    for (const contextItemKeys of [undefined, [], null, "not a list"]) {
        const design = designV2([contextPhase(contextItemKeys, questions)]);
        assert.deepEqual(ids(selectQuestionUnits(design, { serviceIds: [TUTOR_ID] })),
            [itemKey(1, 1), itemKey(1, 3)], JSON.stringify(contextItemKeys));
    }
});

test("selectQuestionUnits: contextItemKeys selects the phase's units among its questions", () => {
    const design = designV2([
        contextPhase([itemKey(1, 3)], ["First?", "Second?", "Third?"]),
        contextPhase([itemKey(2, 1), itemKey(2, 2)], ["Fourth?", "Fifth?"]),
    ]);

    const units = selectQuestionUnits(design, { serviceIds: [TUTOR_ID] });
    assert.deepEqual(ids(units), [itemKey(1, 3), itemKey(2, 1), itemKey(2, 2)]);
    assert.deepEqual(units.map(unit => [unit.phaseNumber, unit.questionNumber]), [[1, 3], [2, 1], [2, 2]],
        "positions still count every item");
});

test("selectQuestionUnits: a selected item that is no question is no unit, and the phase does not fall back", () => {
    const rankable = "30000000-0000-4000-8000-000000000001";
    const design = designV2([{
        externalServices: {
            enabledServiceIds: [TUTOR_ID],
            contextItemKeys:   [itemKey(1, 1), rankable, itemKey(9, 9)],
        },
        items: [
            questionItem(" ", itemKey(1, 1)),
            rankableListItem(rankable),
            questionItem("Not selected?", itemKey(1, 3)),
        ],
    }]);

    assert.deepEqual(selectQuestionUnits(design, { serviceIds: [TUTOR_ID] }), []);
    assert.equal(findQuestionUnitByKey(design, itemKey(1, 3), { serviceIds: [TUTOR_ID] }), null,
        "an item left out of contextItemKeys is not found by key");
});

// ─── selectDesignAnalysisUnits ───────────────────────────────────────────────

function fakeRegistry({ consumers = {}, usable = null } = {}) {
    const calls = { consumers: [], usable: [] };
    return {
        calls,
        getDesignAnalysisConsumerIds(producerId, options) {
            calls.consumers.push({ producerId, ...options });
            return consumers[producerId] ?? [];
        },
        async usableServiceIds(serviceIds) {
            calls.usable.push(serviceIds);
            return usable === null ? serviceIds : serviceIds.filter(id => usable.includes(id));
        },
    };
}

const DESIGN = designV2([
    { externalServices: { enabledServiceIds: ["consumer-a"] }, questions: ["A?"] },
    { externalServices: { enabledServiceIds: ["consumer-b", "consumer-a"] }, questions: ["AB?"] },
    { externalServices: { enabledServiceIds: ["consumer-b"] }, questions: ["B?"] },
    { externalServices: { enabledServiceIds: ["other"] }, questions: ["Other?"] },
]);

test("selectDesignAnalysisUnits: the questions of phases that enable a usable consumer", async () => {
    const registry = fakeRegistry({ consumers: { producer: ["consumer-a", "consumer-b", "consumer-c"] } });

    const units = await selectDesignAnalysisUnits({ producerId: "producer", design: DESIGN }, { registry });

    assert.deepEqual(units.map(unit => unit.id), [itemKey(1, 1), itemKey(2, 1), itemKey(3, 1)]);
    assert.deepEqual(registry.calls.consumers, [{ producerId: "producer", unit: "question" }]);
    assert.deepEqual(registry.calls.usable, [["consumer-a", "consumer-b"]],
        "only the consumers the design enables are checked against the policy");
});

test("selectDesignAnalysisUnits: an unusable consumer's phases drop unless another consumer is usable", async () => {
    const registry = fakeRegistry({
        consumers: { producer: ["consumer-a", "consumer-b"] },
        usable:    ["consumer-b"],
    });

    const units = await selectDesignAnalysisUnits({ producerId: "producer", design: DESIGN }, { registry });

    assert.deepEqual(units.map(unit => unit.id), [itemKey(2, 1), itemKey(3, 1)]);
});

test("selectDesignAnalysisUnits: no consumer, no usable consumer or no question selects nothing", async () => {
    const select = (registry, design = DESIGN, unit) => selectDesignAnalysisUnits(
        { producerId: "producer", design, unit },
        { registry }
    );

    const none = fakeRegistry();
    assert.deepEqual(await select(none), []);
    assert.deepEqual(none.calls.usable, [], "the policy is not read without a consumer");

    const elsewhere = fakeRegistry({ consumers: { producer: ["consumer-z"] } });
    assert.deepEqual(await select(elsewhere), []);
    assert.deepEqual(elsewhere.calls.usable, [], "the policy is not read when no phase enables a consumer");

    assert.deepEqual(await select(fakeRegistry({ consumers: { producer: ["consumer-a"] }, usable: [] })), []);

    const ranking = fakeRegistry({ consumers: { producer: ["consumer-a"] } });
    assert.deepEqual(await select(ranking, { type: "ranking", phases: DESIGN.phases }), []);
    assert.deepEqual(await select(ranking, null), []);
    assert.deepEqual(await select(ranking, DESIGN, "phase"), [], "only question units exist");
    assert.deepEqual(ranking.calls.consumers, []);
});

// ─── explainDesignAnalysisUnits (#865) ───────────────────────────────────────

test("explainDesignAnalysisUnits: the units, the usable consumers and no reason", async () => {
    const registry = fakeRegistry({
        consumers: { producer: ["consumer-a", "consumer-b"] },
        usable:    ["consumer-b"],
    });

    const explained = await explainDesignAnalysisUnits(
        { producerId: "producer", design: DESIGN },
        { registry }
    );

    assert.deepEqual(explained.units.map(unit => unit.id), [itemKey(2, 1), itemKey(3, 1)]);
    assert.equal(explained.reason, null);
    assert.deepEqual(explained.consumerIds, ["consumer-b"]);
});

test("explainDesignAnalysisUnits: why nothing is selected", async () => {
    const explain = (registry, design = DESIGN, unit) => explainDesignAnalysisUnits(
        { producerId: "producer", design, unit },
        { registry }
    );
    const reasonOf = async (...args) => (await explain(...args)).reason;

    assert.equal(await reasonOf(fakeRegistry(), { type: "ranking", phases: DESIGN.phases }),
        NO_UNITS_REASONS.NOT_APPLICABLE);
    assert.equal(await reasonOf(fakeRegistry(), DESIGN, "phase"), NO_UNITS_REASONS.NOT_APPLICABLE);
    assert.equal(await reasonOf(fakeRegistry({ consumers: { producer: ["consumer-z"] } })),
        NO_UNITS_REASONS.NO_CONSUMER);
    assert.equal(
        await reasonOf(fakeRegistry({ consumers: { producer: ["consumer-a"] }, usable: [] })),
        NO_UNITS_REASONS.CONSUMERS_UNUSABLE,
        "a switched-off consumer selects nothing, and says so"
    );

    const emptyQuestions = designV2([
        { externalServices: { enabledServiceIds: ["consumer-a"] }, questions: [" "] },
    ]);
    const empty = await explain(fakeRegistry({ consumers: { producer: ["consumer-a"] } }), emptyQuestions);
    assert.deepEqual(empty, {
        units:       [],
        reason:      NO_UNITS_REASONS.NO_QUESTIONS,
        consumerIds: ["consumer-a"],
    });
});

// ─── Consumers that depend on the phase's configuration (#870) ───────────────

// A registry whose consumers need the analysis unless the phase's
// configuration of them says `{ needs: false }`.
function configurableRegistry(options) {
    const registry = fakeRegistry(options);
    registry.calls.needs = [];
    registry.consumerNeedsDesignAnalysis = (serviceId, args) => {
        registry.calls.needs.push({ serviceId, ...args });
        return args.configuration.needs !== false;
    };
    return registry;
}

function phaseOf(enabledServiceIds, configurations, text) {
    return { externalServices: { enabledServiceIds, configurations }, questions: [{ q_text: text }] };
}

test("selectQuestionUnits: `needs` drops the phases where no enabled service needs the units", () => {
    const design = designV2([
        phaseOf(["consumer-a"], { "consumer-a": { needs: false } }, "Not needed?"),
        phaseOf(["consumer-a"], {}, "Needed?"),
        phaseOf(["consumer-a", "consumer-b"], { "consumer-a": { needs: false } }, "B needs it?"),
    ]);
    const calls = [];
    const needs = ({ serviceId, configuration }) => {
        calls.push({ serviceId, configuration });
        return configuration.needs !== false;
    };

    assert.deepEqual(selectQuestionUnits(design, { serviceIds: ["consumer-a", "consumer-b"], needs })
        .map(unit => unit.id), [itemKey(2, 1), itemKey(3, 1)]);
    assert.deepEqual(calls[1], { serviceId: "consumer-a", configuration: {} },
        "a phase without a stored configuration passes {}");
    assert.deepEqual(selectQuestionUnits(design, { serviceIds: ["consumer-a"] }).map(unit => unit.id),
        [itemKey(1, 1), itemKey(2, 1), itemKey(3, 1)], "without `needs` every enabling phase is selected");
});

test("explainDesignAnalysisUnits: the registry says per phase whether a consumer needs the analysis", async () => {
    const design = designV2([
        phaseOf(["consumer-a"], { "consumer-a": { needs: false, other: 1 } }, "Not needed?"),
        phaseOf(["consumer-a"], { "consumer-a": { needs: true } }, "Needed?"),
    ]);
    const registry = configurableRegistry({ consumers: { producer: ["consumer-a"] } });

    const explained = await explainDesignAnalysisUnits({ producerId: "producer", design }, { registry });

    assert.deepEqual(explained.units.map(unit => unit.id), [itemKey(2, 1)]);
    assert.equal(explained.reason, null);
    assert.deepEqual(explained.consumerIds, ["consumer-a"]);
    assert.deepEqual(registry.calls.needs[0], {
        serviceId:     "consumer-a",
        producerId:    "producer",
        unit:          "question",
        configuration: { needs: false, other: 1 },
    });
});

test("explainDesignAnalysisUnits: not-needed when the consumers' phases have questions nobody needs", async () => {
    const design = designV2([phaseOf(["consumer-a"], { "consumer-a": { needs: false } }, "Not needed?")]);
    const registry = configurableRegistry({ consumers: { producer: ["consumer-a"] } });

    assert.deepEqual(await explainDesignAnalysisUnits({ producerId: "producer", design }, { registry }), {
        units:       [],
        reason:      NO_UNITS_REASONS.NOT_NEEDED,
        consumerIds: ["consumer-a"],
    });

    const emptyAndNotNeeded = designV2([phaseOf(["consumer-a"], { "consumer-a": { needs: false } }, " ")]);
    assert.equal((await explainDesignAnalysisUnits(
        { producerId: "producer", design: emptyAndNotNeeded }, { registry }
    )).reason, NO_UNITS_REASONS.NO_QUESTIONS, "no question at all is still no-questions");
});
