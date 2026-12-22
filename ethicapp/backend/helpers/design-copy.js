// The design document stored for a copy (POST /designs/:id/duplicate, which
// both duplicates a teacher's own design and imports another teacher's).
// Everything the author configured is copied, including each phase's external
// service selection and `configurations` (#729).
//
// A v2 document (`schemaVersion: "ethicapp-design/v2"`) is copied with only
// its title changed. The copy keeps every phase key, item key and
// rankable-list element key of its source (#1326, epic #1321), so whatever is
// keyed by item, such as the design analyses it inherits, still names its
// items. A v2 document holds content only (canonical-schemas/design/README.md):
// the copy's sharing, rights, lineage, case and authorship are columns of its
// own row, and its attribution text names the source and its author. Nothing
// is added to the document, `metainfo` included.
//
// A v1 document, which the cutover has not converted yet, is copied as it was
// before #1326 (via #1351); #1355 restored it. Its copy carries none of the
// row-derived fields a source saved from the editor may hold
// (helpers/design-document.js), such as its `id`, its `uuid` (#1297) or its
// case's author email in `associatedCase` (epic #1296), nor the source
// author's `metainfo.email` (#1342): the copy belongs to the importing
// teacher. `metainfo.author` stays as attribution.
// Its own `public` and `locked` fields (v1 document fields, not columns) are
// reset, as the copy starts private and unused, and the
// title is written both at the root, where the library reads it, and in
// `metainfo.title`, which the cutover's upgrade prefers
// (services/design-upgrade/), so the converted copy keeps the copy's title.

import { DESIGN_V2_SCHEMA_VERSION } from "../services/design-upgrade/design-v2-contract.js";
import { withoutRowDerivedFields } from "./design-document.js";

function isPlainObject(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
}

function buildV1CopyDocument(sourceDocument, title) {
    const copy = withoutRowDerivedFields(structuredClone(sourceDocument));

    copy.title = title;
    copy.public = false;
    copy.locked = false;
    copy.metainfo = {
        ...(isPlainObject(copy.metainfo) ? copy.metainfo : {}),
        title,
    };
    delete copy.metainfo.email;

    return copy;
}

/**
 * @param {object} sourceDocument - The source's stored document.
 * @param {{ title: string }} options - The copy's title.
 * @returns {object} A deep copy of the source with `title` replaced (and, for
 *     a v1 document, without its other teachers' emails and row-derived
 *     fields); the source is not changed.
 */
export function buildDesignCopyDocument(sourceDocument, { title }) {
    if (sourceDocument?.schemaVersion !== DESIGN_V2_SCHEMA_VERSION) {
        return buildV1CopyDocument(sourceDocument, title);
    }
    return { ...structuredClone(sourceDocument), title };
}
