// The design document stored for an imported copy (POST /designs/:id/duplicate).
// Everything the author configured is copied, including each phase's external
// service selection and `configurations` (#729); only identity, sharing and the
// title change. The copy's identity is its own row's: its document carries
// neither the source's `id` nor its `uuid` (#1297).

import { withoutDesignIdentity } from "./design-document.js";

export function buildDesignCopyDocument(sourceDocument, { title, visibility }) {
    const copy = withoutDesignIdentity(structuredClone(sourceDocument));

    copy.public = false;
    copy.visibility = visibility;
    copy.locked = false;
    copy.metainfo = {
        ...(copy.metainfo || {}),
        title,
    };

    return copy;
}
