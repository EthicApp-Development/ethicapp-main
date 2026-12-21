import assert from "node:assert/strict";
import test from "node:test";
import { hashAnalysisInput, sha256Text } from "../../../helpers/analysis-input-hash.js";
import { designV2, itemKey } from "../../../helpers/__tests__/design-v2-analysis-fixtures.mjs";
import {
    buildMockDesignAnalysis,
    designAnalysisInput,
    getUiTranslations,
    MOCK_DESIGN_ANALYSIS_SCHEMA,
    register,
} from "../mock-design-analysis.adapter.js";

const JOB_ID = "f1a2b3c4-0000-4000-8000-000000000091";

const TUTOR = { externalServices: { enabledServiceIds: ["argumentation-tutor-system"] } };

const designWith = designV2;

const DESIGN = designWith([
    { ...TUTOR, questions: ["Should Ana report it?", " ", "Why?"] },
    { questions: ["Not discussed with the tutor."] },
    { ...TUTOR, questions: [{ q_text: "**Who** is responsible?", q_text_content_type: "text/markdown" }] },
]);

const DESIGN_CASE = { id: 42, title: "A case", languageCode: "es", contentHash: "sha256:pdf" };

// ─── input ───────────────────────────────────────────────────────────────────

test("designAnalysisInput: selects the tutor questions, identified by item key (#1330)", () => {
    const { input, hash } = designAnalysisInput({ design: DESIGN, designCase: DESIGN_CASE });

    assert.deepEqual(input.case, { languageCode: "es", contentHash: "sha256:pdf" });
    assert.deepEqual(input.questions.map(({ id, phaseNumber, questionNumber, text }) => [
        id, phaseNumber, questionNumber, text,
    ]), [
        [itemKey(1, 1), 1, 1, "Should Ana report it?"],
        [itemKey(1, 3), 1, 3, "Why?"],
        [itemKey(3, 1), 3, 1, "Who is responsible?"],
    ]);
    assert.equal(input.questions[0].textHash, sha256Text("Should Ana report it?"));
    assert.equal(hash, hashAnalysisInput({
        case:      input.case,
        questions: input.questions.map(({ id, phaseNumber, questionNumber, textHash }) => ({
            id, phaseNumber, questionNumber, textHash,
        })),
    }));
});

test("designAnalysisInput: declines without a case or without tutor questions", () => {
    assert.equal(designAnalysisInput({ design: DESIGN, designCase: null }), null);
    assert.equal(designAnalysisInput({
        design:     designWith([{ questions: ["No tutor here."] }]),
        designCase: DESIGN_CASE,
    }), null);
    assert.equal(designAnalysisInput({
        design:     designWith([{ ...TUTOR, questions: [""] }]),
        designCase: DESIGN_CASE,
    }), null);
});

test("designAnalysisInput: the hash changes with a question, its position, the case or its language only", () => {
    const hashOf = (design, designCase = DESIGN_CASE) =>
        designAnalysisInput({ design, designCase }).hash;
    const base = hashOf(DESIGN);

    assert.equal(hashOf(structuredClone(DESIGN)), base, "the same content, the same hash");
    assert.equal(hashOf(DESIGN, { ...DESIGN_CASE, id: 99, title: "Copy" }), base,
        "a copied case keeps the hash");

    const edited = structuredClone(DESIGN);
    edited.phases[0].items[2].definition.q_text = "Why not?";
    assert.notEqual(hashOf(edited), base);

    const untouchedPhase = structuredClone(DESIGN);
    untouchedPhase.phases[1].items[0].definition.q_text = "Changed outside the tutor.";
    assert.equal(hashOf(untouchedPhase), base, "phases without the tutor do not count");

    const timed = structuredClone(DESIGN);
    timed.phases[0].durationMinutes = 15;
    assert.equal(hashOf(timed), base, "a phase duration does not make the analysis stale (#1107)");

    const moved = structuredClone(DESIGN);
    moved.phases[0].items.reverse();
    assert.notEqual(hashOf(moved), base, "the document lists positions, so moving an item runs it again");

    assert.notEqual(hashOf(DESIGN, { ...DESIGN_CASE, contentHash: "sha256:other" }), base);
    assert.notEqual(hashOf(DESIGN, { ...DESIGN_CASE, languageCode: "en" }), base);
});

// ─── document ────────────────────────────────────────────────────────────────

test("buildMockDesignAnalysis: counts tutor phases, questions and words", () => {
    const { input } = designAnalysisInput({ design: DESIGN, designCase: DESIGN_CASE });

    const document = buildMockDesignAnalysis(input);

    assert.equal(document.phaseCount, 2);
    assert.equal(document.questionCount, 3);
    assert.deepEqual(document.questions.map(({ id, wordCount }) => [id, wordCount]), [
        [itemKey(1, 1), 4],
        [itemKey(1, 3), 1],
        [itemKey(3, 1), 3],
    ]);
});

test("getUiTranslations: Spanish and English texts", async () => {
    const translations = await getUiTranslations();

    assert.deepEqual(Object.keys(translations).sort(), ["en_US", "es_CL"]);
    for (const locale of ["es_CL", "en_US"]) {
        assert.ok(translations[locale].label);
        assert.ok(translations[locale].description);
    }
});

// ─── design-created and design-updated ───────────────────────────────────────

function makeDesignAnalyses({ processing = { status: "processing", jobId: JOB_ID }, complete } = {}) {
    const calls = [];
    const designAnalyses = {
        markProcessing: async args => {
            calls.push({ name: "markProcessing", args });
            return processing;
        },
        complete: complete ?? (async args => {
            calls.push({ name: "complete", args });
            return { status: "ready" };
        }),
        fail: async args => {
            calls.push({ name: "fail", args });
            return { status: "failed" };
        },
    };

    return { designAnalyses, calls };
}

async function runDesignHook(designAnalyses, context, hookName = "design-updated") {
    const subscribers = new Map();
    await register({ subscribe: (hookName, handler) => subscribers.set(hookName, handler), designAnalyses });

    const results = [];
    await subscribers.get(hookName)(
        { designId: 5, jobId: JOB_ID, ...context },
        { callback: async result => { results.push(result); } }
    );
    return results;
}

test("design hooks: subscribes to design-created and design-updated", async () => {
    const subscribed = [];
    await register({
        subscribe:      hookName => subscribed.push(hookName),
        designAnalyses: makeDesignAnalyses().designAnalyses,
    });

    assert.deepEqual(subscribed, ["design-created", "design-updated"]);
});

test("design hooks: stores the analysis of the input it was dispatched with", async () => {
    const { input } = designAnalysisInput({ design: DESIGN, designCase: DESIGN_CASE });
    const dispatches = [
        ["design-created", "created"],
        ["design-updated", "updated"],
        ["design-updated", "generate"],
    ];

    for (const [hookName, trigger] of dispatches) {
        const { designAnalyses, calls } = makeDesignAnalyses();

        const context = { trigger, analysisInput: input };
        const results = await runDesignHook(designAnalyses, context, hookName);

        assert.deepEqual(calls, [
            { name: "markProcessing", args: { designId: 5, jobId: JOB_ID } },
            {
                name: "complete",
                args: {
                    jobId:          JOB_ID,
                    documentSchema: MOCK_DESIGN_ANALYSIS_SCHEMA,
                    document:       buildMockDesignAnalysis(input),
                },
            },
        ], trigger);
        assert.deepEqual(results, [{ hook: hookName, status: "completed", designId: 5 }], trigger);
    }
});

test("design hooks: skips a generation that is no longer reserved", async () => {
    const { designAnalyses, calls } = makeDesignAnalyses({ processing: null });

    const results = await runDesignHook(designAnalyses, { analysisInput: { questions: [] } });

    assert.deepEqual(calls.map(call => call.name), ["markProcessing"]);
    assert.equal(results[0].status, "skipped");
});

test("design hooks: a superseded job's result is not stored", async () => {
    const { designAnalyses } = makeDesignAnalyses({ complete: async () => null });

    const results = await runDesignHook(designAnalyses, { analysisInput: { questions: [] } });

    assert.equal(results[0].status, "skipped");
});

test("design hooks: fails a generation without input, and one whose storage fails", async () => {
    const missing = makeDesignAnalyses();
    const missingResults = await runDesignHook(missing.designAnalyses, {});
    assert.deepEqual(missing.calls[1], {
        name: "fail",
        args: {
            jobId:        JOB_ID,
            errorCode:    "missing-input",
            errorMessage: "The generation carries no analysis input.",
        },
    });
    assert.equal(missingResults[0].status, "failed");

    const broken = makeDesignAnalyses({ complete: async () => { throw new Error("db down"); } });
    const brokenResults = await runDesignHook(broken.designAnalyses, { analysisInput: { questions: [] } });
    assert.equal(broken.calls[1].name, "fail");
    assert.equal(broken.calls[1].args.errorCode, "adapter-error");
    assert.deepEqual(brokenResults, [{ hook: "design-updated", status: "failed", error: "db down" }]);
});
