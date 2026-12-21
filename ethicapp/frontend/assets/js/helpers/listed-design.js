// A design as the designs API returns it (#1326, epic #1321): the stored
// document under `design` and the row's fields beside it,
// `{ design, id, caseId, languageCode, tags, visibility, locked, ... }`.
// The document is an `ethicapp-design/v2` document, which holds content only
// (canonical-schemas/design/README.md): its title is at its root, its phases
// hold keyed items. The server stores each design's completeness beside its
// document (#1325): `complete`, and on GET /designs/:id `completenessErrors`.
// Every reader of a listed design's title, phases or completeness goes
// through these functions, so none reads the document's shape on its own.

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
 * Whether the design can be launched and shared: its stored completeness is
 * true (#1325). A design not yet saved as a v2 document has none (null) and
 * is not complete. The document's own `valid` flag of v1 is never read.
 */
export function isListedDesignValid(entry) {
    return entry?.complete === true;
}

/**
 * Whether the design can be edited and launched (#1331, decision D of epic
 * #1321): the server says `available: false` when the document uses an item
 * type that is not available yet, such as the rankable list of a converted
 * ranking design. Such a design stays in the library, where it can be viewed,
 * duplicated, archived and deleted. A design without the field (a v1
 * document, or one the page added after saving it) is not marked.
 */
export function isListedDesignAvailable(entry) {
    return entry?.available !== false;
}

/**
 * How many completeness errors the server stored for the design, when the
 * answer carries them (`completenessErrors`, GET /designs/:id), else 0: the
 * list returns only `complete`, and the page then says "With errors" without
 * a number.
 */
export function listedDesignErrorCount(entry) {
    return Array.isArray(entry?.completenessErrors) ? entry.completenessErrors.length : 0;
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
