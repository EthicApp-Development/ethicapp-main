// The design document stored in `designs.design` does not carry the design's
// identity. GET /designs adds the row's `id` and `uuid` (designs.design_uuid,
// #1297) to each document it returns, and the editor sends that object back
// when it saves. Both fields belong to the row, so the save routes and the
// copy (POST /designs/:id/duplicate) drop them from the document. A copy
// that kept them would carry its source's identity in its document.

const ROW_IDENTITY_FIELDS = ["id", "uuid"];

/**
 * @param {object} document - A design document, possibly with `id` and `uuid`.
 * @returns {object} A shallow copy without `id` and `uuid`.
 */
export function withoutDesignIdentity(document) {
    const stripped = { ...document };
    for (const field of ROW_IDENTITY_FIELDS) {
        delete stripped[field];
    }
    return stripped;
}
