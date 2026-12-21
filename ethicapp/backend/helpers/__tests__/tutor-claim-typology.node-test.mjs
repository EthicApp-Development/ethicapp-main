import assert from "node:assert/strict";
import test from "node:test";

import { sha256Text } from "../analysis-input-hash.js";
import {
    findQuestionTypology,
    MAX_TUTOR_CLAIM_TYPES,
    toTutorClaimTypology,
    TYPOLOGY_ABSENT_REASONS,
} from "../tutor-claim-typology.js";
import { selectQuestionUnits } from "../design-analysis-units.js";
import { designV2, itemKey, phaseKey } from "./design-v2-analysis-fixtures.mjs";

const QUESTION_TEXT = "Should Sebastián tell his mother?";
const QUESTION = Object.freeze({
    id:       itemKey(2, 1),
    text:     QUESTION_TEXT,
    textHash: sha256Text(QUESTION_TEXT),
});

function claimType(number, extra = {}) {
    return {
        id:          `AF${number}`,
        label:       `Type ${number}`,
        description: `Description ${number}`,
        stance:      "in_favor",
        ...extra,
    };
}

function typologyDocument(typology = {}) {
    return {
        schemaVersion: "claim-typology/v1",
        kind:          "design_claim_typology",
        language:      "en_US",
        typologies:    [{
            questionId:       itemKey(2, 1),
            phaseId:          phaseKey(2),
            focalAction:      "tell his mother",
            questionTextHash: QUESTION.textHash,
            types:            [
                claimType(1, { exampleStatement: "I would tell her.", relatedEvidenceIds: ["EV2", "EV1"] }),
                claimType(2, { stance: "against", relatedEvidenceIds: ["EV1", "EV9"] }),
            ],
            ...typology,
        }],
    };
}

const INVENTORY = Object.freeze({
    schemaVersion: "evidence-inventory/v1",
    facts:         [
        { id: "EV1", statement: "His mother is ill." },
        { id: "EV2", statement: "He promised to help." },
        { id: "EV3", statement: "Not cited." },
    ],
});

test("findQuestionTypology: the question's typology when its hash matches the text", () => {
    const document = typologyDocument();

    assert.equal(findQuestionTypology(document, QUESTION).typology, document.typologies[0]);
    assert.equal(findQuestionTypology(document, QUESTION).reason, null);
});

test("findQuestionTypology: out of date, missing or foreign typologies give none", () => {
    const changed = { ...QUESTION, textHash: sha256Text("Another question?") };
    assert.deepEqual(findQuestionTypology(typologyDocument(), changed),
        { typology: null, reason: TYPOLOGY_ABSENT_REASONS.OUT_OF_DATE });
    assert.deepEqual(findQuestionTypology(typologyDocument({ questionTextHash: null }), QUESTION),
        { typology: null, reason: TYPOLOGY_ABSENT_REASONS.OUT_OF_DATE });
    assert.deepEqual(findQuestionTypology(typologyDocument(), { ...QUESTION, id: itemKey(2, 2) }),
        { typology: null, reason: TYPOLOGY_ABSENT_REASONS.NO_TYPOLOGY });
    for (const document of [null, {}, { schemaVersion: "mock-design-analysis/v1", typologies: [] }]) {
        assert.deepEqual(findQuestionTypology(document, QUESTION),
            { typology: null, reason: TYPOLOGY_ABSENT_REASONS.NO_ANALYSIS });
    }
});

// The tutor matches a question's typology by item key and text hash (#1330),
// so the typology follows its item when the design is reordered.
test("findQuestionTypology: a typology follows its item when the design is reordered", () => {
    const TUTOR = { externalServices: { enabledServiceIds: ["argumentation-tutor-system"] } };
    const other = "What should the school do?";
    const design = designV2([
        { questions: ["Warm-up."] },
        { ...TUTOR, questions: [QUESTION_TEXT, other] },
    ]);
    const reordered = structuredClone(design);
    reordered.phases.reverse();
    reordered.phases[0].items.reverse();
    const unitOf = (document, text) => selectQuestionUnits(document, {
        serviceIds: ["argumentation-tutor-system"],
    }).find(unit => unit.text === text);

    const moved = unitOf(reordered, QUESTION_TEXT);
    assert.deepEqual([moved.phaseNumber, moved.questionNumber], [1, 2]);
    assert.equal(moved.id, unitOf(design, QUESTION_TEXT).id);
    assert.deepEqual(findQuestionTypology(typologyDocument(), moved),
        { typology: typologyDocument().typologies[0], reason: null });
    assert.equal(findQuestionTypology(typologyDocument(), unitOf(reordered, other)).reason,
        TYPOLOGY_ABSENT_REASONS.NO_TYPOLOGY, "another item of the phase does not take it");
});

test("findQuestionTypology: an item whose text changed keeps its key and does not match", () => {
    const TUTOR = { externalServices: { enabledServiceIds: ["argumentation-tutor-system"] } };
    const edited = designV2([
        { questions: ["Warm-up."] },
        { ...TUTOR, questions: ["Should he tell his father?"] },
    ]);
    const [unit] = selectQuestionUnits(edited, { serviceIds: ["argumentation-tutor-system"] });

    assert.equal(unit.id, QUESTION.id);
    assert.deepEqual(findQuestionTypology(typologyDocument(), unit),
        { typology: null, reason: TYPOLOGY_ABSENT_REASONS.OUT_OF_DATE });
});

// A typology generated before #1330 names its question by position. No item
// key matches it, so the question has no typology until the analysis is
// generated again (the first save after the cutover, or an explicit
// generation), and the tutor runs in the basic mode meanwhile.
test("findQuestionTypology: a typology stored with a positional id matches no item", () => {
    const legacy = typologyDocument({ questionId: "p2-q1", phaseId: 2 });

    assert.deepEqual(findQuestionTypology(legacy, QUESTION),
        { typology: null, reason: TYPOLOGY_ABSENT_REASONS.NO_TYPOLOGY });
});

test("toTutorClaimTypology: maps claim-typology/v1 to tutor-claim-typology/v1 without relatedFacts", () => {
    const { typologies: [typology] } = typologyDocument();

    assert.deepEqual(toTutorClaimTypology(typology, INVENTORY), {
        schemaVersion: "tutor-claim-typology/v1",
        focalAction:   "tell his mother",
        types:         [
            {
                id:                 "AF1",
                label:              "Type 1",
                description:        "Description 1",
                stance:             "in_favor",
                exampleStatement:   "I would tell her.",
                relatedEvidenceIds: ["EV2", "EV1"],
            },
            // EV9 is no longer in the inventory.
            {
                id:                 "AF2",
                label:              "Type 2",
                description:        "Description 2",
                stance:             "against",
                relatedEvidenceIds: ["EV1"],
            },
        ],
    });
});

test("toTutorClaimTypology: sends only the keys tutor-claim-typology/v1 accepts", () => {
    const { typologies: [typology] } = typologyDocument();
    const mapped = toTutorClaimTypology(
        { ...typology, types: [claimType(1, { extra: "x" })] }, INVENTORY
    );

    assert.deepEqual(Object.keys(mapped).sort(), ["focalAction", "schemaVersion", "types"]);
    assert.deepEqual(Object.keys(mapped.types[0]).sort(),
        ["description", "id", "label", "stance"]);
});

test("toTutorClaimTypology: no cited facts without an inventory", () => {
    const { typologies: [typology] } = typologyDocument();

    const withoutInventory = toTutorClaimTypology(typology, null);
    assert.ok(withoutInventory.types.every(type => !Object.hasOwn(type, "relatedEvidenceIds")));
});

test("toTutorClaimTypology: keeps at most eight usable types, and needs a focal action", () => {
    const types = [
        { id: "AF0" },
        claimType(1, { stance: "maybe" }),
        ...Array.from({ length: 10 }, (_, index) => claimType(index + 1)),
        claimType(1),
    ];
    const mapped = toTutorClaimTypology({ focalAction: "act", types });

    assert.equal(mapped.types.length, MAX_TUTOR_CLAIM_TYPES);
    assert.deepEqual(mapped.types.map(type => type.id),
        ["AF1", "AF2", "AF3", "AF4", "AF5", "AF6", "AF7", "AF8"]);
    assert.equal(mapped.types[0].stance, "in_favor", "a type with an unknown stance is left out");
    assert.equal(toTutorClaimTypology({ focalAction: " ", types }), null);
    assert.equal(toTutorClaimTypology({ focalAction: "act", types: [{ id: "AF1" }] }), null);
});
