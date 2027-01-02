// Whether a phase of an `ethicapp-design/v2` document has instructions
// (#1491). The designer chooses it per phase with the optional boolean
// `hasInstructions`: a missing value means true, so documents written before
// the choice existed, takeout packages and v1 conversions keep the rule that
// every phase has instructions.
//
// A phase with `hasInstructions: false` has no instructions, even when its
// `instructions` still hold text: unchecking the box keeps the text so that
// checking it again brings it back. Every reader goes through
// phaseHasInstructions(): completeness, the participants' payloads, the
// editor's participant preview, the dashboard and the context sent to
// external services.
//
// Writers go through withPhaseHasInstructions(), which stores `false` and
// removes the field for true, so a phase with instructions is written as it
// was before #1491 and a phase unchecked and checked again is unchanged.
//
// It has no imports, so it runs unchanged in Node and in the teacher bundle.

/**
 * Whether the phase has instructions: anything but `hasInstructions: false`.
 * @param {object} [phase]
 * @returns {boolean}
 */
export function phaseHasInstructions(phase) {
    return phase?.hasInstructions !== false;
}

/**
 * A copy of `phase` that has instructions or not: `hasInstructions: false`
 * when `hasInstructions` is false, else the phase without the field.
 * @param {object} phase
 * @param {boolean} hasInstructions
 * @returns {object}
 */
export function withPhaseHasInstructions(phase, hasInstructions) {
    const copy = { ...phase };
    if (hasInstructions === false) {
        copy.hasInstructions = false;
    } else {
        delete copy.hasInstructions;
    }
    return copy;
}
