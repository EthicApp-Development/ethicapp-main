// The cutover script's core (#1327, epic #1321) over a fake store: the dry
// run writes nothing; apply converts v1 designs in batches, skips v2 ones,
// leaves designs with shape errors unchanged and listed, and a second run
// changes nothing; a design saved between the read and the write is skipped;
// and the report holds codes and paths, never design text or names.
/* global URL, structuredClone */
import assert from "node:assert/strict";
import fs from "node:fs";
import { describe, it } from "node:test";

import { upgradeDesignV1ToV2 } from "../../../services/design-upgrade/upgrade-design-v1-to-v2.js";
import { validateDesignV2Shape } from "../../../services/design-upgrade/design-v2-shape.js";
import { INTERIM_COMPLETENESS_CODES } from "../interim-completeness.js";
import {
    INVALID_DOCUMENT_CODE,
    OUTCOMES,
    REPORT_FORMAT,
    RUN_MODES,
    runDesignUpgrade,
} from "../run-design-upgrade.js";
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

// A v1 design with shape errors: the upgrade repairs every v1 value it
// meets, so the test validates this one design with an extra error.
function upgradeWithMalformedTitle(document) {
    return upgradeDesignV1ToV2(document, {
        validate: upgraded => upgraded.title === MALFORMED_TITLE
            ? [{
                code:    "schema-violation",
                path:    "/title",
                keyword: "maxLength",
                message: `Instance "${MALFORMED_TITLE}" is too long.`,
            }]
            : validateDesignV2Shape(upgraded),
    });
}

function storedDesigns() {
    return [
        { id: 1, document: SEMANTIC_DIFFERENTIAL },
        { id: 2, document: V2 },
        { id: 3, document: { ...SEMANTIC_DIFFERENTIAL, metainfo: { title: MALFORMED_TITLE } } },
        { id: 5, document: RANKING },
        { id: 8, document: incompleteDesign() },
        { id: 9, document: { schemaVersion: "ethicapp-design/v3", title: "x", phases: [] } },
        { id: 12, document: null },
        { id: 13, document: [] },
        { id: 21, document: { ...V2, title: 7 } },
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
        assert.deepEqual(outcomes(report), {
            1:  OUTCOMES.CONVERTIBLE,
            2:  OUTCOMES.ALREADY_V2,
            3:  OUTCOMES.SHAPE_ERRORS,
            5:  OUTCOMES.CONVERTIBLE,
            8:  OUTCOMES.CONVERTIBLE,
            9:  OUTCOMES.SHAPE_ERRORS,
            12: OUTCOMES.SHAPE_ERRORS,
            13: OUTCOMES.SHAPE_ERRORS,
            21: OUTCOMES.SHAPE_ERRORS,
        });
        const { byWarningCode, byShapeErrorCode, byCompletenessCode, ...totals } = report.counts;
        assert.deepEqual(totals, {
            total:               9,
            v1:                  4,
            alreadyV2:           2,
            otherDocuments:      3,
            convertible:         3,
            converted:           0,
            changedConcurrently: 0,
            withShapeErrors:     5,
            incomplete:          2,
        });
        assert.deepEqual(byShapeErrorCode, {
            [INVALID_DOCUMENT_CODE]:      { occurrences: 2, designs: 2 },
            "schema-violation":           { occurrences: 2, designs: 2 },
            "unsupported-schema-version": { occurrences: 1, designs: 1 },
        });
        assert.deepEqual(byCompletenessCode, {
            "empty-text":                                 { occurrences: 1, designs: 1 },
            [INTERIM_COMPLETENESS_CODES.ITEM_TYPE_UNAVAILABLE]: { occurrences: 2, designs: 1 },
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
        });
        assert.deepEqual(byId.get(5).completenessErrors, [0, 1].map(phase => ({
            code: INTERIM_COMPLETENESS_CODES.ITEM_TYPE_UNAVAILABLE,
            path: `/phases/${phase}/items/0/type`,
        })));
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
                "completenessErrors",
            ]);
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
        assert.deepEqual(store.calls.writes, [[1, 5, 8]]);
        for (const id of [1, 5, 8]) {
            const converted = store.document(id);
            assert.equal(converted.schemaVersion, "ethicapp-design/v2");
            assert.deepEqual(validateDesignV2Shape(converted), []);
            assert.equal(Object.hasOwn(converted, "metainfo"), false);
        }
        assert.equal(store.document(1).title, SEMANTIC_DIFFERENTIAL.metainfo.title);
        for (const id of [2, 3, 9, 12, 13, 21]) {
            assert.equal(store.documentText(id), before[id], `design ${id} changed`);
        }
        assert.deepEqual(outcomes(report), {
            1:  OUTCOMES.CONVERTED,
            2:  OUTCOMES.ALREADY_V2,
            3:  OUTCOMES.SHAPE_ERRORS,
            5:  OUTCOMES.CONVERTED,
            8:  OUTCOMES.CONVERTED,
            9:  OUTCOMES.SHAPE_ERRORS,
            12: OUTCOMES.SHAPE_ERRORS,
            13: OUTCOMES.SHAPE_ERRORS,
            21: OUTCOMES.SHAPE_ERRORS,
        });
        assert.equal(report.counts.convertible, 3);
        assert.equal(report.counts.converted, 3);
        assert.equal(report.counts.withShapeErrors, 5);
    });

    it("changes nothing when run a second time", async () => {
        const store = createFakeDesignStore(storedDesigns());
        await run(store, { mode: RUN_MODES.APPLY });
        const afterFirst = snapshot(store, ALL_IDS);
        store.calls.writes.length = 0;

        const second = await run(store, { mode: RUN_MODES.APPLY });

        assert.deepEqual(store.calls.writes, []);
        assert.deepEqual(snapshot(store, ALL_IDS), afterFirst);
        assert.equal(second.counts.alreadyV2, 5);
        assert.equal(second.counts.v1, 1);
        assert.equal(second.counts.convertible, 0);
        assert.equal(second.counts.converted, 0);
        assert.equal(second.counts.incomplete, 2);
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
            "Batch 1: 2 designs read, 2 convertible, 2 written.",
            "Batch 2: 2 designs read, 2 convertible, 2 written.",
            "Batch 3: 1 designs read, 1 convertible, 1 written.",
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
