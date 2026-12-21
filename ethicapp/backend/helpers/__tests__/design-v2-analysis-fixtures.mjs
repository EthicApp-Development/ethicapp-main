// ethicapp-design/v2 documents for the tests of design analyses and the
// tutor, which identify questions by item key (#1330). Phases are written
// as `{ externalServices, questions }`, where a question is its text or its
// semantic differential definition fields, optionally with its own `key`.
// Keys are fixed per position, so a test can name them: itemKey(2, 1) is the
// key of the first item of the second phase, unless the test gave its own.

export const DESIGN_V2 = "ethicapp-design/v2";

function pad(number, width) {
    return String(number).padStart(width, "0");
}

/** The fixed key of phase `phaseNumber` (1-based), a lowercase UUID v4. */
export function phaseKey(phaseNumber) {
    return `10000000-0000-4000-8000-${pad(phaseNumber, 12)}`;
}

/** The fixed key of item `questionNumber` of phase `phaseNumber` (1-based). */
export function itemKey(phaseNumber, questionNumber) {
    return `20000000-0000-4000-8000-${pad(phaseNumber, 6)}${pad(questionNumber, 6)}`;
}

/**
 * A semantic differential item.
 *
 * @param {string|Object} question - Its text, or definition fields with an
 *     optional `key`.
 * @param {string} key - The key when `question` has none.
 */
export function questionItem(question, key) {
    const { key: ownKey, ...fields } = typeof question === "string" ? { q_text: question } : question;
    return {
        key:              ownKey ?? key,
        type:             "semantic-differential",
        definitionSchema: "semantic-differential/v1",
        definition:       {
            q_text:                                "",
            l_pole:                                "Left",
            r_pole:                                "Right",
            points:                                7,
            just_required:                         false,
            justification_minimum_length_required: false,
            min_just_length:                       0,
            ...fields,
        },
    };
}

/** A rankable list item, which is never a question unit. */
export function rankableListItem(key) {
    return {
        key,
        type:             "rankable-list",
        definitionSchema: "rankable-list/v1",
        definition:       { elements: [] },
    };
}

function phaseV2(phase, phaseNumber) {
    if (phase === null || typeof phase !== "object") {
        return phase;
    }

    const { questions, items, key, ...fields } = phase;
    return {
        key:                key ?? phaseKey(phaseNumber),
        mode:               "individual",
        chat:               false,
        anonymous:          false,
        stdntAmount:        1,
        grouping_algorithm: null,
        instructions:       "Answer the questions.",
        prevPhasesResponse: [],
        ...fields,
        items:              items ?? (Array.isArray(questions)
            ? questions.map((question, index) => questionItem(question, itemKey(phaseNumber, index + 1)))
            : questions ?? []),
    };
}

/** A v2 design document from phases written as `{ externalServices, questions }`. */
export function designV2(phases = [], { title = "A design" } = {}) {
    return {
        schemaVersion: DESIGN_V2,
        title,
        phases:        phases.map((phase, index) => phaseV2(phase, index + 1)),
    };
}
