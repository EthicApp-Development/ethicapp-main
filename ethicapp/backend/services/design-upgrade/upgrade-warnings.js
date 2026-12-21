// The warnings of upgradeDesignV1ToV2: what the upgrade repaired, filled in
// or dropped while converting a v1 design. Each warning is
// `{ code, path, detail }`, where `path` is a JSON Pointer (RFC 6901) into the
// v1 input and `detail` holds the values involved.
//
// Fields that are never content are dropped without a warning: `metainfo`
// (once its title is read), `valid`, `public`, `locked`, `userOwned`, `type`,
// an empty design-level `roles`, and the row-derived fields of
// helpers/design-document.js.

export const UPGRADE_WARNING_CODES = Object.freeze({
    // A field the v2 shape has no place for was dropped. `detail.value` holds
    // what it held.
    FIELD_DROPPED:                 "field-dropped",
    // A required field was absent and got `detail.value`, which reads the
    // same as the absent field did at runtime, or is the editor's default.
    FIELD_DEFAULTED:               "field-defaulted",
    // A field held a value the v2 shape forbids (`detail.value`), replaced
    // with `detail.replacement`. A boolean stored as a string that
    // PostgreSQL reads as a boolean, as the v1 runtime did ("yes", "0"...),
    // becomes that boolean (parsePostgresBoolean in field-readers.js).
    FIELD_REPAIRED:                "field-repaired",
    // A semantic differential question that does not require a
    // justification had a minimum length: `min_just_length` above 0, or
    // `justification_minimum_length_required` true (`detail.value`). The v1
    // editor accepted it and the runtime never applied it without a
    // justification; the v2 rules call it incomplete, so it was cleared
    // (`detail.replacement`: 0 or false).
    JUSTIFICATION_MINIMUM_CLEARED: "justification-minimum-cleared",
    // The root title and `metainfo.title` differ; `metainfo.title`, the one
    // the library shows, was kept and the root's dropped.
    TITLE_CONFLICT:                "title-conflict",
    // The design has no `type`, or an unknown one; each phase was converted
    // by the shape of its items.
    DESIGN_TYPE_UNKNOWN:           "design-type-unknown",
    // A phase or an item that is not an object was dropped.
    PHASE_DROPPED:                 "phase-dropped",
    ITEM_DROPPED:                  "item-dropped",
    // A semantic differential phase without instructions got its legacy
    // question (`q_text`) as instructions, which is what the runtime shows
    // (phaseInstructions in common/modules/text-content-types.js). A ranking
    // phase's question becomes its rankable list's prompt instead.
    INSTRUCTIONS_FROM_QUESTION:    "instructions-from-phase-question",
    // `prevPhasesResponse` entries that were dropped: a phase number with no
    // phase, one that is not an earlier phase, a repeated one, or a value
    // that is not a phase number.
    PREV_PHASE_MISSING:            "prev-phase-missing",
    PREV_PHASE_NOT_EARLIER:        "prev-phase-not-earlier",
    PREV_PHASE_DUPLICATE:          "prev-phase-duplicate",
    PREV_PHASE_INVALID:            "prev-phase-invalid",
    // A ranking phase without roles took the design-level `roles`, or had
    // none anywhere and got an empty list.
    RANKING_ROLES_FROM_ROOT:       "ranking-roles-from-root",
    RANKING_ROLES_MISSING:         "ranking-roles-missing",
    // A role's `justification_required` or
    // `justification_minimum_length_required`, which the runtime ignores,
    // disagrees with the justification kept from `type` and `wc`.
    RANKING_JUSTIFICATION_IGNORED: "ranking-justification-flag-ignored",
    // A role's `type` is neither "role", "order" nor null; it was read as the
    // runtime reads it: justified, not in order.
    RANKING_ROLE_TYPE_UNKNOWN:     "ranking-role-type-unknown",
});

/**
 * A JSON Pointer from path segments.
 * @param {Array<string|number>} segments
 * @returns {string}
 */
export function pointer(segments) {
    return segments
        .map(segment => `/${String(segment).replaceAll("~", "~0").replaceAll("/", "~1")}`)
        .join("");
}

/**
 * Collects warnings in the order the upgrade meets them.
 */
export function createWarningLog() {
    const warnings = [];
    return {
        warnings,
        /**
         * @param {string} code One of UPGRADE_WARNING_CODES.
         * @param {Array<string|number>} path Segments of the path in the input.
         * @param {object} [detail] Copied, so a warning shares nothing with
         *   the input.
         */
        add(code, path, detail = {}) {
            warnings.push({ code, path: pointer(path), detail: structuredClone(detail) });
        },
    };
}
