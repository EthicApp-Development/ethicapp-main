/**
 * The `metadata.author` of a case-document-representation/v1 manifest
 * (#1455). `ethical_cases.author_firstname`, `author_lastname` and
 * `author_email` are nullable, and the schema accepts an author with any of
 * its fields missing but rejects a null or an empty string. So each field is
 * written only when it holds text, trimmed, and left out otherwise: a case
 * without author names gets `author: {}`, still a valid manifest.
 *
 * The PDF render worker and the canonical seed script build the manifest's
 * author with it, and the takeout copy of a stored manifest passes the
 * author's names through it again, so a manifest written before #1455 with a
 * null name still makes a valid package copy.
 */

function text(value) {
    return typeof value === "string" ? value.trim() : "";
}

/**
 * @param {{ firstname?: unknown, lastname?: unknown, email?: unknown }} author
 * @returns {{ firstname?: string, lastname?: string, email?: string }}
 */
export function caseDocumentAuthor({ firstname, lastname, email } = {}) {
    const author = {};
    for (const [key, value] of Object.entries({ firstname, lastname, email })) {
        if (text(value)) {
            author[key] = text(value);
        }
    }
    return author;
}
