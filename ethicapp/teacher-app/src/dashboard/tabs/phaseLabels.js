// The translation keys of the two fields of a design phase that the phase
// descriptions show as a translated label: the mode and the grouping
// algorithm. A design comes from the server as stored, and it may be another
// teacher's, so a value is used as a translation key only when it is one of
// the known names. Anything else has no label.

const PHASE_MODE_LABEL_KEYS = Object.freeze({
    individual: "individual",
    team:       "team",
});

const GROUPING_ALGORITHM_LABEL_KEYS = Object.freeze({
    random:   "random",
    preserve: "preserve",
});

function labelKey(keys, value) {
    return typeof value === "string" && Object.hasOwn(keys, value) ? keys[value] : null;
}

// The translation key of a phase mode ("individual" or "team"), or null.
export function phaseModeLabelKey(mode) {
    return labelKey(PHASE_MODE_LABEL_KEYS, mode);
}

// The translation key of a grouping algorithm ("random" or "preserve"), or null.
export function groupingAlgorithmLabelKey(algorithm) {
    return labelKey(GROUPING_ALGORITHM_LABEL_KEYS, algorithm);
}
