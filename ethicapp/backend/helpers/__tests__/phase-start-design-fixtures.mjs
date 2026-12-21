// ethicapp-design/v2 documents for the tests that start phases (#1371): the
// phase starter reads the activity's design as a v2 document and materializes
// its items. Each call returns a fresh object, so a test may change it.

/**
 * A stable key in the v2 key format (a lower-case UUID v4), numbered so that
 * a test reads which phase or item it names. `n` is a whole number below
 * 10^12.
 * @param {number} n
 * @returns {string}
 */
export function designKey(n) {
    return `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
}

/**
 * A complete semantic differential item (`semantic-differential/v1`).
 * @param {string} key
 * @param {string} text The question.
 * @param {Object} [definition] Fields that replace the defaults.
 */
export function semanticDifferentialItem(key, text, definition = {}) {
    return {
        key,
        type:             "semantic-differential",
        definitionSchema: "semantic-differential/v1",
        definition:       {
            q_text:                                text,
            l_pole:                                "Left",
            r_pole:                                "Right",
            points:                                7,
            just_required:                         false,
            justification_minimum_length_required: false,
            min_just_length:                       0,
            ...definition,
        },
    };
}

/**
 * A complete rankable list (`rankable-list/v1`), an item type that is not
 * available (#1331).
 * @param {string} key
 */
export function rankableListItem(key) {
    return {
        key,
        type:             "rankable-list",
        definitionSchema: "rankable-list/v1",
        definition:       {
            q_text:   "Rank them",
            elements: [
                {
                    key:             designKey(990001),
                    name:            "First",
                    just_required:   false,
                    justify_order:   false,
                    min_just_length: 0,
                },
                {
                    key:             designKey(990002),
                    name:            "Second",
                    just_required:   false,
                    justify_order:   false,
                    min_just_length: 0,
                },
            ],
        },
    };
}

/**
 * A v2 phase: individual, without chat, anonymity, previous responses or
 * items unless `fields` says otherwise.
 * @param {string} key
 * @param {Object} [fields]
 */
export function designPhase(key, fields = {}) {
    return {
        key,
        mode:               "individual",
        chat:               false,
        anonymous:          false,
        stdntAmount:        1,
        grouping_algorithm: null,
        instructions:       "Answer.",
        prevPhasesResponse: [],
        items:              [],
        ...fields,
    };
}

/**
 * A v2 design with these phases.
 * @param {Object[]} phases
 * @param {Object} [fields] Root fields that replace the defaults.
 */
export function designV2(phases, fields = {}) {
    return {
        schemaVersion: "ethicapp-design/v2",
        title:         "Integration design",
        phases,
        ...fields,
    };
}
