// The name the cutover script keeps for a design of a forgotten teacher
// (epic #1321, decision F, #1350): `designs.author_name` (V55), from the v1
// document's `metainfo.author`, which ethicapp-design/v2 drops.
//
// The script fills it only for a design whose creator is anonymized and
// whose author_name is NULL, in the same guarded write as the conversion
// (pg-design-store.js). This module only reads the name from the document:
// `metainfo.author`, trimmed, as getDesignAuthorName reads it
// (helpers/sharing-policy-helper.js). Never `metainfo.email`, and never an
// author that holds an email address: forgetting a teacher erases their
// email, so the kept name must not bring it back.

export const AUTHOR_NAME_OUTCOMES = Object.freeze({
    // `metainfo.author` is a name: it is written to author_name.
    FROM_METAINFO: "from-metainfo",
    // `metainfo.author` is missing, not a string, or blank: nothing written.
    BLANK:         "blank",
    // `metainfo.author` holds an email address: nothing written.
    EMAIL:         "email",
});

// Anything shaped like an address anywhere in the value, such as
// "Ana <ana@example.org>".
const EMAIL_PATTERN = /[^\s@<>()]+@[^\s@<>()]+\.[^\s@<>()]+/u;

function isPlainObject(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
}

/**
 * The author name a v1 document keeps for a forgotten teacher.
 * @param {unknown} document A stored v1 design document.
 * @returns {{ outcome: string, name: string|null }} `name` is set only when
 *   `outcome` is AUTHOR_NAME_OUTCOMES.FROM_METAINFO.
 */
export function keptAuthorName(document) {
    const author = isPlainObject(document) && isPlainObject(document.metainfo)
        ? document.metainfo.author
        : undefined;
    const name = typeof author === "string" ? author.trim() : "";
    if (name === "") {
        return { outcome: AUTHOR_NAME_OUTCOMES.BLANK, name: null };
    }
    if (EMAIL_PATTERN.test(name)) {
        return { outcome: AUTHOR_NAME_OUTCOMES.EMAIL, name: null };
    }
    return { outcome: AUTHOR_NAME_OUTCOMES.FROM_METAINFO, name };
}
