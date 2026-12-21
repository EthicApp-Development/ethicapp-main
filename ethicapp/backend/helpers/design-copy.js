// The design document stored for a copy (POST /designs/:id/duplicate, which
// both duplicates a teacher's own design and imports another teacher's).
// Everything the author configured is copied, including each phase's external
// service selection and `configurations` (#729); only the title changes.
//
// The copy keeps every phase key, item key and rankable-list element key of
// its source (#1326, epic #1321), so whatever is keyed by item, such as the
// design analyses it inherits, still names its items. A v2 document holds
// content only (canonical-schemas/design/README.md): the copy's sharing,
// rights, lineage, case and authorship are columns of its own row, and its
// attribution text names the source and its author. Nothing is added to the
// document, `metainfo` included.

/**
 * @param {object} sourceDocument - The source's stored document.
 * @param {{ title: string }} options - The copy's title.
 * @returns {object} A deep copy of the source with `title` replaced; the
 *     source is not changed.
 */
export function buildDesignCopyDocument(sourceDocument, { title }) {
    return { ...structuredClone(sourceDocument), title };
}
