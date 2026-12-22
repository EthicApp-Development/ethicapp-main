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

export const ELEMENT_KEYS = Object.freeze([
    "3c4d5e6f-7a8b-4c9d-8e0f-1a2b3c4d5e01",
    "3c4d5e6f-7a8b-4c9d-8e0f-1a2b3c4d5e02",
]);

/** A complete rankable list, an item type not available yet (#1331). */
export function rankableListItem(key = ITEM_KEYS[1]) {
    return {
        key,
        type:             "rankable-list",
        definitionSchema: "rankable-list/v1",
        definition:       {
            q_text:   "Order the people by how much responsibility they bear.",
            elements: [
                { key: ELEMENT_KEYS[0], name: "Ana", just_required: true, justify_order: true, min_just_length: 0 },
                { key: ELEMENT_KEYS[1], name: "Her colleague", just_required: false, justify_order: false, min_just_length: 0 },
            ],
        },
    };
}

/**
 * A converted ranking design: one individual phase with a rankable list. It
 * has the right shape, and is incomplete only because its item type is not
 * available (#1331).
 */
export function rankingDesignV2() {
    return completeDesignV2({ phases: [individualPhase(PHASE_KEYS[0], { items: [rankableListItem()] })] });
}

/** Keys of the questions of overLimitDesignV2, after ITEM_KEYS. */
export const OVER_LIMIT_ITEM_KEYS = Object.freeze([
    "0a9b8c7d-6e5f-4a3b-8c2d-1e0f9a8b7c03",
    "0a9b8c7d-6e5f-4a3b-8c2d-1e0f9a8b7c04",
]);

/**
 * A design whose only phase holds four semantic differentials, one more than
 * a phase may hold (#1397, epic #1364, decision J). It has the right shape,
 * and is incomplete only because of that limit.
 */
export function overLimitDesignV2() {
    const items = [...ITEM_KEYS, ...OVER_LIMIT_ITEM_KEYS].map(key => semanticDifferentialItem(key));
    return completeDesignV2({ phases: [individualPhase(PHASE_KEYS[0], { items })] });
}
