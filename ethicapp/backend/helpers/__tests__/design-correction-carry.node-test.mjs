// Carrying a correction of a running activity to its library design (epic
// #1414 decision 4, #1420, wave 3 contract 13): the matching rules by phase
// and item key for text, instructions and structural corrections, with their
// skip reasons, and the carrier's answers (design not found, not editable,
// nothing to save, a refused or failed save, a design changed since the
// launch, #1434). The save itself is a fake here;
// structural-corrections.integration-test.mjs saves a real design.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { setImmediate } from "node:timers";

import {
    CARRY_SKIP_REASONS,
    applyCorrectionToDesign,
    createAfterCorrectionCommit,
    createDesignCorrectionCarrier,
} from "../design-correction-carry.js";
import {
    designKey,
    designPhase,
    designV2,
    semanticDifferentialItem,
} from "./phase-start-design-fixtures.mjs";

const PHASE = designKey(1);
const OTHER_PHASE = designKey(2);
const [A, B, C, D] = [designKey(11), designKey(12), designKey(13), designKey(14)];
const TEACHER_ID = 5;

function item(key, text = `Question ${key.slice(-2)}`, definition = {}) {
    return semanticDifferentialItem(key, text, definition);
}

function design(items = [item(A), item(B), item(C)], fields = {}) {
    return designV2([
        designPhase(PHASE, { instructions: "Answer.", items, ...fields }),
        designPhase(OTHER_PHASE, { instructions: "Discuss.", items: [item(D)] }),
    ]);
}

function textCorrection(fields = {}) {
    const before = item(A).definition;
    return {
        kind:          "item-instance",
        phaseKey:      PHASE,
        itemKey:       A,
        before,
        after:         { ...before, q_text: "Corrected", l_pole: "Never" },
        changedFields: ["l_pole", "q_text"],
        ...fields,
    };
}

// A structural correction of the first phase, from `beforeItems` to
// `afterItems`, with the classifier's item changes.
function structural(beforeItems, afterItems, itemChanges, phaseFields = {}) {
    return {
        kind:        "phase-items",
        phaseKey:    PHASE,
        beforePhase: designPhase(PHASE, { items: beforeItems, ...phaseFields }),
        afterPhase:  designPhase(PHASE, { items: afterItems, ...phaseFields }),
        itemChanges: { added: [], removed: [], reordered: false, changed: [], ...itemChanges },
    };
}

describe("applyCorrectionToDesign: text corrections", () => {
    it("changes only the corrected fields of a design item that still has the old text", () => {
        const source = design([item(A, "Question 11", { points: 5 }), item(B)]);
        const { document, applied, skipped } = applyCorrectionToDesign(source, textCorrection());

        assert.deepEqual(applied, [{ phaseKey: PHASE, itemKey: A }]);
        assert.deepEqual(skipped, []);
        const corrected = document.phases[0].items[0].definition;
        assert.equal(corrected.q_text, "Corrected");
        assert.equal(corrected.l_pole, "Never");
        assert.equal(corrected.points, 5, "a field the correction did not touch stays the design's");
        assert.equal(source.phases[0].items[0].definition.q_text, "Question 11", "pure");
    });

    it("skips an item whose text changed in the design, or that the design lost", () => {
        const edited = design([item(A, "Edited in the library"), item(B)]);
        const lost = design([item(B)]);
        const snapshotItem = { ...textCorrection(), kind: "snapshot-item" };

        const changed = applyCorrectionToDesign(edited, snapshotItem);
        const missing = applyCorrectionToDesign(lost, textCorrection());

        assert.deepEqual(changed.skipped,
            [{ phaseKey: PHASE, itemKey: A, reason: CARRY_SKIP_REASONS.ITEM_CHANGED }]);
        assert.equal(changed.document, edited, "nothing applied leaves the document");
        assert.deepEqual(missing.skipped,
            [{ phaseKey: PHASE, itemKey: A, reason: "item-missing" }]);
    });

    it("skips a phase the design no longer has", () => {
        const result = applyCorrectionToDesign(design(),
            textCorrection({ phaseKey: designKey(99) }));
        assert.deepEqual(result.applied, []);
        assert.deepEqual(result.skipped,
            [{ phaseKey: designKey(99), itemKey: A, reason: "phase-missing" }]);
    });
});

describe("applyCorrectionToDesign: instructions", () => {
    const correction = {
        kind:     "phase-instructions",
        phaseKey: PHASE,
        before:   { instructions: "Answer.", instructionsContentType: "text/plain", hasInstructions: true },
        after:    {
            instructions: "**Answer**.", instructionsContentType: "text/markdown", hasInstructions: true,
        },
    };

    it("applies when the design phase has the activity's instructions and content type", () => {
        const { document, applied } = applyCorrectionToDesign(design(), correction);
        assert.deepEqual(applied, [{ phaseKey: PHASE, instructions: true }]);
        assert.equal(document.phases[0].instructions, "**Answer**.");
        assert.equal(document.phases[0].instructionsContentType, "text/markdown");
    });

    it("skips instructions the library changed, or a missing phase", () => {
        const edited = applyCorrectionToDesign(design(undefined, { instructions: "Read." }),
            correction);
        const missing = applyCorrectionToDesign(design(),
            { ...correction, phaseKey: designKey(99) });
        assert.deepEqual(edited.skipped,
            [{ phaseKey: PHASE, instructions: true, reason: "phase-changed" }]);
        assert.deepEqual(missing.skipped,
            [{ phaseKey: designKey(99), instructions: true, reason: "phase-missing" }]);
    });

    it("carries turning the instructions off, keeping their text (#1491)", () => {
        const off = {
            ...correction,
            after: { instructions: "Answer.", instructionsContentType: "text/plain", hasInstructions: false },
        };
        const { document, applied } = applyCorrectionToDesign(design(), off);
        assert.deepEqual(applied, [{ phaseKey: PHASE, instructions: true }]);
        assert.equal(document.phases[0].hasInstructions, false);
        assert.equal(document.phases[0].instructions, "Answer.");
    });

    it("carries turning the instructions on, writing no hasInstructions (#1491)", () => {
        const on = {
            ...correction,
            before: { instructions: "", instructionsContentType: "text/plain", hasInstructions: false },
            after:  { instructions: "Read.", instructionsContentType: "text/plain", hasInstructions: true },
        };
        const { document, applied } = applyCorrectionToDesign(
            design(undefined, { instructions: "", hasInstructions: false }), on);
        assert.deepEqual(applied, [{ phaseKey: PHASE, instructions: true }]);
        assert.equal(Object.hasOwn(document.phases[0], "hasInstructions"), false);
        assert.equal(document.phases[0].instructions, "Read.");
    });

    it("skips a design phase whose instructions choice changed since the launch (#1491)", () => {
        const { skipped } = applyCorrectionToDesign(design(undefined, { hasInstructions: false }),
            correction);
        assert.deepEqual(skipped, [{ phaseKey: PHASE, instructions: true, reason: "phase-changed" }]);
    });
});

describe("applyCorrectionToDesign: structural corrections", () => {
    it("applies changed, removed and added items and the new order to a design like the "
        + "snapshot", () => {
        const before = [item(A), item(B), item(C)];
        const after = [item(C), item(A, "Question 11", { points: 5 }), item(D, "New")];
        const correction = structural(before, after, {
            added:     [D],
            removed:   [B],
            reordered: true,
            changed:   [{ key: A, kind: "structural", changedFields: ["points"] }],
        }, { externalServices: { enabledServiceIds: ["tutor"], contextItemKeys: [A, B] } });
        const source = design(before,
            { externalServices: { enabledServiceIds: ["tutor"], contextItemKeys: [A, B] } });

        const { document, applied, skipped } = applyCorrectionToDesign(source, correction);

        assert.deepEqual(skipped, []);
        assert.deepEqual(applied, [
            { phaseKey: PHASE, itemKey: A },
            { phaseKey: PHASE, itemKey: B },
            { phaseKey: PHASE, itemKey: D },
            { phaseKey: PHASE, order: true },
        ]);
        assert.deepEqual(document.phases[0].items, after);
        assert.deepEqual(document.phases[0].externalServices.contextItemKeys, [A],
            "a removed item leaves the services' context");
        assert.deepEqual(document.phases[1], source.phases[1]);
    });

    it("skips a changed or removed item the library edited, and keeps it in place", () => {
        const before = [item(A), item(B), item(C)];
        const after = [item(A, "Question 11", { points: 5 }), item(C)];
        const correction = structural(before, after, {
            removed: [B],
            changed: [{ key: A, kind: "structural", changedFields: ["points"] }],
        });
        const source = design([item(A, "Library text"), item(B, "Library B"), item(C)]);

        const { document, applied, skipped } = applyCorrectionToDesign(source, correction);

        assert.deepEqual(applied, []);
        assert.deepEqual(skipped, [
            { phaseKey: PHASE, itemKey: A, reason: "item-changed" },
            { phaseKey: PHASE, itemKey: B, reason: "item-changed" },
        ]);
        assert.equal(document, source);
    });

    it("keeps a removal it skips at its place when the rest applies", () => {
        const before = [item(A), item(B), item(C)];
        const after = [item(A), item(C, "Question 13", { points: 3 })];
        const correction = structural(before, after, {
            removed: [B],
            changed: [{ key: C, kind: "structural", changedFields: ["points"] }],
        });
        const source = design([item(A), item(B, "Library B"), item(C)]);

        const { document, skipped } = applyCorrectionToDesign(source, correction);

        assert.deepEqual(skipped, [{ phaseKey: PHASE, itemKey: B, reason: "item-changed" }]);
        assert.deepEqual(document.phases[0].items.map(entry => entry.key), [A, B, C]);
        assert.equal(document.phases[0].items[2].definition.points, 3);
    });

    it("skips added items and the order when the design phase has other items", () => {
        const before = [item(A), item(B)];
        const after = [item(B), item(A, "Question 11", { points: 5 }), item(D)];
        const correction = structural(before, after, {
            added:     [D],
            reordered: true,
            changed:   [{ key: A, kind: "structural", changedFields: ["points"] }],
        });
        // The library added C since the launch.
        const source = design([item(A), item(B), item(C)]);

        const { document, applied, skipped } = applyCorrectionToDesign(source, correction);

        assert.deepEqual(applied, [{ phaseKey: PHASE, itemKey: A }]);
        assert.deepEqual(skipped, [
            { phaseKey: PHASE, itemKey: D, reason: "phase-changed" },
            { phaseKey: PHASE, order: true, reason: "phase-changed" },
        ]);
        assert.deepEqual(document.phases[0].items.map(entry => entry.key), [A, B, C]);
        assert.equal(document.phases[0].items[0].definition.points, 5);
    });

    it("skips the whole phase when its removals would empty the design's context items",
        () => {
            const before = [item(A), item(B), item(C)];
            const after = [item(A), item(C, "Question 13", { points: 3 })];
            const correction = structural(before, after, {
                removed: [B],
                changed: [{ key: C, kind: "structural", changedFields: ["points"] }],
            });
            // The library names only B as context; the activity named A and B.
            const source = design(before,
                { externalServices: { enabledServiceIds: ["tutor"], contextItemKeys: [B] } });

            const { document, applied, skipped } = applyCorrectionToDesign(source, correction);

            assert.deepEqual(applied, []);
            assert.deepEqual(skipped, [
                { phaseKey: PHASE, itemKey: C, reason: "phase-changed" },
                { phaseKey: PHASE, itemKey: B, reason: "phase-changed" },
            ]);
            assert.equal(document, source);
        });

    it("skips an item the design lost, and everything in a phase it lost", () => {
        const before = [item(A), item(B)];
        const correction = structural(before, [item(A)], { removed: [B] });

        const lostItem = applyCorrectionToDesign(design([item(A)]), correction);
        const lostPhase = applyCorrectionToDesign(design(),
            { ...correction, phaseKey: designKey(99) });

        assert.deepEqual(lostItem.skipped, [{ phaseKey: PHASE, itemKey: B, reason: "item-missing" }]);
        assert.deepEqual(lostPhase.skipped,
            [{ phaseKey: designKey(99), itemKey: B, reason: "phase-missing" }]);
    });
});

describe("createDesignCorrectionCarrier", () => {
    const row = {
        id: 40, creator: TEACHER_ID, design: design(), content_revision: 3, design_revision: 3,
    };

    function carrier({ read = async () => row, update } = {}) {
        const saves = [];
        const logged = [];
        const instance = createDesignCorrectionCarrier({
            readActivityDesign: read,
            updateDesign:       update ?? (async (save) => {
                saves.push(save);
                return { saved: true, warnings: [], caseInputs: [] };
            }),
            logger: {
                warn:  (...args) => logged.push(args),
                error: (...args) => logged.push(args),
            },
        });
        return { instance, saves, logged };
    }

    const correction = { ...textCorrection(), sessionId: 10, teacherId: TEACHER_ID };

    it("saves the corrected design for the teacher through the design save path", async () => {
        const { instance, saves } = carrier();

        const result = await instance.carryCorrection(correction);

        assert.deepEqual(result, { applied: [{ phaseKey: PHASE, itemKey: A }], skipped: [] });
        assert.equal(saves.length, 1);
        assert.equal(saves[0].designId, 40);
        assert.equal(saves[0].userId, TEACHER_ID);
        assert.equal(saves[0].document.phases[0].items[0].definition.q_text, "Corrected");
        assert.deepEqual(saves[0].validation.completenessErrors, []);
        assert.equal(Object.hasOwn(saves[0], "requestedCaseId"), false,
            "the case, visibility, license and language stay the stored ones");
        assert.deepEqual(saves[0].carry, { sessionId: 10, expectedRevision: 3 },
            "the save checks the revision it was read at");
    });

    // Epic #1414 decision 9 (#1434).
    it("answers design-changed and saves nothing when the design changed since the launch",
        async () => {
            // Edited by hand: another phase's instructions, or a parameter;
            // the corrected item itself is untouched.
            const edited = design();
            edited.phases[1].instructions = "Edited by hand.";
            for (const read of [
                async () => ({ ...row, design: edited, content_revision: 4 }),
                async () => ({ ...row, content_revision: 4 }),
            ]) {
                const { instance, saves } = carrier({ read });
                assert.deepEqual(await instance.carryCorrection(correction),
                    { error: "design-changed" });
                assert.deepEqual(saves, []);
            }
        });

    it("does not carry for an activity launched before V60", async () => {
        const { instance, saves } = carrier({ read: async () => ({ ...row, design_revision: null }) });
        assert.deepEqual(await instance.carryCorrection(correction), { error: "design-changed" });
        assert.deepEqual(saves, []);
    });

    it("carries a second correction of the same activity once the first was carried",
        async () => {
            // The first carry stored the design's new revision in the activity.
            let stored = { ...row };
            const { instance, saves } = carrier({
                read:   async () => stored,
                update: async (save) => {
                    saves.push(save);
                    stored = {
                        ...stored, design:           save.document,
                        content_revision: stored.content_revision + 1,
                        design_revision:  stored.content_revision + 1,
                    };
                    return { saved: true, warnings: [], caseInputs: [], contentRevision: 4 };
                },
            });
            const second = {
                ...textCorrection({
                    before:        correction.after,
                    after:         { ...correction.after, q_text: "Again" },
                    changedFields: ["q_text"],
                }),
                sessionId: 10,
                teacherId: TEACHER_ID,
            };

            assert.equal((await instance.carryCorrection(correction)).applied.length, 1);
            assert.equal((await instance.carryCorrection(second)).applied.length, 1);
            assert.deepEqual(saves.map(save => save.carry.expectedRevision), [3, 4]);
            assert.equal(saves[1].document.phases[0].items[0].definition.q_text, "Again");
        });

    it("answers design-changed when the save finds the revision moved", async () => {
        const { instance, logged } = carrier({
            update: async () => ({ saved: false, reason: "design-changed" }),
        });
        assert.deepEqual(await instance.carryCorrection(correction), { error: "design-changed" });
        assert.equal(logged.length, 0);
    });

    it("saves nothing when nothing applies", async () => {
        const { instance, saves } = carrier({
            read: async () => ({ ...row, design: design([item(A, "Edited"), item(B)]) }),
        });
        const result = await instance.carryCorrection(correction);
        assert.deepEqual(result.applied, []);
        assert.equal(result.skipped[0].reason, "item-changed");
        assert.deepEqual(saves, []);
    });

    it("answers a missing design and another teacher's", async () => {
        const missing = carrier({ read: async () => null });
        const foreign = carrier({ read: async () => ({ ...row, creator: 99 }) });

        assert.deepEqual(await missing.instance.carryCorrection(correction),
            { error: "design-not-found" });
        assert.deepEqual(await foreign.instance.carryCorrection(correction),
            { error: "design-not-editable" });
        assert.deepEqual([...missing.saves, ...foreign.saves], []);
    });

    it("answers a refused, vanished or failing save, and logs it", async () => {
        const refused = carrier({
            update: async () => ({
                saved: false, refusal: { status: 400, body: { code: "MISSING_CASE_INPUTS" } },
            }),
        });
        const vanished = carrier({
            update: async () => ({ saved: false, refusal: { status: 404, body: {} } }),
        });
        const failing = carrier({
            update: async () => {
                throw new Error("down");
            },
        });

        assert.deepEqual(await refused.instance.carryCorrection(correction),
            { error: "design-save-failed" });
        assert.deepEqual(await vanished.instance.carryCorrection(correction),
            { error: "design-not-found" });
        assert.deepEqual(await failing.instance.carryCorrection(correction),
            { error: "design-save-failed" });
        assert.equal(refused.logged.length + vanished.logged.length + failing.logged.length, 3);
    });

    it("refuses to save a document design validation refuses", async () => {
        const { instance, saves, logged } = carrier({
            read: async () => ({ ...row, design: { ...design(), title: 7 } }),
        });
        assert.deepEqual(await instance.carryCorrection(correction),
            { error: "design-save-failed" });
        assert.deepEqual(saves, []);
        assert.equal(logged.length, 1);
    });
});

// Wave 3 review M1: every committed correction offers the design's analyses
// to its activity, in the background, whether or not it is carried.
describe("createAfterCorrectionCommit", () => {
    function hook({ offerAnalyses } = {}) {
        const calls = [];
        const warnings = [];
        const afterCommit = createAfterCorrectionCommit({
            carrier: {
                carryCorrection: async (correction) => {
                    calls.push(["carry", correction.sessionId]);
                    return { applied: [], skipped: [] };
                },
            },
            offerAnalyses: offerAnalyses ?? (async ({ sessionId }) => {
                calls.push(["offer", sessionId]);
            }),
            logger: { warn: (...args) => warnings.push(args) },
        });
        return { afterCommit, calls, warnings };
    }

    const settled = () => new Promise(resolve => setImmediate(resolve));

    it("carries when asked, then offers the analyses", async () => {
        const { afterCommit, calls } = hook();

        assert.deepEqual(await afterCommit({ sessionId: 10, applyToDesign: true }),
            { applied: [], skipped: [] });
        await settled();
        assert.deepEqual(calls, [["carry", 10], ["offer", 10]]);
    });

    it("offers the analyses of a correction that is not carried", async () => {
        const { afterCommit, calls } = hook();

        assert.equal(await afterCommit({ sessionId: 11, applyToDesign: false }), undefined);
        await settled();
        assert.deepEqual(calls, [["offer", 11]]);
    });

    it("does not wait for the offer, and logs its failure", async () => {
        let release;
        const pending = new Promise((resolve) => {
            release = resolve;
        });
        const waiting = hook({ offerAnalyses: () => pending });
        assert.equal(await waiting.afterCommit({ sessionId: 12 }), undefined,
            "answered while the offer runs");
        release();

        const failing = hook({ offerAnalyses: async () => {
            throw new Error("down");
        } });
        await failing.afterCommit({ sessionId: 13 });
        await settled();
        assert.equal(failing.warnings.length, 1);
    });
});
