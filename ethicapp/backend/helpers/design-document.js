// The design document stored in `designs.design` holds only what the teacher
// authored. GET /designs (normalizeDesignRow in controllers/designs.js) merges
// fields that come from the designs row and its joins into each document it
// returns, and the editor sends that object back when it saves. Those fields
// belong to the row: stored in the document, they go stale, and some name
// other people (`associatedCase` holds the case author's name and email,
// `sourceDesignAuthor` the source design's author). So the save routes and
// the copy (POST /designs/:id/duplicate) drop them, and the takeout package
// drops them from documents stored before they did (epic #1296, decision
// "No author emails").
//
// The list is every top-level field normalizeDesignRow sets that
// canonical-schemas/ethicapp-v1.schema.json does not define. The fields the
// schema defines stay, so that validation results do not change:
// - `public`, `locked` and `userOwned` (baseDesign) also come from the row,
//   but the schema defines them, and requires `public`;
// - `metainfo` is the schema's. normalizeDesignRow adds the creator's
//   `authorName` and `email` to it only for another teacher's design, which
//   the teacher cannot save; account forgetting erases `metainfo.email`. A
//   copy no longer keeps its source's `metainfo.email` (helpers/design-copy.js),
//   and the takeout package keeps it only when it is the exporting teacher's
//   own address (#1342).
//
// Nothing reads these fields from a stored document: the save routes take the
// case, the language and the tags from the request body, and every reader of
// a listed design gets them from normalizeDesignRow.

export const ROW_DERIVED_DESIGN_FIELDS = Object.freeze([
    // Identity: designs.id and designs.design_uuid (#1297).
    "id",
    "uuid",
    // designs.case_id, designs_tags and designs.language_code.
    "caseId",
    "tags",
    "languageCode",
    // Sharing, rights and state.
    "visibility",
    "archived",
    "licenseCode",
    "attributionText",
    // Copy lineage.
    "originalDesignId",
    "importedFromDesignId",
    "sourceDesignTitle",
    "sourceDesignAuthor",
    "sourceDesignLicenseCode",
    "isEditableCopy",
    // The associated case, with its author's name and email.
    "associatedCase",
    // Computed for the launch wizard's list (#967).
    "createdAt",
    "usesAiServices",
    // designs.complete, the stored completeness (#1325).
    "complete",
]);

/**
 * @param {object} document - A design document, possibly with row-derived fields.
 * @returns {object} A shallow copy without ROW_DERIVED_DESIGN_FIELDS.
 */
export function withoutRowDerivedFields(document) {
    const stripped = { ...document };
    for (const field of ROW_DERIVED_DESIGN_FIELDS) {
        delete stripped[field];
    }
    return stripped;
}
