// The v1 positions of the questions of a design, mapped to the items the
// upgrade made of them (epic #1321, decision G, #1350).
//
// Before #1330, a design analysis unit was a semantic differential question
// identified by its position, `p<n>-q<m>`: `n` is the phase index + 1 and `m`
// the question index + 1 within the phase, counting empty questions too, in a
// design whose `type` is `semantic_differential` (helpers/design-analysis-
// units.js before #1361). Stored claim typologies still name their questions
// that way; the cutover script rewrites each to the key of the item the
// upgrade made of the question at that position.
//
// upgradeDesignV1ToV2 keeps phases and questions in order, one item per
// question, but drops a phase or a question that is not an object
// (convert-phase.js, convert-items.js), so a v1 position is not always the v2
// position. This module walks both documents the way the upgrade does.

const LEGACY_UNIT_ID = /^p([1-9][0-9]*)-q([1-9][0-9]*)$/u;

const V1_SEMANTIC_DIFFERENTIAL = "semantic_differential";

function isPlainObject(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** Whether `id` is a positional unit id, `p<n>-q<m>`. */
export function isLegacyUnitId(id) {
    return typeof id === "string" && LEGACY_UNIT_ID.test(id);
}

export function legacyUnitId(phaseNumber, questionNumber) {
    return `p${phaseNumber}-q${questionNumber}`;
}

/**
 * The item and phase key the upgrade gave each question of a v1 semantic
 * differential design, by its positional unit id.
 *
 * @param {object} v1Document The stored v1 document.
 * @param {object} v2Document upgradeDesignV1ToV2's result for it.
 * @returns {Map<string, { phaseKey: string, item: object }>} Empty when the
 *   v1 document is not a semantic differential design, which had no units.
 *   Questions the upgrade dropped have no entry.
 */
export function legacyQuestionPositions(v1Document, v2Document) {
    const positions = new Map();
    if (!isPlainObject(v1Document) || v1Document.type !== V1_SEMANTIC_DIFFERENTIAL
        || !Array.isArray(v1Document.phases) || !Array.isArray(v2Document?.phases)) {
        return positions;
    }

    let v2PhaseIndex = 0;
    v1Document.phases.forEach((v1Phase, phaseIndex) => {
        if (!isPlainObject(v1Phase)) {
            return;
        }
        const v2Phase = v2Document.phases[v2PhaseIndex];
        v2PhaseIndex += 1;
        if (!Array.isArray(v1Phase.questions) || !Array.isArray(v2Phase?.items)) {
            return;
        }

        let itemIndex = 0;
        v1Phase.questions.forEach((question, questionIndex) => {
            if (!isPlainObject(question)) {
                return;
            }
            const item = v2Phase.items[itemIndex];
            itemIndex += 1;
            if (item) {
                positions.set(legacyUnitId(phaseIndex + 1, questionIndex + 1), {
                    phaseKey: v2Phase.key,
                    item,
                });
            }
        });
    });
    return positions;
}
