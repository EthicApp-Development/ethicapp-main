// The cutover script's core (#1327, #1350, epic #1321) over a fake store: the
// dry run writes nothing; apply converts v1 designs in batches, skips v2 ones,
// leaves designs with shape errors (key rules included) unchanged and listed,
// and a second run changes nothing; a design saved between the read and the
// write is skipped; completeness is validateDesign's (#1325), stored with the
// converted document and for designs already v2 without one, as the dry run
// reports it; a forgotten teacher's name is kept from `metainfo.author`
// (decision F); a claim typology by position is rewritten by item key with
// the input hash a save computes (decision G); and the report holds codes and
// paths, never design text or names.
/* global URL, structuredClone */
import assert from "node:assert/strict";
import fs from "node:fs";
import { describe, it } from "node:test";

import { upgradeDesignV1ToV2 } from "../../../services/design-upgrade/upgrade-design-v1-to-v2.js";
import {
    DESIGN_COMPLETENESS_ERROR_CODES as COMPLETENESS,
    KEY_RULE_CODES,
    validateDesign,
} from "../../../helpers/design-validation.js";
import { selectQuestionUnits } from "../../../helpers/design-analysis-units.js";
import { findQuestionTypology } from "../../../helpers/tutor-claim-typology.js";
import { AUTHOR_NAME_OUTCOMES } from "../author-name.js";
import { INPUT_HASH_OUTCOMES, KEPT_UNIT_REASONS } from "../claim-typology-rewrite.js";
import {
    DESIGN_VALIDATION_SOURCE,
    INVALID_DOCUMENT_CODE,
    OUTCOMES,
    REPORT_FORMAT,
    RUN_MODES,
    TYPOLOGY_OUTCOMES,
    createSharedValidation,
    runDesignUpgrade,
} from "../run-design-upgrade.js";
import {
    TUTOR_SERVICE,
    claimTypologyInput,
    legacyTypologyDocument,
    tutorDesignV1,
    typologyInputOf,
    v1InputHash,
} from "./claim-typology-fixtures.mjs";
import { createFakeDesignStore } from "./fake-design-store.mjs";

const UPGRADE_FIXTURES = new URL(
    "../../../services/design-upgrade/__tests__/fixtures/",
    import.meta.url,
);

function fixture(name) {
    return JSON.parse(fs.readFileSync(new URL(name, UPGRADE_FIXTURES), "utf8"));
}

const SEMANTIC_DIFFERENTIAL = fixture("seed-one-phase-ai.json");
const RANKING = fixture("ranking-phase-roles.json");
const V2 = upgradeDesignV1ToV2(fixture("seed-three-phases-ai.json")).document;
const MALFORMED_TITLE = "A v1 design whose conversion fails validation";

function incompleteDesign() {
    const design = structuredClone(SEMANTIC_DIFFERENTIAL);
    design.phases[0].questions[0].q_text = "  ";
    return design;
}

// Incomplete only by the design-level rules of design validation: blank
// instructions, a team phase that preserves groups no earlier team phase
// formed, and a team phase without a grouping algorithm.
function incompletePhasesDesign() {
    const design = structuredClone(SEMANTIC_DIFFERENTIAL);
    const [phase] = design.phases;
    Object.assign(phase, { mode: "team", grouping_algorithm: "preserve", instructions: " \n " });
    design.phases.push({ ...structuredClone(phase), grouping_algorithm: null, instructions: "Go on." });
    return design;
}

// A stored v2 design that repeats a key: a key rule, at the shape level.
function duplicateKeyDesign() {
    const design = structuredClone(V2);
    design.phases[1].items[0].key = design.phases[0].key;
    return design;
}

// A v1 design with shape errors: the upgrade repairs every v1 value it
// meets, so the test validates this one design with an extra error. Other
// documents get validateDesign's shape errors, as by default.
function upgradeWithMalformedTitle(document) {
    return upgradeDesignV1ToV2(document, {
        validate: upgraded => upgraded.title === MALFORMED_TITLE
            ? [{
                code:    "schema-violation",
                path:    "/title",
                keyword: "maxLength",
                message: `Instance "${MALFORMED_TITLE}" is too long.`,
            }]
            : validateDesign(upgraded).shapeErrors,
    });
}

function storedDesigns() {
    return [
        { id: 1, document: SEMANTIC_DIFFERENTIAL },
        { id: 2, document: V2, complete: true },
        { id: 3, document: { ...SEMANTIC_DIFFERENTIAL, metainfo: { title: MALFORMED_TITLE } } },
        { id: 5, document: RANKING },
        { id: 8, document: incompleteDesign() },
        { id: 9, document: { schemaVersion: "ethicapp-design/v3", title: "x", phases: [] } },
        { id: 10, document: incompletePhasesDesign() },
        { id: 12, document: null },
        { id: 13, document: [] },
        { id: 21, document: { ...V2, title: 7 } },
        { id: 22, document: duplicateKeyDesign() },
    ];
}

function run(store, options = {}) {
    let clock = 0;
    return runDesignUpgrade({
        store,
        upgrade: upgradeWithMalformedTitle,
        now:     () => new Date(Date.UTC(2026, 11, 21, 12, 0, clock++)),
        ...options,
    });
}

function outcomes(report) {
    return Object.fromEntries(report.designs.map(({ id, outcome }) => [id, outcome]));
}

function snapshot(store, ids) {
    return Object.fromEntries(ids.map(id => [id, store.documentText(id)]));
}

const ALL_IDS = storedDesigns().map(({ id }) => id);

describe("runDesignUpgrade: dry run", () => {
    it("converts in memory, reports every design and writes nothing", async () => {
        const store = createFakeDesignStore(storedDesigns());
        const before = snapshot(store, ALL_IDS);

        const report = await run(store);

        assert.equal(store.calls.writes.length, 0);
        assert.deepEqual(snapshot(store, ALL_IDS), before);
        assert.equal(report.reportFormat, REPORT_FORMAT);
        assert.equal(report.mode, RUN_MODES.DRY_RUN);
        assert.equal(report.startedAt, "2026-12-21T12:00:00.000Z");
        assert.equal(report.completenessSource, DESIGN_VALIDATION_SOURCE);
        assert.deepEqual(outcomes(report), {
            1:  OUTCOMES.CONVERTIBLE,
            2:  OUTCOMES.ALREADY_V2,
            3:  OUTCOMES.SHAPE_ERRORS,
            5:  OUTCOMES.CONVERTIBLE,
            8:  OUTCOMES.CONVERTIBLE,
            9:  OUTCOMES.SHAPE_ERRORS,
            10: OUTCOMES.CONVERTIBLE,
            12: OUTCOMES.SHAPE_ERRORS,
            13: OUTCOMES.SHAPE_ERRORS,
            21: OUTCOMES.SHAPE_ERRORS,
            22: OUTCOMES.SHAPE_ERRORS,
        });
        const { byWarningCode, byShapeErrorCode, byCompletenessCode, ...totals } = report.counts;
        assert.deepEqual(totals, {
            total:                       11,
            v1:                          5,
            alreadyV2:                   3,
            otherDocuments:              3,
            convertible:                 4,
            converted:                   0,
            completenessPending:         0,
            completenessStored:          0,
            changedConcurrently:         0,
            withShapeErrors:             6,
            incomplete:                  3,
            authorNamesToKeep:           0,
            claimTypologies:             0,
            claimTypologiesToRewrite:    0,
            claimTypologiesRewritten:    0,
            claimTypologyUnits:          0,
            claimTypologyUnitsToRewrite: 0,
            claimTypologyUnitsKept:      0,
            byAuthorNameOutcome:         {},
            byKeptUnitReason:            {},
            byInputHashOutcome:          {},
        });
        assert.deepEqual(byShapeErrorCode, {
            [KEY_RULE_CODES.CONTEXT_ITEM_NOT_IN_PHASE]: { occurrences: 1, designs: 1 },
            [INVALID_DOCUMENT_CODE]:                    { occurrences: 2, designs: 2 },
            "schema-violation":                         { occurrences: 2, designs: 2 },
            [KEY_RULE_CODES.UNIQUE_KEY]:                { occurrences: 1, designs: 1 },
            "unsupported-schema-version":               { occurrences: 1, designs: 1 },
        });
        assert.deepEqual(byCompletenessCode, {
            [COMPLETENESS.EMPTY_TEXT]:                          { occurrences: 3, designs: 3 },
            [COMPLETENESS.GROUPING_ALGORITHM_MISSING]:          { occurrences: 1, designs: 1 },
            [COMPLETENESS.ITEM_TYPE_UNAVAILABLE]:               { occurrences: 2, designs: 1 },
            [COMPLETENESS.PRESERVE_WITHOUT_EARLIER_TEAM_PHASE]: { occurrences: 1, designs: 1 },
        });
        assert.equal(byWarningCode["ranking-justification-flag-ignored"].designs, 1);
        assert.equal(byWarningCode["ranking-justification-flag-ignored"].occurrences, 2);
        assert.deepEqual(Object.keys(byWarningCode), Object.keys(byWarningCode).sort());
    });

    it("lists each design's id, uuid, creator, warnings and errors", async () => {
        const store = createFakeDesignStore(storedDesigns());
        const report = await run(store);
        const byId = new Map(report.designs.map(entry => [entry.id, entry]));

        assert.deepEqual(report.designs.map(({ id }) => id), ALL_IDS);
        assert.deepEqual(byId.get(8), {
            id:                 8,
            uuid:               "00000000-0000-4000-a000-000000000008",
            creatorId:          108,
            outcome:            OUTCOMES.CONVERTIBLE,
            warnings:           byId.get(8).warnings,
            shapeErrors:        [],
            completenessErrors: [{ code: "empty-text", path: "/phases/0/items/0/definition/q_text" }],
            authorName:         null,
            claimTypology:      null,
        });
        // A converted ranking design: not available (decision D), and its
        // second phase had no instructions.
        assert.deepEqual(byId.get(5).completenessErrors, [
            { code: COMPLETENESS.ITEM_TYPE_UNAVAILABLE, path: "/phases/0/items/0/type" },
            { code: COMPLETENESS.EMPTY_TEXT, path: "/phases/1/instructions" },
            { code: COMPLETENESS.ITEM_TYPE_UNAVAILABLE, path: "/phases/1/items/0/type" },
        ]);
        assert.deepEqual(byId.get(10).completenessErrors, [
            { code: COMPLETENESS.EMPTY_TEXT, path: "/phases/0/instructions" },
            {
                code: COMPLETENESS.PRESERVE_WITHOUT_EARLIER_TEAM_PHASE,
                path: "/phases/0/grouping_algorithm",
            },
            { code: COMPLETENESS.GROUPING_ALGORITHM_MISSING, path: "/phases/1/grouping_algorithm" },
        ]);
        assert.deepEqual(byId.get(22).shapeErrors, [
            { code: KEY_RULE_CODES.UNIQUE_KEY, path: "/phases/1/items/0/key" },
            {
                code: KEY_RULE_CODES.CONTEXT_ITEM_NOT_IN_PHASE,
                path: "/phases/1/externalServices/contextItemKeys/0",
            },
        ]);
        assert.equal(byId.get(22).completenessErrors, null);
        assert.deepEqual(byId.get(5).warnings.slice(0, 2), [
            { code: "field-defaulted", path: "/phases/0/chat" },
            { code: "field-defaulted", path: "/phases/0/anonymous" },
        ]);
        assert.deepEqual(byId.get(1).completenessErrors, []);
        assert.deepEqual(byId.get(2).warnings, []);
        assert.deepEqual(byId.get(3).shapeErrors, [{ code: "schema-violation", path: "/title" }]);
        assert.equal(byId.get(3).completenessErrors, null);
        assert.deepEqual(byId.get(9).shapeErrors, [{
            code: "unsupported-schema-version",
            path: "/schemaVersion",
        }]);
        assert.deepEqual(byId.get(12).shapeErrors, [{ code: INVALID_DOCUMENT_CODE, path: "" }]);
        assert.deepEqual(byId.get(21).shapeErrors.map(error => error.path), ["/title"]);
    });

    it("keeps design text, names and emails out of the report", async () => {
        const store = createFakeDesignStore(storedDesigns());
        const report = await run(store);
        const json = JSON.stringify(report);

        for (const entry of report.designs) {
            assert.deepEqual(Object.keys(entry), [
                "id", "uuid", "creatorId", "outcome", "warnings", "shapeErrors",
                "completenessErrors", "authorName", "claimTypology",
            ]);
            assert.equal(entry.authorName, null);
            assert.equal(entry.claimTypology, null);
            for (const problem of [
                ...entry.warnings,
                ...entry.shapeErrors,
                ...entry.completenessErrors ?? [],
            ]) {
                assert.deepEqual(Object.keys(problem), ["code", "path"]);
            }
        }
        assert.doesNotMatch(json, /"detail"|"message"|"keyword"|"title"/u);
        for (const text of [
            SEMANTIC_DIFFERENTIAL.metainfo.title,
            SEMANTIC_DIFFERENTIAL.metainfo.email,
            SEMANTIC_DIFFERENTIAL.metainfo.author,
            SEMANTIC_DIFFERENTIAL.phases[0].questions[0].q_text,
            V2.title,
            MALFORMED_TITLE,
        ]) {
            assert.equal(typeof text, "string");
            assert.equal(json.includes(text), false, `The report holds ${text}`);
        }
    });
});

describe("runDesignUpgrade: apply", () => {
    it("converts v1 designs, skips v2 ones and leaves designs with shape errors unchanged", async () => {
        const store = createFakeDesignStore(storedDesigns());
        const before = snapshot(store, ALL_IDS);

        const report = await run(store, { mode: RUN_MODES.APPLY });

        assert.equal(report.mode, RUN_MODES.APPLY);
        assert.deepEqual(store.calls.writes, [[1, 5, 8, 10]]);
        for (const id of [1, 5, 8, 10]) {
            const converted = store.document(id);
            assert.equal(converted.schemaVersion, "ethicapp-design/v2");
            assert.deepEqual(validateDesign(converted).shapeErrors, []);
            assert.equal(Object.hasOwn(converted, "metainfo"), false);
        }
        assert.equal(store.document(1).title, SEMANTIC_DIFFERENTIAL.metainfo.title);
        for (const id of [2, 3, 9, 12, 13, 21, 22]) {
            assert.equal(store.documentText(id), before[id], `design ${id} changed`);
        }
        assert.deepEqual(outcomes(report), {
            1:  OUTCOMES.CONVERTED,
            2:  OUTCOMES.ALREADY_V2,
            3:  OUTCOMES.SHAPE_ERRORS,
            5:  OUTCOMES.CONVERTED,
            8:  OUTCOMES.CONVERTED,
            9:  OUTCOMES.SHAPE_ERRORS,
            10: OUTCOMES.CONVERTED,
            12: OUTCOMES.SHAPE_ERRORS,
            13: OUTCOMES.SHAPE_ERRORS,
            21: OUTCOMES.SHAPE_ERRORS,
            22: OUTCOMES.SHAPE_ERRORS,
        });
        assert.equal(report.counts.convertible, 4);
        assert.equal(report.counts.converted, 4);
        assert.equal(report.counts.withShapeErrors, 6);
    });

    it("changes nothing when run a second time", async () => {
        const store = createFakeDesignStore(storedDesigns());
        await run(store, { mode: RUN_MODES.APPLY });
        const afterFirst = snapshot(store, ALL_IDS);
        store.calls.writes.length = 0;

        const second = await run(store, { mode: RUN_MODES.APPLY });

        assert.deepEqual(store.calls.writes, []);
        assert.deepEqual(snapshot(store, ALL_IDS), afterFirst);
        assert.equal(second.counts.alreadyV2, 7);
        assert.equal(second.counts.v1, 1);
        assert.equal(second.counts.convertible, 0);
        assert.equal(second.counts.converted, 0);
        assert.equal(second.counts.incomplete, 3);
        assert.deepEqual(outcomes(second)[3], OUTCOMES.SHAPE_ERRORS);
    });

    it("reads in id order and writes one batch at a time", async () => {
        const designs = [3, 1, 7, 4, 10].map(id => ({ id, document: SEMANTIC_DIFFERENTIAL }));
        const store = createFakeDesignStore(designs);
        const progress = [];

        const report = await run(store, {
            mode:      RUN_MODES.APPLY,
            batchSize: 2,
            log:       message => progress.push(message),
        });

        assert.deepEqual(store.calls.reads, [
            { afterId: 0, limit: 2 },
            { afterId: 3, limit: 2 },
            { afterId: 7, limit: 2 },
            { afterId: 10, limit: 2 },
        ]);
        assert.deepEqual(store.calls.writes, [[1, 3], [4, 7], [10]]);
        assert.deepEqual(report.designs.map(({ id }) => id), [1, 3, 4, 7, 10]);
        assert.deepEqual(progress, [
            "Batch 1: 2 designs read, 2 convertible, 0 without completeness, 2 written.",
            "Batch 2: 2 designs read, 2 convertible, 0 without completeness, 2 written.",
            "Batch 3: 1 designs read, 1 convertible, 0 without completeness, 1 written.",
        ]);
    });

    it("skips a design saved between the read and the write, and converts it next time", async () => {
        const edited = { ...SEMANTIC_DIFFERENTIAL, description: "Saved while the script ran" };
        let store = null;
        store = createFakeDesignStore(
            [{ id: 1, document: SEMANTIC_DIFFERENTIAL }, { id: 2, document: SEMANTIC_DIFFERENTIAL }],
            {
                beforeWrite: async () => {
                    if (store.calls.writes.length === 1) {
                        store.save(2, edited);
                    }
                },
            },
        );

        const report = await run(store, { mode: RUN_MODES.APPLY });

        assert.deepEqual(outcomes(report), {
            1: OUTCOMES.CONVERTED,
            2: OUTCOMES.CHANGED_CONCURRENTLY,
        });
        assert.equal(report.counts.changedConcurrently, 1);
        assert.equal(report.counts.converted, 1);
        assert.deepEqual(store.document(2), edited);

        const next = await run(store, { mode: RUN_MODES.APPLY });
        assert.deepEqual(outcomes(next), { 1: OUTCOMES.ALREADY_V2, 2: OUTCOMES.CONVERTED });
        assert.equal(store.document(2).description, "Saved while the script ran");
    });

    it("stops at a failed batch, keeping the batches written before it", async () => {
        const designs = [1, 2, 3].map(id => ({ id, document: SEMANTIC_DIFFERENTIAL }));
        const store = createFakeDesignStore(designs, {
            beforeWrite: async batch => {
                if (batch[0].id === 3) {
                    throw new Error("connection lost");
                }
            },
        });

        await assert.rejects(
            run(store, { mode: RUN_MODES.APPLY, batchSize: 2 }),
            /connection lost/u,
        );
        assert.equal(store.document(1).schemaVersion, "ethicapp-design/v2");
        assert.equal(Object.hasOwn(store.document(3), "schemaVersion"), false);
    });
});

describe("runDesignUpgrade: design validation", () => {
    const codesAndPaths = errors => errors.map(({ code, path }) => ({ code, path }));

    it("validates with validateDesign by default, as a save does", async () => {
        const store = createFakeDesignStore([
            { id: 1, document: SEMANTIC_DIFFERENTIAL },
            { id: 2, document: duplicateKeyDesign() },
            { id: 3, document: incompletePhasesDesign() },
        ]);

        const report = await runDesignUpgrade({ store, mode: RUN_MODES.APPLY });

        assert.equal(report.completenessSource, DESIGN_VALIDATION_SOURCE);
        assert.deepEqual(outcomes(report), {
            1: OUTCOMES.CONVERTED,
            2: OUTCOMES.SHAPE_ERRORS,
            3: OUTCOMES.CONVERTED,
        });
        assert.deepEqual(store.calls.writes, [[1, 3]]);
        assert.deepEqual(store.document(2), duplicateKeyDesign());
        assert.deepEqual(
            report.designs[1].shapeErrors.map(({ code }) => code),
            [KEY_RULE_CODES.UNIQUE_KEY, KEY_RULE_CODES.CONTEXT_ITEM_NOT_IN_PHASE],
        );
        assert.deepEqual(report.designs[2].completenessErrors.map(({ code }) => code), [
            COMPLETENESS.EMPTY_TEXT,
            COMPLETENESS.PRESERVE_WITHOUT_EARLIER_TEAM_PHASE,
            COMPLETENESS.GROUPING_ALGORITHM_MISSING,
        ]);
    });

    it("leaves a v1 design whose conversion breaks a key rule unchanged", async () => {
        const store = createFakeDesignStore([{ id: 1, document: SEMANTIC_DIFFERENTIAL }]);
        const before = store.documentText(1);
        const sameKey = "00000000-0000-4000-8000-000000000001";

        const report = await runDesignUpgrade({
            store,
            mode:    RUN_MODES.APPLY,
            upgrade: document => upgradeDesignV1ToV2(document, {
                newKey:   () => sameKey,
                validate: upgraded => validateDesign(upgraded).shapeErrors,
            }),
        });

        assert.deepEqual(outcomes(report), { 1: OUTCOMES.SHAPE_ERRORS });
        assert.deepEqual(report.designs[0].shapeErrors, [
            { code: KEY_RULE_CODES.UNIQUE_KEY, path: "/phases/0/items/0/key" },
        ]);
        assert.equal(report.designs[0].completenessErrors, null);
        assert.deepEqual(store.calls.writes, []);
        assert.equal(store.documentText(1), before);
    });

    it("reports in the dry run the completeness of the documents apply writes", async () => {
        const store = createFakeDesignStore(storedDesigns());
        const dryRun = await run(store);
        await run(store, { mode: RUN_MODES.APPLY });

        const converted = dryRun.designs.filter(({ outcome }) => outcome === OUTCOMES.CONVERTIBLE);
        assert.deepEqual(converted.map(({ id }) => id), [1, 5, 8, 10]);
        for (const entry of converted) {
            const written = validateDesign(store.document(entry.id));
            assert.deepEqual(written.shapeErrors, []);
            assert.deepEqual(codesAndPaths(written.completenessErrors), entry.completenessErrors);
        }
        assert.equal(
            converted.filter(({ completenessErrors }) => completenessErrors.length > 0).length,
            3,
        );
    });

    it("validates each document once for both its shape and its completeness", () => {
        const calls = [];
        const validation = createSharedValidation(document => {
            calls.push(document);
            return { shapeErrors: [], completenessErrors: [{ code: "x", path: "" }] };
        });
        const document = {};

        assert.deepEqual(validation.shapeErrors(document), []);
        assert.deepEqual(validation.completenessErrors(document), [{ code: "x", path: "" }]);
        validation.completenessErrors({});

        assert.equal(calls.length, 2);
        assert.equal(calls[0], document);
    });
});

describe("runDesignUpgrade: options", () => {
    it("uses the injected completeness and names its source", async () => {
        const store = createFakeDesignStore([{ id: 1, document: SEMANTIC_DIFFERENTIAL }]);
        const report = await run(store, {
            computeCompleteness: () => [{ code: "custom", path: "/phases", detail: "x" }],
            completenessSource:  "validate-design",
        });
        assert.equal(report.completenessSource, "validate-design");
        assert.deepEqual(report.designs[0].completenessErrors, [{ code: "custom", path: "/phases" }]);
        assert.equal(report.counts.incomplete, 1);
    });

    it("refuses an unknown mode and a batch size that is not a positive integer", async () => {
        const store = createFakeDesignStore([]);
        await assert.rejects(run(store, { mode: "write" }), TypeError);
        await assert.rejects(run(store, { batchSize: 0 }), TypeError);
        await assert.rejects(run(store, { batchSize: 1.5 }), TypeError);
        assert.deepEqual(store.calls.reads, []);
    });

    it("reports an empty database", async () => {
        const report = await run(createFakeDesignStore([]));
        assert.equal(report.counts.total, 0);
        assert.deepEqual(report.designs, []);
    });
});

// Epic #1364, decision J (#1397): v1 designs had no limit of questions per
// phase. The conversion is unchanged, so such a design stays convertible and
// comes out incomplete until the teacher splits the phase.
describe("runDesignUpgrade: items per phase", () => {
    function fourQuestionsDesign() {
        const design = structuredClone(SEMANTIC_DIFFERENTIAL);
        const [question] = design.phases[0].questions;
        design.phases[0].questions = Array.from({ length: 4 }, () => structuredClone(question));
        return design;
    }

    it("reports a v1 phase with four questions under byCompletenessCode, and apply stores it", async () => {
        const store = createFakeDesignStore([
            { id: 1, document: SEMANTIC_DIFFERENTIAL },
            { id: 2, document: fourQuestionsDesign() },
        ]);

        const report = await run(store);

        assert.equal(store.calls.writes.length, 0);
        assert.deepEqual(outcomes(report), { 1: OUTCOMES.CONVERTIBLE, 2: OUTCOMES.CONVERTIBLE });
        assert.equal(report.counts.incomplete, 1);
        assert.deepEqual(report.counts.byCompletenessCode, {
            [COMPLETENESS.TOO_MANY_ITEMS_OF_TYPE]: { occurrences: 1, designs: 1 },
        });
        assert.deepEqual(report.designs[1].completenessErrors, [
            { code: COMPLETENESS.TOO_MANY_ITEMS_OF_TYPE, path: "/phases/0/items" },
        ]);

        await run(store, { mode: RUN_MODES.APPLY });

        const row = store.row(2);
        assert.equal(row.document.phases[0].items.length, 4, "the conversion keeps every question");
        assert.equal(row.complete, false);
        assert.deepEqual(row.completenessErrors, [{
            code:     COMPLETENESS.TOO_MANY_ITEMS_OF_TYPE,
            path:     "/phases/0/items",
            type:     "semantic-differential",
            limit:    3,
            phaseKey: row.document.phases[0].key,
        }]);
    });
});

describe("runDesignUpgrade: stored completeness", () => {
    const codesAndPaths = errors => errors.map(({ code, path }) => ({ code, path }));

    it("writes each converted document with the completeness a save would store", async () => {
        const store = createFakeDesignStore(storedDesigns());
        const dryRun = await run(store);
        assert.equal(store.row(1).complete, null);

        await run(store, { mode: RUN_MODES.APPLY });

        for (const entry of dryRun.designs.filter(({ outcome }) => outcome === OUTCOMES.CONVERTIBLE)) {
            const row = store.row(entry.id);
            const saved = validateDesign(row.document);
            // Every detail a save stores, keys of the phase and item included.
            assert.deepEqual(row.completenessErrors, saved.completenessErrors);
            assert.equal(row.complete, saved.completenessErrors.length === 0);
            assert.deepEqual(codesAndPaths(row.completenessErrors), entry.completenessErrors);
        }
        assert.equal(store.row(1).complete, true);
        assert.deepEqual(store.row(1).completenessErrors, []);
        assert.equal(store.row(8).complete, false);
        assert.equal(store.row(8).completenessErrors[0].itemKey, store.row(8).document.phases[0].items[0].key);
        for (const id of [3, 9, 12, 13, 21, 22]) {
            assert.equal(store.row(id).complete, null, `design ${id}`);
        }
    });

    it("stores the completeness of a design already v2 that has none, once", async () => {
        const incompleteV2 = structuredClone(V2);
        incompleteV2.phases[0].instructions = " ";
        const designs = [
            { id: 1, document: V2 },
            { id: 2, document: incompleteV2 },
            { id: 3, document: V2, complete: false, completenessErrors: [{ code: "stale", path: "" }] },
            { id: 4, document: duplicateKeyDesign() },
        ];
        const store = createFakeDesignStore(designs);
        const before = snapshot(store, [1, 2, 3, 4]);

        const dryRun = await run(store);

        assert.deepEqual(store.calls.writes, []);
        assert.deepEqual(outcomes(dryRun), {
            1: OUTCOMES.COMPLETENESS_PENDING,
            2: OUTCOMES.COMPLETENESS_PENDING,
            3: OUTCOMES.ALREADY_V2,
            4: OUTCOMES.SHAPE_ERRORS,
        });
        assert.equal(dryRun.counts.completenessPending, 2);
        assert.equal(dryRun.counts.completenessStored, 0);
        assert.equal(dryRun.counts.convertible, 0);

        const apply = await run(store, { mode: RUN_MODES.APPLY });

        assert.deepEqual(store.calls.writes, [[1, 2]]);
        assert.deepEqual(outcomes(apply), {
            1: OUTCOMES.COMPLETENESS_STORED,
            2: OUTCOMES.COMPLETENESS_STORED,
            3: OUTCOMES.ALREADY_V2,
            4: OUTCOMES.SHAPE_ERRORS,
        });
        assert.equal(apply.counts.completenessStored, 2);
        assert.deepEqual(snapshot(store, [1, 2, 3, 4]), before, "no document changes");
        assert.equal(store.row(1).complete, true);
        assert.equal(store.row(2).complete, false);
        assert.deepEqual(codesAndPaths(store.row(2).completenessErrors), dryRun.designs[1].completenessErrors);
        assert.deepEqual(store.row(3).completenessErrors, [{ code: "stale", path: "" }]);
        assert.equal(store.row(4).complete, null);

        store.calls.writes.length = 0;
        const again = await run(store, { mode: RUN_MODES.APPLY });
        assert.deepEqual(store.calls.writes, []);
        assert.deepEqual(outcomes(again), {
            1: OUTCOMES.ALREADY_V2,
            2: OUTCOMES.ALREADY_V2,
            3: OUTCOMES.ALREADY_V2,
            4: OUTCOMES.SHAPE_ERRORS,
        });
    });

    it("leaves a v2 design saved between the read and the write to its save", async () => {
        const edited = { ...V2, description: "Saved meanwhile" };
        let store = null;
        store = createFakeDesignStore([{ id: 1, document: V2 }], {
            beforeWrite: async () => store.save(1, edited),
        });

        const report = await run(store, { mode: RUN_MODES.APPLY });

        assert.deepEqual(outcomes(report), { 1: OUTCOMES.CHANGED_CONCURRENTLY });
        assert.equal(report.counts.changedConcurrently, 1);
        assert.equal(store.row(1).complete, null);
        assert.deepEqual(store.document(1), edited);
    });
});

describe("runDesignUpgrade: a forgotten teacher's name", () => {
    const withAuthor = author => ({
        ...SEMANTIC_DIFFERENTIAL,
        metainfo: { ...SEMANTIC_DIFFERENTIAL.metainfo, author },
    });

    function designs() {
        return [
            { id: 1, document: withAuthor("  Ana Pérez "), creatorAnonymized: true },
            { id: 2, document: withAuthor("Ana Pérez") },
            { id: 3, document: withAuthor("Ana Pérez"), creatorAnonymized: true, authorName: "Kept name" },
            { id: 4, document: withAuthor("   "), creatorAnonymized: true },
            { id: 5, document: withAuthor("ana@example.org"), creatorAnonymized: true },
            { id: 6, document: V2, creatorAnonymized: true },
        ];
    }

    it("reports in the dry run the name apply keeps, and writes nothing", async () => {
        const store = createFakeDesignStore(designs());

        const report = await run(store);

        assert.deepEqual(store.calls.writes, []);
        assert.deepEqual(report.designs.map(({ id, authorName }) => [id, authorName]), [
            [1, AUTHOR_NAME_OUTCOMES.FROM_METAINFO],
            [2, null],
            [3, null],
            [4, AUTHOR_NAME_OUTCOMES.BLANK],
            [5, AUTHOR_NAME_OUTCOMES.EMAIL],
            [6, null],
        ]);
        assert.equal(report.counts.authorNamesToKeep, 1);
        assert.deepEqual(report.counts.byAuthorNameOutcome, {
            [AUTHOR_NAME_OUTCOMES.BLANK]:         1,
            [AUTHOR_NAME_OUTCOMES.EMAIL]:         1,
            [AUTHOR_NAME_OUTCOMES.FROM_METAINFO]: 1,
        });
        assert.equal(JSON.stringify(report).includes("Ana"), false);
        assert.equal(JSON.stringify(report).includes("example.org"), false);
    });

    it("keeps metainfo.author only for an anonymized creator without an author_name", async () => {
        const store = createFakeDesignStore(designs());

        await run(store, { mode: RUN_MODES.APPLY });

        assert.equal(store.row(1).authorName, "Ana Pérez");
        assert.equal(store.row(2).authorName, null, "an active creator gets none");
        assert.equal(store.row(3).authorName, "Kept name");
        assert.equal(store.row(4).authorName, null);
        assert.equal(store.row(5).authorName, null);
        assert.equal(store.row(6).authorName, null);
        for (const id of [1, 2, 3, 4, 5]) {
            assert.equal(Object.hasOwn(store.document(id), "metainfo"), false);
        }
    });

    it("has nothing left to keep on a second run", async () => {
        const store = createFakeDesignStore(designs());
        await run(store, { mode: RUN_MODES.APPLY });

        const second = await run(store, { mode: RUN_MODES.APPLY });

        assert.equal(second.counts.authorNamesToKeep, 0);
        assert.deepEqual(second.designs.map(({ authorName }) => authorName), Array(6).fill(null));
        assert.equal(store.row(1).authorName, "Ana Pérez");
    });
});

describe("runDesignUpgrade: claim typologies by item key", () => {
    const V1 = tutorDesignV1();

    function designs(typology = {}) {
        return [{
            id:       1,
            document: V1,
            caseId:   7,
            typology: {
                document:  legacyTypologyDocument(V1, { textOf: { "p1-q3": "An older third question" } }),
                inputHash: v1InputHash(V1),
                ...typology,
            },
        }];
    }

    it("reports in the dry run how many typologies and units apply rewrites", async () => {
        const store = createFakeDesignStore(designs());
        const before = store.typology(1);

        const report = await run(store, { claimTypologyInput: claimTypologyInput() });

        assert.deepEqual(store.calls.writes, []);
        assert.deepEqual(store.typology(1), before);
        assert.deepEqual(report.designs[0].claimTypology, {
            status:         "ready",
            units:          3,
            rewrittenUnits: 2,
            keptUnits:      [{ unitId: "p1-q3", reason: KEPT_UNIT_REASONS.TEXT_CHANGED }],
            inputHash:      INPUT_HASH_OUTCOMES.REWRITTEN,
            outcome:        TYPOLOGY_OUTCOMES.REWRITABLE,
        });
        const { counts } = report;
        assert.equal(counts.claimTypologies, 1);
        assert.equal(counts.claimTypologiesToRewrite, 1);
        assert.equal(counts.claimTypologiesRewritten, 0);
        assert.equal(counts.claimTypologyUnits, 3);
        assert.equal(counts.claimTypologyUnitsToRewrite, 2);
        assert.equal(counts.claimTypologyUnitsKept, 1);
        assert.deepEqual(counts.byKeptUnitReason, { [KEPT_UNIT_REASONS.TEXT_CHANGED]: 1 });
        assert.deepEqual(counts.byInputHashOutcome, { [INPUT_HASH_OUTCOMES.REWRITTEN]: 1 });
    });

    it("rewrites the typology with its design, so a save requests no new generation", async () => {
        const store = createFakeDesignStore(designs());

        const report = await run(store, {
            mode:               RUN_MODES.APPLY,
            claimTypologyInput: claimTypologyInput(),
        });

        assert.equal(report.designs[0].outcome, OUTCOMES.CONVERTED);
        assert.equal(report.designs[0].claimTypology.outcome, TYPOLOGY_OUTCOMES.REWRITTEN);
        assert.equal(report.counts.claimTypologiesRewritten, 1);
        const design = store.document(1);
        const { document, inputHash } = store.typology(1);
        assert.deepEqual(document.typologies.map(({ questionId, phaseId }) => [questionId, phaseId]), [
            [design.phases[0].items[0].key, design.phases[0].key],
            ["p1-q3", 1],
            [design.phases[1].items[0].key, design.phases[1].key],
        ]);
        // The hash a save of the converted design computes.
        assert.equal(inputHash, (await typologyInputOf({ design, designCase: { id:           7, title:        "A case",
            languageCode: "es", contentHash:  "sha256:pdf" } })).hash);
        const units = selectQuestionUnits(design, { serviceIds: [TUTOR_SERVICE] });
        assert.deepEqual(units.map(unit => findQuestionTypology(document, unit).reason), [
            null,
            "no-typology",
            null,
        ]);
    });

    it("rewrites nothing on a second run", async () => {
        const store = createFakeDesignStore(designs());
        const input = claimTypologyInput();
        await run(store, { mode: RUN_MODES.APPLY, claimTypologyInput: input });
        const afterFirst = { design: store.documentText(1), typology: store.typology(1) };
        store.calls.writes.length = 0;
        const calls = [];

        const second = await run(store, {
            mode:               RUN_MODES.APPLY,
            claimTypologyInput: claimTypologyInput(calls),
        });

        assert.deepEqual(store.calls.writes, []);
        assert.deepEqual(calls, []);
        assert.equal(second.designs[0].outcome, OUTCOMES.ALREADY_V2);
        assert.equal(second.designs[0].claimTypology, null);
        assert.equal(second.counts.claimTypologies, 0);
        assert.deepEqual({ design: store.documentText(1), typology: store.typology(1) }, afterFirst);
    });

    it("keeps an input hash that was out of date, so the next save requests a generation", async () => {
        const staleHash = v1InputHash(V1, { designCase: { languageCode: "es", contentHash: "sha256:old" } });
        const store = createFakeDesignStore(designs({ inputHash: staleHash }));

        const report = await run(store, {
            mode:               RUN_MODES.APPLY,
            claimTypologyInput: claimTypologyInput(),
        });

        assert.equal(report.designs[0].claimTypology.inputHash, INPUT_HASH_OUTCOMES.OUT_OF_DATE);
        assert.equal(store.typology(1).inputHash, staleHash);
        assert.equal(store.typology(1).document.typologies[0].questionId,
            store.document(1).phases[0].items[0].key);
    });

    it("keeps the hash of a generation in flight without computing the input", async () => {
        const calls = [];
        const store = createFakeDesignStore(designs({ status: "processing" }));

        const report = await run(store, {
            mode:               RUN_MODES.APPLY,
            claimTypologyInput: claimTypologyInput(calls),
        });

        assert.deepEqual(calls, []);
        assert.equal(report.designs[0].claimTypology.inputHash, INPUT_HASH_OUTCOMES.IN_FLIGHT);
        assert.equal(store.typology(1).inputHash, v1InputHash(V1));
        assert.equal(store.typology(1).status, "processing");
        assert.equal(report.designs[0].claimTypology.outcome, TYPOLOGY_OUTCOMES.REWRITTEN);
    });

    it("keeps the hash when the typology's input no longer applies", async () => {
        const store = createFakeDesignStore([{ ...designs()[0], caseId: null }]);

        const report = await run(store, {
            mode:               RUN_MODES.APPLY,
            claimTypologyInput: claimTypologyInput(),
        });

        assert.equal(report.designs[0].claimTypology.inputHash, INPUT_HASH_OUTCOMES.NOT_APPLICABLE);
        assert.equal(store.typology(1).inputHash, v1InputHash(V1));
    });

    it("leaves a typology stored between the read and the write, and still converts its design", async () => {
        const newer = { schemaVersion: "claim-typology/v1", typologies: [] };
        let store = null;
        store = createFakeDesignStore(designs(), {
            beforeWrite: async () => store.storeTypology(1, { document: newer, inputHash: "sha256:new" }),
        });

        const report = await run(store, {
            mode:               RUN_MODES.APPLY,
            claimTypologyInput: claimTypologyInput(),
        });

        assert.equal(report.designs[0].outcome, OUTCOMES.CONVERTED);
        assert.equal(report.designs[0].claimTypology.outcome, TYPOLOGY_OUTCOMES.CHANGED_CONCURRENTLY);
        assert.equal(report.counts.claimTypologiesRewritten, 0);
        assert.deepEqual(store.typology(1), { status: "ready", inputHash: "sha256:new", document: newer });
    });

    it("writes no typology for a design saved between the read and the write", async () => {
        let store = null;
        store = createFakeDesignStore(designs(), {
            beforeWrite: async () => store.save(1, { ...V1, description: "Saved meanwhile" }),
        });
        const before = store.typology(1);

        const report = await run(store, {
            mode:               RUN_MODES.APPLY,
            claimTypologyInput: claimTypologyInput(),
        });

        assert.equal(report.designs[0].outcome, OUTCOMES.CHANGED_CONCURRENTLY);
        assert.equal(report.designs[0].claimTypology.outcome, TYPOLOGY_OUTCOMES.CHANGED_CONCURRENTLY);
        assert.deepEqual(store.typology(1), before);
    });

    it("leaves a typology that names no question by position", async () => {
        const store = createFakeDesignStore(designs({
            document: { schemaVersion: "claim-typology/v1", typologies: [{ questionId: "x", types: [] }] },
        }));

        const report = await run(store, { mode: RUN_MODES.APPLY });

        assert.equal(report.designs[0].outcome, OUTCOMES.CONVERTED);
        assert.equal(report.designs[0].claimTypology, null);
        assert.equal(store.typology(1).inputHash, v1InputHash(V1));
    });

    it("needs claimTypologyInput to rewrite a ready typology", async () => {
        const store = createFakeDesignStore(designs());
        await assert.rejects(run(store, { mode: RUN_MODES.APPLY }), TypeError);
        assert.deepEqual(store.calls.writes, []);
    });
});
