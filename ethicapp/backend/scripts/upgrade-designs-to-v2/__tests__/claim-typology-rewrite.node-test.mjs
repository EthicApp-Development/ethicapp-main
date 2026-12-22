// The rewrite of a stored claim typology at the cutover (#1350, decision G):
// positional unit ids to the keys of the converted items, a typology whose
// text hash no longer matches kept and reported, and the input hash replaced
// by the v2 builder's only when the stored one is the v1 builder's hash of
// the same input.
/* global structuredClone */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { upgradeDesignV1ToV2 } from "../../../services/design-upgrade/upgrade-design-v1-to-v2.js";
import { hashAnalysisInput, sha256Text } from "../../../helpers/analysis-input-hash.js";
import { selectQuestionUnits } from "../../../helpers/design-analysis-units.js";
import { findQuestionTypology } from "../../../helpers/tutor-claim-typology.js";
import {
    INPUT_HASH_OUTCOMES,
    KEPT_UNIT_REASONS,
    hasLegacyUnits,
    itemKeyInputHash,
    planClaimTypologyRewrite,
    positionalInputHash,
    rewriteTypologyUnits,
    rewrittenInputHash,
} from "../claim-typology-rewrite.js";
import { legacyQuestionPositions } from "../legacy-question-positions.js";
import {
    TUTOR_SERVICE,
    legacyTypologyDocument,
    tutorDesignV1,
    typologyInputOf,
    v1InputHash,
} from "./claim-typology-fixtures.mjs";

function converted(v1 = tutorDesignV1()) {
    const { document } = upgradeDesignV1ToV2(v1);
    return { v1, v2: document, positions: legacyQuestionPositions(v1, document) };
}

describe("hasLegacyUnits", () => {
    it("tells a typology by position from one by item key", () => {
        const { v1, v2 } = converted();
        assert.equal(hasLegacyUnits(legacyTypologyDocument(v1)), true);
        const byKey = { typologies: [{ questionId: v2.phases[0].items[0].key }] };
        assert.equal(hasLegacyUnits(byKey), false);
        assert.equal(hasLegacyUnits({ typologies: [] }), false);
        assert.equal(hasLegacyUnits(null), false);
    });
});

describe("rewriteTypologyUnits", () => {
    it("names each question by the key of the item at its v1 position", () => {
        const { v1, v2, positions } = converted();
        const stored = legacyTypologyDocument(v1);
        const before = structuredClone(stored);

        const result = rewriteTypologyUnits(stored, positions);

        assert.deepEqual(stored, before, "the stored document is not changed in place");
        assert.equal(result.units, 3);
        assert.equal(result.rewrittenUnits, 3);
        assert.deepEqual(result.keptUnits, []);
        assert.deepEqual(result.document.typologies.map(({ questionId, phaseId }) => [questionId, phaseId]), [
            [v2.phases[0].items[0].key, v2.phases[0].key],
            [v2.phases[0].items[2].key, v2.phases[0].key],
            [v2.phases[1].items[0].key, v2.phases[1].key],
        ]);
        assert.deepEqual(result.document.typologies[0].types, stored.typologies[0].types);
        assert.equal(result.document.language, "es_CL");

        // The tutor finds each question's typology in the converted design.
        for (const unit of selectQuestionUnits(v2, { serviceIds: [TUTOR_SERVICE] })) {
            assert.equal(findQuestionTypology(result.document, unit).reason, null, unit.id);
        }
    });

    it("keeps the positional id of a typology that would not match, and says why", () => {
        const { v1, positions } = converted();
        const stored = legacyTypologyDocument(v1, { textOf: { "p1-q3": "An older third question" } });
        stored.typologies[2].questionTextHash = null;
        stored.typologies.push(
            { questionId: "p1-q2", types: [], questionTextHash: sha256Text("") },
            { questionId: "p9-q1", types: [], questionTextHash: sha256Text("Gone") },
        );

        const result = rewriteTypologyUnits(stored, positions);

        assert.equal(result.units, 5);
        assert.equal(result.rewrittenUnits, 1);
        assert.deepEqual(result.keptUnits, [
            { unitId: "p1-q3", reason: KEPT_UNIT_REASONS.TEXT_CHANGED },
            { unitId: "p3-q2", reason: KEPT_UNIT_REASONS.NO_TEXT_HASH },
            { unitId: "p1-q2", reason: KEPT_UNIT_REASONS.NO_QUESTION },
            { unitId: "p9-q1", reason: KEPT_UNIT_REASONS.NO_QUESTION },
        ]);
        assert.deepEqual(
            result.document.typologies.slice(1).map(({ questionId }) => questionId),
            ["p1-q3", "p3-q2", "p1-q2", "p9-q1"],
        );
        assert.equal(result.document.typologies[1].phaseId, 1);
    });

    it("leaves ids that are already item keys, and adds no phaseId", () => {
        const { v2, positions } = converted();
        const key = v2.phases[0].items[0].key;
        const stored = {
            schemaVersion: "claim-typology/v1",
            typologies:    [
                { questionId: key, phaseId: v2.phases[0].key, types: [] },
                { questionId: "p1-q1", types: [], questionTextHash: sha256Text("First question") },
            ],
        };

        const result = rewriteTypologyUnits(stored, positions);

        assert.equal(result.units, 1);
        assert.equal(result.document.typologies[0], stored.typologies[0]);
        assert.deepEqual(result.document.typologies[1], {
            questionId: key, types: [], questionTextHash: sha256Text("First question"),
        });
        assert.equal(rewriteTypologyUnits({ typologies: [stored.typologies[0]] }, positions).document
            .typologies[0], stored.typologies[0]);
    });

    it("returns the same document when nothing is rewritten", () => {
        const { positions } = converted();
        const stored = { typologies: [{ questionId: "p9-q9", types: [] }] };
        assert.equal(rewriteTypologyUnits(stored, positions).document, stored);
        assert.deepEqual(rewriteTypologyUnits(null, positions), {
            document: null, units: 0, rewrittenUnits: 0, keptUnits: [],
        });
    });
});

describe("input hashes", () => {
    it("reproduces the v2 builder's hash and the v1 builder's for the same input", async () => {
        const { v1, v2, positions } = converted();
        const analysis = await typologyInputOf({ design: v2 });
        const legacyIdByKey = new Map([...positions].map(([id, { item }]) => [item.key, id]));

        assert.equal(itemKeyInputHash(analysis.input), analysis.hash);
        assert.equal(positionalInputHash(analysis.input, legacyIdByKey), v1InputHash(v1));
        assert.equal(positionalInputHash(analysis.input, new Map()), null);
    });

    it("hashes the evidence inventory as both builders did", () => {
        const evidenceInventory = { schemaVersion: "evidence-inventory/v1", facts: [{ id: "EV1" }] };
        const { v1, v2, positions } = converted();
        const units = selectQuestionUnits(v2, { serviceIds: [TUTOR_SERVICE] });
        const input = {
            case:      { language: "es_CL", contentHash: "sha256:pdf", title: "A case" },
            questions: units,
            evidenceInventory,
        };
        const legacyIdByKey = new Map([...positions].map(([id, { item }]) => [item.key, id]));

        assert.equal(positionalInputHash(input, legacyIdByKey), v1InputHash(v1, { evidenceInventory }));
        assert.equal(itemKeyInputHash(input), hashAnalysisInput({
            case:              { language: "es_CL", contentHash: "sha256:pdf" },
            questions:         units.map(({ id, textHash }) => ({ id, textHash }))
                .sort((a, b) => (a.id < b.id ? -1 : 1)),
            evidenceInventory: hashAnalysisInput(evidenceInventory),
        }));
    });
});

describe("rewrittenInputHash", () => {
    async function setting() {
        const { v1, v2, positions } = converted();
        return { v1, positions, analysis: await typologyInputOf({ design: v2 }) };
    }

    it("stores the v2 builder's hash when the stored one is the v1 hash of the same input", async () => {
        const { v1, positions, analysis } = await setting();
        assert.deepEqual(
            rewrittenInputHash({ status: "ready", storedHash: v1InputHash(v1), analysis, positions }),
            { inputHash: analysis.hash, outcome: INPUT_HASH_OUTCOMES.REWRITTEN },
        );
    });

    it("keeps a hash that is not the v1 hash of the current input", async () => {
        const { v1, positions, analysis } = await setting();
        const otherCase = v1InputHash(v1, { designCase: { languageCode: "es", contentHash: "sha256:old" } });
        for (const storedHash of [otherCase, null, "sha256:other"]) {
            assert.deepEqual(
                rewrittenInputHash({ status: "ready", storedHash, analysis, positions }),
                { inputHash: storedHash, outcome: INPUT_HASH_OUTCOMES.OUT_OF_DATE },
            );
        }
    });

    it("keeps the hash of a generation in flight, whatever the input", async () => {
        const { v1, positions, analysis } = await setting();
        for (const status of ["requested", "processing"]) {
            assert.deepEqual(
                rewrittenInputHash({ status, storedHash: v1InputHash(v1), analysis, positions }),
                { inputHash: v1InputHash(v1), outcome: INPUT_HASH_OUTCOMES.IN_FLIGHT },
            );
        }
    });

    it("keeps the hash when the builder does not apply or its formula is not the known one", async () => {
        const { v1, positions, analysis } = await setting();
        const storedHash = v1InputHash(v1);
        assert.deepEqual(
            rewrittenInputHash({ status: "ready", storedHash, analysis: null, positions }),
            { inputHash: storedHash, outcome: INPUT_HASH_OUTCOMES.NOT_APPLICABLE },
        );
        assert.deepEqual(
            rewrittenInputHash({
                status: "ready", storedHash, analysis: { ...analysis, hash: "sha256:changed" }, positions,
            }),
            { inputHash: storedHash, outcome: INPUT_HASH_OUTCOMES.UNVERIFIED },
        );
        assert.deepEqual(
            rewrittenInputHash({ status: "ready", storedHash, analysis, positions: new Map() }),
            { inputHash: storedHash, outcome: INPUT_HASH_OUTCOMES.UNVERIFIED },
        );
    });
});

describe("planClaimTypologyRewrite", () => {
    it("plans the document and the hash, and reports unit ids and codes only", async () => {
        const { v1, v2, positions } = converted();
        const document = legacyTypologyDocument(v1, { textOf: { "p1-q3": "An older text" } });
        const analysis = await typologyInputOf({ design: v2 });

        const plan = planClaimTypologyRewrite({
            typology: { status: "ready", document, inputHash: v1InputHash(v1) },
            positions,
            analysis,
        });

        assert.equal(plan.write.inputHash, analysis.hash);
        assert.equal(plan.write.document.typologies[0].questionId, v2.phases[0].items[0].key);
        assert.deepEqual(plan.report, {
            status:         "ready",
            units:          3,
            rewrittenUnits: 2,
            keptUnits:      [{ unitId: "p1-q3", reason: KEPT_UNIT_REASONS.TEXT_CHANGED }],
            inputHash:      INPUT_HASH_OUTCOMES.REWRITTEN,
        });
    });

    it("writes nothing when no unit can be rewritten and the hash stays", () => {
        const { positions } = converted();
        const document = { typologies: [{ questionId: "p9-q1", types: [], questionTextHash: "sha256:x" }] };

        const plan = planClaimTypologyRewrite({
            typology: { status: "processing", document, inputHash: "sha256:in-flight" },
            positions,
            analysis: null,
        });

        assert.equal(plan.write, null);
        assert.equal(plan.report.inputHash, INPUT_HASH_OUTCOMES.IN_FLIGHT);
        assert.deepEqual(plan.report.keptUnits, [{ unitId: "p9-q1", reason: KEPT_UNIT_REASONS.NO_QUESTION }]);
    });
});
