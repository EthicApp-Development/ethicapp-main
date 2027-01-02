// upgradeDesignV1ToV2 (#1324) over the canonical seeds, ranking designs and
// anonymized shapes of the invalid designs the takeout live check found.
// Documents are validated as a save validates them (reference-checks.mjs):
// the default shape validation (the design v2 schema and the item type
// registry) plus the key rules of design validation on save (#1325).
/* global URL, structuredClone */
import assert from "node:assert/strict";
import fs from "node:fs";
import { describe, it } from "node:test";

import {
    UNSUPPORTED_SCHEMA_VERSION_CODE,
    UPGRADE_WARNING_CODES as CODES,
    upgradeDesignV1ToV2,
} from "../upgrade-design-v1-to-v2.js";
import { counterKeys, referenceErrors, validateWithReferences } from "./reference-checks.mjs";
import { validateDesign } from "../../../helpers/design-validation.js";

const FIXTURES = new URL("./fixtures/", import.meta.url);
const FIXTURE_NAMES = fs.readdirSync(FIXTURES).filter(name => name.endsWith(".json")).sort();
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

function fixture(name) {
    return JSON.parse(fs.readFileSync(new URL(name, FIXTURES), "utf8"));
}

function upgrade(name, options = {}) {
    return upgradeDesignV1ToV2(fixture(name), {
        newKey:   counterKeys(),
        validate: validateWithReferences,
        ...options,
    });
}

function key(count) {
    return `00000000-0000-4000-8000-${String(count).padStart(12, "0")}`;
}

function warningsOf(result) {
    return result.warnings.map(({ code, path }) => `${code} ${path}`);
}

const TEAM_SETTINGS = ["chat", "anonymous", "stdntAmount", "grouping_algorithm"];

// The warnings without those for the team settings the v1 editor deletes from
// individual phases, which a test of its own covers.
function warningsBesidesTeamDefaults(result) {
    return warningsOf({
        warnings: result.warnings.filter(({ code, path }) => !(
            code === CODES.FIELD_DEFAULTED
            && TEAM_SETTINGS.some(setting => path.endsWith(`/${setting}`))
        )),
    });
}

function deepFreeze(value) {
    if (value !== null && typeof value === "object") {
        Object.values(value).forEach(deepFreeze);
        Object.freeze(value);
    }
    return value;
}

// Every key in order of appearance, replaced by its position, so that two
// conversions with random keys can be compared.
function withNumberedKeys(document) {
    const numbers = new Map();
    return JSON.parse(JSON.stringify(document), (_field, value) => {
        if (typeof value === "string" && UUID_V4.test(value)) {
            if (!numbers.has(value)) {
                numbers.set(value, `key-${numbers.size + 1}`);
            }
            return numbers.get(value);
        }
        return value;
    });
}

function collectKeys(document) {
    const keys = [];
    for (const phase of document.phases) {
        keys.push(phase.key);
        for (const item of phase.items) {
            keys.push(item.key, ...(item.definition.elements ?? []).map(element => element.key));
        }
    }
    return keys;
}

describe("upgradeDesignV1ToV2 over every fixture", () => {
    for (const name of FIXTURE_NAMES) {
        it(`${name} converts to a document valid in shape`, () => {
            const result = upgrade(name);
            assert.deepEqual(result.errors, []);
            assert.equal(result.document.schemaVersion, "ethicapp-design/v2");
            for (const warning of result.warnings) {
                assert.ok(Object.values(CODES).includes(warning.code), warning.code);
                assert.match(warning.path, /^(\/[^/]+)+$/u);
                assert.equal(typeof warning.detail, "object");
            }
        });

        it(`${name} gives the same output for the same input, apart from keys`, () => {
            const first = upgradeDesignV1ToV2(fixture(name));
            const second = upgradeDesignV1ToV2(fixture(name));
            for (const generated of collectKeys(first.document)) {
                assert.match(generated, UUID_V4);
            }
            assert.notDeepEqual(collectKeys(first.document), collectKeys(second.document));
            assert.deepEqual(withNumberedKeys(first.document), withNumberedKeys(second.document));
            assert.deepEqual(first.warnings, second.warnings);
        });

        it(`${name} is fully deterministic with an injected key generator`, () => {
            assert.deepEqual(upgrade(name), upgrade(name));
        });

        it(`${name} is not changed, and the output shares nothing with it`, () => {
            // Any write to a frozen input throws in a module.
            const frozen = deepFreeze(fixture(name));
            upgradeDesignV1ToV2(frozen, { newKey: counterKeys() });
            assert.deepEqual(frozen, fixture(name));

            const input = fixture(name);
            const { document, warnings } = upgradeDesignV1ToV2(input, { newKey: counterKeys() });
            const scrub = value => {
                if (value !== null && typeof value === "object") {
                    Object.values(value).forEach(scrub);
                    for (const field of Object.keys(value)) {
                        value[field] = Array.isArray(value) ? null : "changed";
                    }
                }
            };
            scrub(document);
            scrub(warnings);
            assert.deepEqual(input, fixture(name));
        });

        it(`${name} keeps no field of metainfo but the title and no row field`, () => {
            const { document } = upgrade(name);
            assert.deepEqual(
                Object.keys(document).filter(field => !["title", "description"].includes(field)),
                ["schemaVersion", "phases"],
            );
            const text = JSON.stringify(document);
            assert.doesNotMatch(text, /@/u);
            assert.doesNotMatch(text, /Example (Teacher|Author)|Seed Teacher/u);
        });

        it(`${name} leaves hasInstructions out, so every phase keeps its instructions (#1491)`, () => {
            const { document } = upgrade(name);
            for (const phase of document.phases) {
                assert.equal(Object.hasOwn(phase, "hasInstructions"), false);
            }
        });
    }
});

describe("canonical seeds", () => {
    it("convert without warnings, with the title from metainfo", () => {
        for (const name of FIXTURE_NAMES.filter(fixtureName => fixtureName.startsWith("seed-"))) {
            const result = upgrade(name);
            assert.deepEqual(result.warnings, [], name);
            assert.equal(result.document.title, fixture(name).metainfo.title);
        }
    });

    it("generate every phase key first, then the items' keys phase by phase", () => {
        const { document } = upgrade("seed-five-phases.json");
        assert.deepEqual(document.phases.map(phase => phase.key), [1, 2, 3, 4, 5].map(key));
        assert.deepEqual(
            document.phases.map(phase => phase.items.map(item => item.key)),
            [[key(6)], [key(7)], [key(8)], [key(9)], [key(10)]],
        );
    });

    it("turn phase numbers, counted from 1, into phase keys", () => {
        // The fourth phase shows the responses of phase 3.
        const { document } = upgrade("seed-five-phases.json");
        assert.deepEqual(document.phases[3].prevPhasesResponse, [document.phases[2].key]);
    });

    it("convert a question into a semantic-differential/v1 item", () => {
        const { document } = upgrade("seed-one-phase-ai.json");
        const [phase] = document.phases;
        assert.deepEqual(phase.items, [{
            key:              key(2),
            type:             "semantic-differential",
            definitionSchema: "semantic-differential/v1",
            definition:       {
                q_text: fixture("seed-one-phase-ai.json").phases[0].questions[0].q_text,
                l_pole: "Lo ayudo a contestar el examen",
                r_pole: "No lo ayudo a contestar el examen",
                points: 4,

                just_required:                         true,
                justification_minimum_length_required: true,
                min_just_length:                       10,
            },
        }]);
        assert.deepEqual(phase.externalServices, {
            enabledServiceIds: ["mock-ai-response-review"],
            configurations:    {},
            contextItemKeys:   [key(2)],
        });
        // A missing content type means text/plain, in v1 as in v2.
        assert.equal("instructionsContentType" in phase, false);
    });
});

describe("ranking designs", () => {
    it("convert each phase's roles into one rankable-list/v1 item", () => {
        const { document } = upgrade("ranking-phase-roles.json");
        assert.deepEqual(document.phases[0].items, [{
            key:              key(3),
            type:             "rankable-list",
            definitionSchema: "rankable-list/v1",
            definition:       {
                q_text:   "",
                elements: [
                    {
                        key:             key(4),
                        name:            "The patient",
                        just_required:   true,
                        justify_order:   false,
                        min_just_length: 10,
                    },
                    {
                        key:             key(5),
                        name:            "The family",
                        just_required:   true,
                        justify_order:   true,
                        min_just_length: 0,
                    },
                    {
                        key:             key(6),
                        name:            "The hospital",
                        just_required:   false,
                        justify_order:   false,
                        min_just_length: 5,
                    },
                    {
                        key:             key(7),
                        name:            "The insurer",
                        just_required:   false,
                        justify_order:   false,
                        min_just_length: 5,
                    },
                ],
            },
        }]);
        assert.deepEqual(document.phases[0].externalServices.contextItemKeys, [key(3)]);
        assert.deepEqual(document.phases[1].prevPhasesResponse, [key(1)]);
        assert.equal(document.phases[0].durationMinutes, 15);
        assert.equal(document.phases[0].instructionsContentType, "text/markdown");
    });

    it("record the ignored justification flags, and make the phase question the prompt", () => {
        const result = upgrade("ranking-phase-roles.json");
        assert.deepEqual(result.warnings.slice(4), [
            {
                code:   CODES.RANKING_JUSTIFICATION_IGNORED,
                path:   "/phases/0/roles/3/justification_required",
                detail: { value: true, kept: false },
            },
            {
                code:   CODES.RANKING_JUSTIFICATION_IGNORED,
                path:   "/phases/0/roles/3/justification_minimum_length_required",
                detail: { value: true, kept: false },
            },
            {
                code:   CODES.FIELD_DEFAULTED,
                path:   "/phases/1/instructions",
                detail: { value: "" },
            },
            {
                code:   CODES.FIELD_DROPPED,
                path:   "/phases/1/randomize_item_order",
                detail: { value: true, reason: "never applied at runtime" },
            },
        ]);
        const [phase] = result.document.phases.slice(1);
        assert.equal(phase.instructions, "");
        assert.equal(phase.items[0].definition.q_text, "Agree on one order as a team.");
        assert.equal("q_text_content_type" in phase.items[0].definition, false);
    });

    it("keep the content type of a ranking phase's question in the prompt", () => {
        const input = fixture("ranking-root-roles.json");
        input.phases[0].q_text_content_type = "text/markdown";
        const result = upgradeDesignV1ToV2(input, {
            newKey:   counterKeys(),
            validate: validateWithReferences,
        });
        assert.deepEqual(result.errors, []);
        const { definition } = result.document.phases[0].items[0];
        assert.deepEqual(
            [definition.q_text, definition.q_text_content_type],
            ["Rank the options.", "text/markdown"],
        );
    });

    it("take the design-level roles for a phase that has none", () => {
        const result = upgrade("ranking-root-roles.json");
        assert.deepEqual(result.document.phases[0].items[0].definition.elements, [
            {
                key:             key(3),
                name:            "First option",
                just_required:   false,
                justify_order:   false,
                min_just_length: 0,
            },
            {
                key:             key(4),
                name:            "Second option",
                just_required:   true,
                justify_order:   false,
                min_just_length: 8,
            },
        ]);
        assert.equal(result.document.phases[0].items[0].definition.q_text, "Rank the options.");
        assert.deepEqual(warningsBesidesTeamDefaults(result), [
            `${CODES.FIELD_DEFAULTED} /phases/0/instructions`,
            `${CODES.RANKING_ROLES_FROM_ROOT} /phases/0/roles`,
        ]);
    });

    it("give a phase without roles an empty list, and read roles as the runtime does", () => {
        const result = upgrade("invalid-missing-roles.json");
        assert.deepEqual(result.document.phases[0].items[0].definition, { elements: [] });
        assert.deepEqual(result.document.phases[1].items[0].definition.elements, [{
            key:             key(5),
            name:            "Only option",
            just_required:   true,
            justify_order:   false,
            min_just_length: 12,
        }]);
        assert.deepEqual(warningsBesidesTeamDefaults(result), [
            `${CODES.RANKING_ROLES_MISSING} /phases/0/roles`,
            `${CODES.RANKING_ROLE_TYPE_UNKNOWN} /phases/1/roles/0/type`,
            `${CODES.FIELD_REPAIRED} /phases/1/roles/0/wc`,
            `${CODES.ITEM_DROPPED} /phases/1/roles/1`,
        ]);
    });
});

describe("repairs", () => {
    it("set grouping algorithms outside the enum, and other invalid settings, to defaults", () => {
        const result = upgrade("invalid-grouping-algorithm.json");
        const phases = result.document.phases;
        // "preserve" is carried over unchanged; whether an earlier phase has
        // groups to keep is a rule of design validation (#1325).
        assert.deepEqual(
            phases.map(phase => phase.grouping_algorithm),
            ["random", "preserve", null, null],
        );
        assert.deepEqual(phases.map(phase => phase.mode), ["team", "team", "team", "individual"]);
        // "yes" reads as true, as PostgreSQL read it at runtime.
        assert.deepEqual(
            [phases[2].chat, phases[2].anonymous, phases[2].stdntAmount],
            [true, false, 1],
        );
        assert.deepEqual(result.warnings, [
            {
                code:   CODES.FIELD_REPAIRED,
                path:   "/phases/2/chat",
                detail: { value: "yes", replacement: true },
            },
            {
                code:   CODES.FIELD_DEFAULTED,
                path:   "/phases/2/anonymous",
                detail: { value: false },
            },
            {
                code:   CODES.FIELD_REPAIRED,
                path:   "/phases/2/stdntAmount",
                detail: { value: 0, replacement: 1 },
            },
            {
                code:   CODES.FIELD_REPAIRED,
                path:   "/phases/2/grouping_algorithm",
                detail: { value: 2, replacement: null },
            },
            {
                code:   CODES.FIELD_REPAIRED,
                path:   "/phases/3/mode",
                detail: { value: "plenary", replacement: "individual" },
            },
            ...[["chat", false], ["anonymous", false], ["stdntAmount", 1], ["grouping_algorithm", null]]
                .map(([setting, value]) => ({
                    code:   CODES.FIELD_DEFAULTED,
                    path:   `/phases/3/${setting}`,
                    detail: { value },
                })),
        ]);
    });

    it("fill the team settings the v1 editor deletes from individual phases", () => {
        const result = upgrade("invalid-prev-phases.json");
        for (const [index, phase] of result.document.phases.entries()) {
            assert.deepEqual(
                [phase.chat, phase.anonymous, phase.stdntAmount, phase.grouping_algorithm],
                [false, false, 1, null],
            );
            for (const setting of TEAM_SETTINGS) {
                assert.ok(
                    warningsOf(result).includes(`${CODES.FIELD_DEFAULTED} /phases/${index}/${setting}`),
                    `${index} ${setting}`,
                );
            }
        }
    });

    it("make a semantic differential phase's legacy question its instructions", () => {
        const input = fixture("seed-one-phase-ai.json");
        delete input.phases[0].instructions;
        input.phases[0].q_text = "Read the case first.";
        const result = upgradeDesignV1ToV2(input, {
            newKey:   counterKeys(),
            validate: validateWithReferences,
        });
        assert.deepEqual(result.errors, []);
        assert.equal(result.document.phases[0].instructions, "Read the case first.");
        assert.deepEqual(warningsOf(result), [
            `${CODES.INSTRUCTIONS_FROM_QUESTION} /phases/0/q_text`,
        ]);
    });

    it("fill missing answer format fields and repair invalid ones", () => {
        const result = upgrade("invalid-missing-ans-format-fields.json");
        const definitions = result.document.phases[0].items.map(item => item.definition);
        assert.equal(definitions.length, 3);
        assert.deepEqual(definitions[0], {
            q_text: "",
            l_pole: "",
            r_pole: "",
            points: 7,

            just_required:                         true,
            justification_minimum_length_required: true,
            min_just_length:                       5,
        });
        assert.deepEqual(definitions[1], {
            q_text: "A question without an answer format",
            l_pole: "",
            r_pole: "",
            points: 7,

            just_required:                         false,
            justification_minimum_length_required: false,
            min_just_length:                       0,
        });
        // `just_required: "yes"` reads as true, as PostgreSQL read it at
        // runtime; the negative minimum length becomes 0.
        assert.deepEqual(definitions[2], {
            q_text:              "A question with **Markdown**",
            q_text_content_type: "text/markdown",
            l_pole:              "Left",
            r_pole:              "Right",
            points:              5,

            just_required:                         true,
            justification_minimum_length_required: false,
            min_just_length:                       0,
        });
        assert.deepEqual(warningsOf(result), [
            `${CODES.FIELD_DEFAULTED} /phases/0/instructions`,
            `${CODES.FIELD_DEFAULTED} `
                + "/phases/0/questions/0/ans_format/justification_minimum_length_required",
            `${CODES.FIELD_DROPPED} /phases/0/questions/1/q_text_content_type`,
            `${CODES.FIELD_DEFAULTED} /phases/0/questions/1/ans_format/l_pole`,
            `${CODES.FIELD_DEFAULTED} /phases/0/questions/1/ans_format/r_pole`,
            `${CODES.FIELD_DEFAULTED} /phases/0/questions/1/ans_format/values`,
            `${CODES.FIELD_DEFAULTED} /phases/0/questions/1/ans_format/just_required`,
            `${CODES.FIELD_DEFAULTED} /phases/0/questions/1/ans_format/min_just_length`,
            `${CODES.FIELD_DEFAULTED} `
                + "/phases/0/questions/1/ans_format/justification_minimum_length_required",
            `${CODES.FIELD_DROPPED} /phases/0/questions/2/ans_format/colour`,
            `${CODES.FIELD_REPAIRED} /phases/0/questions/2/ans_format/values`,
            `${CODES.FIELD_REPAIRED} /phases/0/questions/2/ans_format/just_required`,
            `${CODES.FIELD_REPAIRED} /phases/0/questions/2/ans_format/min_just_length`,
            `${CODES.FIELD_DEFAULTED} `
                + "/phases/0/questions/2/ans_format/justification_minimum_length_required",
            `${CODES.ITEM_DROPPED} /phases/0/questions/3`,
        ]);
    });

    it("read booleans stored as strings as PostgreSQL reads them", () => {
        const result = upgrade("invalid-string-booleans.json");
        const [team, individual] = result.document.phases;
        assert.deepEqual([team.chat, team.anonymous], [true, false]);
        assert.deepEqual([individual.chat, individual.anonymous], [false, false]);
        const justification = ({ definition }) => [
            definition.just_required,
            definition.justification_minimum_length_required,
            definition.min_just_length,
        ];
        assert.deepEqual(team.items.map(justification), [
            [true, true, 10],
            [false, false, 0],
            [false, false, 0],
        ]);
        const repaired = (path, value, replacement) => ({
            code:   CODES.FIELD_REPAIRED,
            path,
            detail: { value, replacement },
        });
        const cleared = (path, value, replacement) => ({
            code:   CODES.JUSTIFICATION_MINIMUM_CLEARED,
            path,
            detail: { value, replacement },
        });
        const format = (phase, question) => `/phases/${phase}/questions/${question}/ans_format`;
        assert.deepEqual(result.warnings, [
            repaired("/phases/0/chat", " Yes ", true),
            repaired("/phases/0/anonymous", "0", false),
            repaired(`${format(0, 0)}/just_required`, "TRUE", true),
            repaired(`${format(0, 0)}/justification_minimum_length_required`, "t", true),
            repaired(`${format(0, 1)}/just_required`, "off", false),
            repaired(`${format(0, 1)}/justification_minimum_length_required`, "on", true),
            cleared(`${format(0, 1)}/justification_minimum_length_required`, true, false),
            cleared(`${format(0, 1)}/min_just_length`, 10, 0),
            // Neither true nor false for PostgreSQL: the default, as before.
            repaired(`${format(0, 2)}/just_required`, "maybe", false),
            repaired("/phases/1/chat", "n", false),
            repaired("/phases/1/anonymous", "of", false),
            cleared(`${format(1, 0)}/min_just_length`, 5, 0),
            cleared(`${format(1, 1)}/justification_minimum_length_required`, true, false),
        ]);
    });

    it("clear the minimum length of a question without justification, which v2 calls incomplete", () => {
        const result = upgrade("invalid-string-booleans.json");
        // Without the clearing, each cleared field would be a
        // `minimum-length-without-justification` error.
        assert.deepEqual(validateDesign(result.document).completenessErrors, []);
    });

    it("read the ignored ranking flags and randomize_item_order as PostgreSQL reads booleans", () => {
        const input = fixture("ranking-phase-roles.json");
        const [patient, family, , insurer] = input.phases[0].roles;
        // Kept: justified, with a minimum length. "yes" agrees, so no warning.
        patient.justification_required = "yes";
        // Kept: justified, no minimum. " F " reads as false and disagrees.
        family.justification_required = " F ";
        // Neither true nor false: ignored, as a value that is not a boolean.
        insurer.justification_required = "maybe";
        insurer.justification_minimum_length_required = "1";
        input.phases[1].randomize_item_order = "Yes";
        const result = upgradeDesignV1ToV2(input, {
            newKey:   counterKeys(),
            validate: validateWithReferences,
        });
        assert.deepEqual(result.errors, []);
        assert.deepEqual(
            result.warnings.filter(({ code }) => code === CODES.RANKING_JUSTIFICATION_IGNORED
                || code === CODES.FIELD_DROPPED),
            [
                {
                    code:   CODES.RANKING_JUSTIFICATION_IGNORED,
                    path:   "/phases/0/roles/1/justification_required",
                    detail: { value: " F ", kept: true },
                },
                {
                    code:   CODES.RANKING_JUSTIFICATION_IGNORED,
                    path:   "/phases/0/roles/3/justification_minimum_length_required",
                    detail: { value: "1", kept: false },
                },
                {
                    code:   CODES.FIELD_DROPPED,
                    path:   "/phases/1/randomize_item_order",
                    detail: { value: "Yes", reason: "never applied at runtime" },
                },
            ],
        );
    });

    it("drop previous phases that point nowhere or are not earlier phases", () => {
        const result = upgrade("invalid-prev-phases.json");
        assert.deepEqual(
            result.document.phases.map(phase => phase.prevPhasesResponse),
            [[], [key(1)], [key(2), key(1)], []],
        );
        assert.deepEqual(warningsBesidesTeamDefaults(result), [
            `${CODES.PREV_PHASE_NOT_EARLIER} /phases/0/prevPhasesResponse/0`,
            `${CODES.PREV_PHASE_DUPLICATE} /phases/1/prevPhasesResponse/1`,
            `${CODES.PREV_PHASE_MISSING} /phases/1/prevPhasesResponse/2`,
            `${CODES.PREV_PHASE_MISSING} /phases/1/prevPhasesResponse/3`,
            `${CODES.PREV_PHASE_NOT_EARLIER} /phases/1/prevPhasesResponse/4`,
            `${CODES.FIELD_REPAIRED} /phases/2/prevPhasesResponse/0`,
            `${CODES.PREV_PHASE_INVALID} /phases/2/prevPhasesResponse/2`,
            `${CODES.PREV_PHASE_INVALID} /phases/2/prevPhasesResponse/3`,
            `${CODES.FIELD_DEFAULTED} /phases/3/prevPhasesResponse`,
        ]);
    });

    it("drop metainfo, row fields and unknown fields, and repair the services", () => {
        const result = upgrade("invalid-row-fields.json");
        const { document } = result;
        assert.deepEqual(Object.keys(document), ["schemaVersion", "title", "description", "phases"]);
        // The library shows metainfo.title first.
        assert.equal(document.title, "Metainfo title");
        assert.equal(document.description, "What this design is about.");
        assert.equal(document.phases.length, 2);
        assert.deepEqual(document.phases[0].externalServices, {
            enabledServiceIds: ["mock-chat-agent", "mock-ai-response-review"],
            configurations:    {
                "mock-chat-agent":       { persona: "tutor", turns: 3 },
                "mock-disabled-service": { level: "high" },
            },
            contextItemKeys: [key(3), key(4)],
        });
        assert.equal("instructionsContentType" in document.phases[0], false);
        assert.equal("durationMinutes" in document.phases[0], false);
        assert.equal("durationMinutes" in document.phases[1], false);
        assert.equal("externalServices" in document.phases[1], false);
        assert.deepEqual(document.phases[1].prevPhasesResponse, [key(1)]);
        assert.deepEqual(warningsBesidesTeamDefaults(result), [
            `${CODES.FIELD_DROPPED} /draft`,
            `${CODES.TITLE_CONFLICT} /title`,
            `${CODES.PHASE_DROPPED} /phases/2`,
            `${CODES.FIELD_DROPPED} /phases/0/notes`,
            `${CODES.FIELD_DROPPED} /phases/0/instructionsContentType`,
            `${CODES.FIELD_DROPPED} /phases/0/durationMinutes`,
            `${CODES.FIELD_DROPPED} /phases/0/externalServices/legacyFlag`,
            `${CODES.FIELD_REPAIRED} /phases/0/externalServices/enabledServiceIds`,
            `${CODES.FIELD_DROPPED} /phases/0/externalServices/configurations/mock-chat-agent/nested`,
            `${CODES.FIELD_DROPPED} /phases/0/externalServices/configurations/broken`,
            `${CODES.FIELD_DROPPED} /phases/1/durationMinutes`,
            `${CODES.FIELD_DROPPED} /phases/1/externalServices`,
        ]);
    });

    it("convert phases by their shape when the design has no known type", () => {
        const input = fixture("seed-one-phase-ai.json");
        delete input.type;
        const result = upgradeDesignV1ToV2(input, {
            newKey:   counterKeys(),
            validate: validateWithReferences,
        });
        assert.deepEqual(result.errors, []);
        assert.equal(result.document.phases[0].items[0].type, "semantic-differential");
        assert.deepEqual(warningsOf(result), [`${CODES.DESIGN_TYPE_UNKNOWN} /type`]);
    });

    it("fill an absent title with an empty one, and drop unused design-level roles", () => {
        const input = fixture("seed-one-phase-ai.json");
        delete input.metainfo;
        input.roles = [{ name: "Unused" }];
        const result = upgradeDesignV1ToV2(input, {
            newKey:   counterKeys(),
            validate: validateWithReferences,
        });
        assert.deepEqual(result.errors, []);
        assert.equal(result.document.title, "");
        assert.deepEqual(warningsOf(result), [
            `${CODES.FIELD_DEFAULTED} /title`,
            `${CODES.FIELD_DROPPED} /roles`,
        ]);
    });
});

describe("titles", () => {
    const titleOf = (rootTitle, metainfoTitle) => {
        const input = fixture("seed-one-phase-ai.json");
        if (rootTitle !== undefined) {
            input.title = rootTitle;
        }
        input.metainfo.title = metainfoTitle;
        const result = upgradeDesignV1ToV2(input, { newKey: counterKeys() });
        return { title: result.document.title, warnings: result.warnings };
    };

    it("keeps metainfo.title, which the library shows, over the root title", () => {
        assert.deepEqual(titleOf("Root", "Shown"), {
            title:    "Shown",
            warnings: [{
                code:   CODES.TITLE_CONFLICT,
                path:   "/title",
                detail: { value: "Root", kept: "Shown" },
            }],
        });
        assert.deepEqual(titleOf("Same", "Same"), { title: "Same", warnings: [] });
    });

    it("falls back to the root title when metainfo.title is empty or not a string", () => {
        assert.deepEqual(titleOf("Root", ""), { title: "Root", warnings: [] });
        assert.deepEqual(titleOf("Root", null), { title: "Root", warnings: [] });
        assert.deepEqual(titleOf(undefined, ""), { title: "", warnings: [] });
    });
});

describe("inputs that are not converted", () => {
    it("returns a v2 document as the same object, without warnings", () => {
        const { document } = upgrade("seed-five-phases-ai.json");
        const snapshot = structuredClone(document);
        const again = upgradeDesignV1ToV2(document, {
            newKey:   () => assert.fail("a v2 document needs no keys"),
            validate: validateWithReferences,
        });
        assert.equal(again.document, document);
        assert.deepEqual(again.document, snapshot);
        assert.deepEqual(again.warnings, []);
        assert.deepEqual(again.errors, []);
    });

    it("passes a v2 document's validation errors through", () => {
        const document = { schemaVersion: "ethicapp-design/v2", title: "x", phases: [], extra: 1 };
        const result = upgradeDesignV1ToV2(document, { validate: validateWithReferences });
        assert.equal(result.document, document);
        assert.deepEqual(result.warnings, []);
        assert.equal(result.errors.length > 0, true);
    });

    it("refuses another schema version", () => {
        const result = upgradeDesignV1ToV2({ schemaVersion: "ethicapp-design/v3", phases: [] });
        assert.deepEqual(result, {
            document: null,
            warnings: [],
            errors:   [{
                code:   UNSUPPORTED_SCHEMA_VERSION_CODE,
                path:   "/schemaVersion",
                detail: { value: "ethicapp-design/v3" },
            }],
        });
    });

    it("throws for a value that is not a document", () => {
        for (const value of [null, undefined, "design", 3, []]) {
            assert.throws(() => upgradeDesignV1ToV2(value), TypeError);
        }
    });
});

describe("options", () => {
    it("returns the injected validator's errors for the converted document", () => {
        let validated;
        const errors = [{ path: "/phases/0", error: "example" }];
        const result = upgrade("seed-one-phase-ai.json", {
            validate: document => {
                validated = document;
                return errors;
            },
        });
        assert.equal(validated, result.document);
        assert.deepEqual(result.errors, errors);
    });

    it("validates the shape by default", () => {
        assert.deepEqual(upgradeDesignV1ToV2(fixture("seed-one-phase-ai.json")).errors, []);
        const result = upgradeDesignV1ToV2(fixture("seed-one-phase-ai.json"), {
            newKey: () => "not-a-key",
        });
        assert.equal(result.errors.length > 0, true);
        for (const error of result.errors) {
            assert.equal(error.code, "schema-violation");
            assert.match(error.path, /\/(?:key|contextItemKeys\/\d+)$/u);
        }
    });

    it("generates lowercase UUID v4 keys by default", () => {
        const { document } = upgradeDesignV1ToV2(fixture("seed-three-phases-ai.json"));
        const keys = document.phases.flatMap(phase => [
            phase.key,
            ...phase.items.map(item => item.key),
        ]);
        assert.equal(new Set(keys).size, keys.length);
        for (const value of keys) {
            assert.match(value, UUID_V4);
        }
        assert.deepEqual(referenceErrors(document), []);
    });
});

describe("the test validator", () => {
    it("catches the key rules the schema cannot express", () => {
        const { document } = upgrade("seed-three-phases-ai.json");
        const [first, second] = document.phases;
        second.items[0].key = first.key;
        first.prevPhasesResponse = [second.key];
        second.externalServices.contextItemKeys = [first.items[0].key];
        assert.deepEqual(validateWithReferences(document).map(error => error.path), [
            "/phases/0/prevPhasesResponse/0",
            "/phases/1/items/0/key",
            "/phases/1/externalServices/contextItemKeys/0",
        ]);
    });
});

describe("fixtures of the canonical seeds", () => {
    const manifestUrl = new URL(
        "../../../../../database/seeds/canonical-activities/manifest.json",
        import.meta.url,
    );
    // The ethicapp image's test stage copies the manifest to the same
    // relative path; the check is skipped where it is not available.
    const manifest = fs.existsSync(manifestUrl)
        ? JSON.parse(fs.readFileSync(manifestUrl, "utf8"))
        : null;

    // The fixtures are the v1 designs of the manifest before #1328, with an
    // anonymized author. The manifest's v2 designs are their conversion,
    // stored with fixed keys and no hand edit.
    it("convert to the manifest's v2 designs, apart from their keys", {
        skip: manifest ? false : "database/seeds is not available here",
    }, () => {
        const seeds = FIXTURE_NAMES.filter(name => name.startsWith("seed-"));
        assert.equal(seeds.length, manifest.activities.length);
        for (const name of seeds) {
            const input = fixture(name);
            const activity = manifest.activities
                .find(entry => entry.design.title === input.metainfo.title);
            assert.ok(activity, `${name} has a manifest design`);
            const { document, errors } = upgrade(name);
            assert.deepEqual(errors, [], name);
            assert.deepEqual(withNumberedKeys(document), withNumberedKeys(activity.design), name);
        }
    });
});
