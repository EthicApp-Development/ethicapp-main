// The design document stored for an imported copy (POST /designs/:id/duplicate).
// Everything the author configured is copied, including each phase's external
// service selection and `configurations` (#729); only sharing and the title
// change. The copy's identity, sharing, rights, lineage and case are its own
// row's: its document carries none of the row-derived fields a source saved
// from the editor may hold, such as its `id`, its `uuid` (#1297) or its case's
// author email (helpers/design-document.js, epic #1296).

import { withoutRowDerivedFields } from "./design-document.js";

export function buildDesignCopyDocument(sourceDocument, { title }) {
    const copy = withoutRowDerivedFields(structuredClone(sourceDocument));

    copy.public = false;
    copy.locked = false;
    copy.metainfo = {
        ...(copy.metainfo || {}),
        title,
    };

    return copy;
}
