// The rewrite of a stored claim typology at the cutover (epic #1321, decision
// G, #1350). Pure: the stored row, the positions of the design's questions
// and the analysis input come from the caller.
//
// A claim typology (`design_analyses`, service `case-analyst-claim-typology`)
// generated before #1330 names each question by position, `p<n>-q<m>`. Since
// #1330, units are item keys, so such a typology matches no question and the
// tutor runs in its basic mode until a new generation. When the cutover
// converts the design, the script rewrites in the same guarded write:
//
// - each typology's `questionId` to the key of the item the upgrade made of
//   the question at that position (legacy-question-positions.js), and its
//   `phaseId`, the phase number, to the phase key, as Case Analyst echoes them
//   since #1330. A typology whose `questionTextHash` is not the converted
//   item's text hash keeps its positional id, since it would not match anyway,
//   and is reported; so does one whose position holds no question;
// - `input_hash`, to the hash the v2 input builder computes for the converted
//   design (designAnalysisInput of the claim typology adapter), so that the
//   next save requests no generation. Only when the stored hash is the one the
//   v1 builder computed for the same input: then the typology covered the
//   design and case as they are, and a save before the cutover would have
//   requested nothing either. Otherwise the stored hash stays, and the next
//   save requests a generation, as it would have before the cutover. A
//   generation in flight keeps its hash too: its result will name questions
//   by position, so the next save must request another.
//
// The v1 builder (before #1361) hashed
// `{ case: { language, contentHash }, questions: [{ id, textHash }],
// evidenceInventory }` with the questions in design order and positional ids;
// the v2 builder hashes the same with item keys, sorted by id. Both are
// recomputed here from the v2 builder's input, and the v2 one is checked
// against the builder's own hash, so a change of the builder's formula leaves
// the stored hash untouched (`unverified`) instead of writing a wrong one.
import { hashAnalysisInput } from "../../helpers/analysis-input-hash.js";
import { questionUnitOf } from "../../helpers/design-analysis-units.js";
import { isLegacyUnitId } from "./legacy-question-positions.js";

export { CLAIM_TYPOLOGY_SERVICE_ID } from "../../helpers/tutor-claim-typology.js";

/** Why a positional typology keeps its id. */
export const KEPT_UNIT_REASONS = Object.freeze({
    // The position holds no question in the converted design (no item, or an
    // item with an empty question).
    NO_QUESTION:  "no-question",
    // The typology does not record the hash of the text it answers.
    NO_TEXT_HASH: "no-text-hash",
    // The typology answers another text than the converted item's.
    TEXT_CHANGED: "text-changed",
});

/** What happens to the stored `input_hash`. */
export const INPUT_HASH_OUTCOMES = Object.freeze({
    // Replaced by the v2 builder's hash.
    REWRITTEN:      "rewritten",
    // Kept: it is not the v1 hash of the current input.
    OUT_OF_DATE:    "out-of-date",
    // Kept: a generation is requested or processing.
    IN_FLIGHT:      "in-flight",
    // Kept: the builder does not apply to the converted design now (no case,
    // no question, or no usable consumer under the current AI service policy).
    NOT_APPLICABLE: "not-applicable",
    // Kept: the builder's hash is not the one this module reproduces.
    UNVERIFIED:     "unverified",
});

export const READY_STATUS = "ready";

function isPlainObject(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** Whether a stored claim typology document names any question by position. */
export function hasLegacyUnits(document) {
    return isPlainObject(document) && Array.isArray(document.typologies)
        && document.typologies.some(typology => isLegacyUnitId(typology?.questionId));
}

/**
 * Rewrites the positional question ids of a claim-typology/v1 document.
 * @param {object} document The stored document.
 * @param {Map<string, { phaseKey: string, item: object }>} positions
 * @returns {{ document: object, units: number, rewrittenUnits: number,
 *   keptUnits: Array<{ unitId: string, reason: string }> }} `document` is a
 *   new object when a unit was rewritten, else the one given.
 */
export function rewriteTypologyUnits(document, positions) {
    if (!isPlainObject(document) || !Array.isArray(document.typologies)) {
        return { document, units: 0, rewrittenUnits: 0, keptUnits: [] };
    }
    let units = 0;
    let rewrittenUnits = 0;
    const keptUnits = [];
    const typologies = document.typologies.map(typology => {
        if (!isLegacyUnitId(typology?.questionId)) {
            return typology;
        }
        units += 1;
        const unitId = typology.questionId;
        const position = positions.get(unitId);
        // Only the unit's key and text hash are read; its numbers do not matter.
        const unit = position
            ? questionUnitOf(position.item, {
                phaseKey:       position.phaseKey,
                phaseNumber:    0,
                questionNumber: 0,
            })
            : null;
        let reason = null;
        if (unit === null) {
            reason = KEPT_UNIT_REASONS.NO_QUESTION;
        } else if (typeof typology.questionTextHash !== "string"
            || typology.questionTextHash === "") {
            reason = KEPT_UNIT_REASONS.NO_TEXT_HASH;
        } else if (typology.questionTextHash !== unit.textHash) {
            reason = KEPT_UNIT_REASONS.TEXT_CHANGED;
        }
        if (reason !== null) {
            keptUnits.push({ unitId, reason });
            return typology;
        }
        rewrittenUnits += 1;
        const rewritten = { ...typology, questionId: unit.id };
        if (Object.hasOwn(typology, "phaseId") && typeof position.phaseKey === "string") {
            rewritten.phaseId = position.phaseKey;
        }
        return rewritten;
    });
    return {
        document: rewrittenUnits > 0 ? { ...document, typologies } : document,
        units,
        rewrittenUnits,
        keptUnits,
    };
}

function hashOfInput(input, questions) {
    return hashAnalysisInput({
        case: {
            language:    input?.case?.language,
            contentHash: input?.case?.contentHash ?? null,
        },
        questions,
        evidenceInventory: input?.evidenceInventory
            ? hashAnalysisInput(input.evidenceInventory)
            : null,
    });
}

const byId = (a, b) => (a.id < b.id ? -1 : Number(a.id > b.id));

/** The v2 builder's hash of its input: item keys, sorted by id. */
export function itemKeyInputHash(input) {
    const questions = (input?.questions ?? [])
        .map(({ id, textHash }) => ({ id, textHash }))
        .sort(byId);
    return hashOfInput(input, questions);
}

/**
 * The v1 builder's hash of the same input: positional ids, in design order.
 * @param {object} input The v2 builder's input.
 * @param {Map<string, string>} legacyIdByKey The positional id of each item key.
 * @returns {string|null} null when a question has no positional id.
 */
export function positionalInputHash(input, legacyIdByKey) {
    const questions = (input?.questions ?? [])
        .map(({ id, textHash }) => ({ id: legacyIdByKey.get(id) ?? null, textHash }));
    if (questions.some(({ id }) => id === null)) {
        return null;
    }
    return hashOfInput(input, questions);
}

/**
 * The `input_hash` to store with the rewritten typology.
 * @param {object} options
 * @param {string} options.status The row's status.
 * @param {string|null} options.storedHash The row's input_hash.
 * @param {{ input: object, hash: string }|null} options.analysis The v2
 *   builder's result for the converted design.
 * @param {Map<string, { phaseKey: string, item: object }>} options.positions
 * @returns {{ inputHash: string|null, outcome: string }}
 */
export function rewrittenInputHash({ status, storedHash, analysis, positions }) {
    const keep = outcome => ({ inputHash: storedHash, outcome });
    if (status !== READY_STATUS) {
        return keep(INPUT_HASH_OUTCOMES.IN_FLIGHT);
    }
    if (analysis === null || analysis === undefined) {
        return keep(INPUT_HASH_OUTCOMES.NOT_APPLICABLE);
    }
    if (itemKeyInputHash(analysis.input) !== analysis.hash) {
        return keep(INPUT_HASH_OUTCOMES.UNVERIFIED);
    }
    const legacyIdByKey = new Map(
        [...positions].map(([unitId, { item }]) => [item?.key, unitId]),
    );
    const legacyHash = positionalInputHash(analysis.input, legacyIdByKey);
    if (legacyHash === null) {
        return keep(INPUT_HASH_OUTCOMES.UNVERIFIED);
    }
    if (storedHash !== legacyHash) {
        return keep(INPUT_HASH_OUTCOMES.OUT_OF_DATE);
    }
    return { inputHash: analysis.hash, outcome: INPUT_HASH_OUTCOMES.REWRITTEN };
}

/**
 * What the cutover writes for a stored claim typology of a design it converts.
 * @param {object} options
 * @param {{ status: string, document: object, inputHash: string|null }} options.typology
 * @param {Map<string, { phaseKey: string, item: object }>} options.positions
 * @param {{ input: object, hash: string }|null} options.analysis
 * @returns {{ write: { document: object, inputHash: string|null }|null, report: object }}
 *   `write` is null when nothing changes. The report holds unit ids and
 *   codes only, never a question or a claim type.
 */
export function planClaimTypologyRewrite({ typology, positions, analysis }) {
    const units = rewriteTypologyUnits(typology.document, positions);
    const hash = rewrittenInputHash({
        status:     typology.status,
        storedHash: typology.inputHash,
        analysis,
        positions,
    });
    const changes = units.rewrittenUnits > 0 || hash.inputHash !== typology.inputHash;
    return {
        write:  changes ? { document: units.document, inputHash: hash.inputHash } : null,
        report: {
            status:         typology.status,
            units:          units.units,
            rewrittenUnits: units.rewrittenUnits,
            keptUnits:      units.keptUnits,
            inputHash:      hash.outcome,
        },
    };
}
