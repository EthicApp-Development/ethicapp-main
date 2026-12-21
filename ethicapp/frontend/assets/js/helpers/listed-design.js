// A design as the designs API returns it (#1326, epic #1321): the stored
// document under `design` and the row's fields beside it,
// `{ design, id, caseId, languageCode, tags, visibility, locked, ... }`.
// The document is an `ethicapp-design/v2` document, which holds content only
// (canonical-schemas/design/README.md): its title is at its root, its phases
// hold keyed items. Every reader of a listed design's title, phases or
// validity goes through these functions, so none reads the document's shape
// on its own.

function isPlainObject(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** The listed design's document, or null. */
export function listedDesignDocument(entry) {
    return isPlainObject(entry?.design) ? entry.design : null;
}

/** The document's title, trimmed, or "" when it has none. */
export function listedDesignTitle(entry) {
    const title = listedDesignDocument(entry)?.title;
    return typeof title === "string" ? title.trim() : "";
}

/** The document's phases, or an empty list. */
export function listedDesignPhases(entry) {
    const phases = listedDesignDocument(entry)?.phases;
    return Array.isArray(phases) ? phases : [];
}

/** A phase's items, or an empty list. */
export function phaseItems(phase) {
    return Array.isArray(phase?.items) ? phase.items : [];
}

/**
 * Whether the design can be launched and shared. It reads the editor's
 * `valid` flag, which v1 documents store; design validation (#1325) replaces
 * it with the completeness the server stores beside the document, and this is
 * the one place that reads it.
 */
export function isListedDesignValid(entry) {
    return listedDesignDocument(entry)?.valid === true;
}

/**
 * The session fields of an activity launched from the design: its name, the
 * design's title, and its type, "R" when the design holds a rankable list and
 * "T" otherwise. A v2 design has no design-level type; ranking designs cannot
 * be launched until the rankable list epic (decision D of epic #1321).
 * @returns {{ name: string, type: "T"|"R" }}
 */
export function launchSessionFields(entry) {
    const hasRankableList = listedDesignPhases(entry)
        .some(phase => phaseItems(phase).some(item => item?.type === "rankable-list"));
    return {
        name: listedDesignTitle(entry),
        type: hasRankableList ? "R" : "T",
    };
}
