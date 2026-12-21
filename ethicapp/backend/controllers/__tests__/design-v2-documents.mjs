// ethicapp-design/v2 documents for the controller tests of the design save
// routes, which refuse any other document (#1325). Each call returns a fresh
// copy, so a test may change it.

export const PHASE_KEYS = Object.freeze([
    "6f1c2a4e-8b3d-4c5e-9f70-1a2b3c4d5e01",
    "6f1c2a4e-8b3d-4c5e-9f70-1a2b3c4d5e02",
]);
export const ITEM_KEYS = Object.freeze([
    "0a9b8c7d-6e5f-4a3b-8c2d-1e0f9a8b7c01",
    "0a9b8c7d-6e5f-4a3b-8c2d-1e0f9a8b7c02",
]);

export function semanticDifferentialItem(key = ITEM_KEYS[0], definition = {}) {
    return {
        key,
        type:             "semantic-differential",
        definitionSchema: "semantic-differential/v1",
        definition:       {
            q_text:                                "Should Ana report her colleague?",
            l_pole:                                "She must report",
            r_pole:                                "She must not report",
            points:                                7,
            just_required:                         true,
            justification_minimum_length_required: false,
            min_just_length:                       0,
            ...definition,
        },
    };
}

export function individualPhase(key = PHASE_KEYS[0], fields = {}) {
    return {
        key,
        mode:               "individual",
        chat:               false,
        anonymous:          false,
        stdntAmount:        1,
        grouping_algorithm: null,
        instructions:       "Read the case and answer on your own.",
        prevPhasesResponse: [],
        items:              [semanticDifferentialItem()],
        ...fields,
    };
}

/** A complete design: one individual phase with one semantic differential. */
export function completeDesignV2(fields = {}) {
    return {
        schemaVersion: "ethicapp-design/v2",
        title:         "Reporting a colleague",
        phases:        [individualPhase()],
        ...fields,
    };
}

/** A design of the right shape whose only phase has empty instructions. */
export function incompleteDesignV2() {
    return completeDesignV2({ phases: [individualPhase(PHASE_KEYS[0], { instructions: "" })] });
}
