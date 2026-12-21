// Design documents for the takeout tests of ethicapp-takeout/v2 (#1332):
// stored v2 documents, complete and incomplete, a v1 document the cutover
// left unconverted, and documents that cannot be exported. Each call
// returns a fresh copy, so a test may change it.

export const PHASE_KEY = "6f1c2a4e-8b3d-4c5e-9f70-1a2b3c4d5e01";
export const ITEM_KEY = "0a9b8c7d-6e5f-4a3b-8c2d-1e0f9a8b7c01";

/** A complete ethicapp-design/v2 document: one phase, one item. */
export function completeDesignV2(fields = {}) {
    return {
        schemaVersion: "ethicapp-design/v2",
        title:         "Reporting a colleague",
        description:   "An individual judgement on the case.",
        phases:        [{
            key:                PHASE_KEY,
            mode:               "individual",
            chat:               false,
            anonymous:          false,
            stdntAmount:        1,
            grouping_algorithm: null,
            instructions:       "Read the case and answer on your own.",
            prevPhasesResponse: [],
            items:              [{
                key:              ITEM_KEY,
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
                },
            }],
        }],
        ...fields,
    };
}

/** A v2 document of the right shape whose only phase has no instructions. */
export function incompleteDesignV2() {
    const document = completeDesignV2({ title: "" });
    document.phases[0].instructions = "";
    return document;
}

/** A v2 document whose shape is wrong: it has no phases. */
export function malformedDesignV2() {
    const document = completeDesignV2();
    delete document.phases;
    return document;
}

/**
 * A v1 document as the editor saved it before the cutover, with the
 * `metainfo` (author, email) v2 drops and a field of the designs row.
 */
export function leftoverDesignV1({ email = "teacher@example.org", author = "Ana Rojas" } = {}) {
    return {
        type:     "semantic_differential",
        valid:    true,
        public:   false,
        metainfo: {
            title:         "Bridge dilemma",
            author,
            institution:   "",
            email,
        },
        phases: [{
            chat:               false,
            mode:               "individual",
            anonymous:          false,
            stdntAmount:        1,
            grouping_algorithm: null,
            prevPhasesResponse: [],
            questions:          [{
                q_text:     "Should she report it?",
                ans_format: {
                    l_pole:                                "Yes",
                    r_pole:                                "No",
                    values:                                7,
                    just_required:                         false,
                    justification_minimum_length_required: false,
                    min_just_length:                       0,
                },
            }],
        }],
        caseId: 11,
    };
}

/** Every string in `value` that looks like an email address, with its path. */
export function emailLikeStrings(value, at = []) {
    if (typeof value === "string") {
        return /[^\s@]+@[^\s@]+\.[^\s@]+/u.test(value) ? [{ path: at.join("."), value }] : [];
    }
    if (value && typeof value === "object") {
        return Object.entries(value).flatMap(([key, child]) => emailLikeStrings(child, [...at, key]));
    }
    return [];
}

/**
 * A ranking design as the cutover converts it: one team phase with a
 * rankable list, a type the registry marks as not available yet (epic #1321,
 * decision D), so the design is complete in shape but not launchable.
 */
export function rankingDesignV2() {
    return {
        schemaVersion: "ethicapp-design/v2",
        title:         "Stakeholders",
        phases:        [{
            key:                "6f1c2a4e-8b3d-4c5e-9f70-1a2b3c4d5e02",
            mode:               "team",
            chat:               true,
            anonymous:          false,
            stdntAmount:        3,
            grouping_algorithm: "random",
            instructions:       "Rank the people involved.",
            prevPhasesResponse: [],
            items:              [{
                key:              "0a9b8c7d-6e5f-4a3b-8c2d-1e0f9a8b7c02",
                type:             "rankable-list",
                definitionSchema: "rankable-list/v1",
                definition:       {
                    elements: [
                        {
                            key:             "0a9b8c7d-6e5f-4a3b-8c2d-1e0f9a8b7c03",
                            name:            "The pharmacist",
                            just_required:   true,
                            justify_order:   true,
                            min_just_length: 10,
                        },
                        {
                            key:             "0a9b8c7d-6e5f-4a3b-8c2d-1e0f9a8b7c04",
                            name:            "The patient",
                            just_required:   false,
                            justify_order:   false,
                            min_just_length: 0,
                        },
                    ],
                },
            }],
        }],
    };
}
