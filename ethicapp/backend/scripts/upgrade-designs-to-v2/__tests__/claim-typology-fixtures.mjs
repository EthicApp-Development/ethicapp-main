// Fixtures for the claim typology rewrite at the cutover (#1350, decision G):
// a v1 semantic differential design whose phases enable the Argumentation
// Tutor, the typology a generation stored for it before #1330 (positional
// unit ids), the input hash the v1 builder stored with it, and the claim
// typology's real v2 input with a fake registry.
//
// v1InputHash reimplements the v1 builder (case-analyst-claim-typology's
// designAnalysisInput and helpers/design-analysis-units.js before #1361)
// from the v1 document, independently of the code under test.
import { designAnalysisInput } from "../../../external-services/adapters/case-analyst-claim-typology.adapter.js";
import { hashAnalysisInput, sha256Text } from "../../../helpers/analysis-input-hash.js";

export const TYPOLOGY_SERVICE = "case-analyst-claim-typology";
export const TUTOR_SERVICE = "argumentation-tutor-system";
export const TYPOLOGY_CASE = { title: "A case", languageCode: "es", contentHash: "sha256:pdf" };

const question = text => ({
    q_text:     text,
    ans_format: { l_pole: "Left", r_pole: "Right", values: 5, just_required: false },
});

const tutorPhase = (questions, extra = {}) => ({
    mode:               "individual",
    instructions:       "Answer the questions.",
    prevPhasesResponse: [],
    externalServices:   { enabledServiceIds: [TUTOR_SERVICE] },
    questions,
    ...extra,
});

/**
 * A v1 design with tutor phases, whose v1 units are p1-q1, p1-q3 and p3-q2.
 * Its second phase is not an object and the first question of its third
 * phase neither, so the upgrade drops them and p3-q2 becomes the first item
 * of the second v2 phase. p1-q2 is an empty question, which is no unit.
 */
export function tutorDesignV1({ author = "Ana Pérez" } = {}) {
    return {
        type:     "semantic_differential",
        phases:   [
            tutorPhase([question("First question"), question("  "), question("Third question")]),
            null,
            tutorPhase(["not a question", question(" Fifth question ")]),
        ],
        metainfo: { title: "A tutor design", author, email: "ana@example.org" },
    };
}

// The v1 units of a v1 design's tutor phases, as the v1 builder selected them.
function v1Units(design) {
    const units = [];
    design.phases.forEach((phase, phaseIndex) => {
        const enabled = phase?.externalServices?.enabledServiceIds ?? [];
        if (!enabled.includes(TUTOR_SERVICE)) {
            return;
        }
        (Array.isArray(phase.questions) ? phase.questions : []).forEach((item, questionIndex) => {
            const text = typeof item?.q_text === "string" ? item.q_text.trim() : "";
            if (text) {
                units.push({ id: `p${phaseIndex + 1}-q${questionIndex + 1}`, text, textHash: sha256Text(text) });
            }
        });
    });
    return units;
}

/** The input hash the v1 builder stored for a v1 design and its case. */
export function v1InputHash(design, {
    designCase = TYPOLOGY_CASE,
    evidenceInventory = null,
} = {}) {
    return hashAnalysisInput({
        case:      {
            language:    /^es/u.test(designCase.languageCode) ? "es_CL" : "en_US",
            contentHash: designCase.contentHash ?? null,
        },
        questions:         v1Units(design).map(({ id, textHash }) => ({ id, textHash })),
        evidenceInventory: evidenceInventory === null ? null : hashAnalysisInput(evidenceInventory),
    });
}

/**
 * The typology a generation stored for a v1 design: one per v1 unit, named
 * by position, with `phaseId` the phase number. `textOf` overrides the text a
 * typology answers, by unit id.
 */
export function legacyTypologyDocument(design, { textOf = {} } = {}) {
    return {
        schemaVersion: "claim-typology/v1",
        kind:          "design_claim_typology",
        language:      "es_CL",
        typologies:    v1Units(design).map(unit => ({
            questionId:       unit.id,
            phaseId:          Number(unit.id.slice(1, unit.id.indexOf("-"))),
            focalAction:      "report it",
            types:            [{ id: "AF1", label: "Report", description: "Report it.", stance: "in_favor" }],
            questionTextHash: sha256Text(textOf[unit.id] ?? unit.text),
        })),
    };
}

export const fakeRegistry = {
    getDesignAnalysisConsumerIds: producerId => (producerId === TYPOLOGY_SERVICE ? [TUTOR_SERVICE] : []),
    usableServiceIds:             async serviceIds => serviceIds,
};

/** The claim typology's real v2 input, with the tutor usable and no evidence inventory. */
export function typologyInputOf({ design, designCase = { id: 1, ...TYPOLOGY_CASE } }) {
    return designAnalysisInput({ design, designCase }, {
        registry:    fakeRegistry,
        getAnalysis: async () => null,
    });
}

/** run-design-upgrade's claimTypologyInput over typologyInputOf: a case for every caseId. */
export function claimTypologyInput(calls = []) {
    return async ({ design, caseId }) => {
        calls.push(caseId);
        return caseId === null ? null : typologyInputOf({ design, designCase: { id: caseId, ...TYPOLOGY_CASE } });
    };
}
