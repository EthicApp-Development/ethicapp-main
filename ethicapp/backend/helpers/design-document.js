// Fields of the designs row that v1 design documents may hold. Until #1326,
// GET /designs merged them into each document it returned, and the editor sent
// that object back when it saved, so documents saved then carry them. They
// belong to the row: stored in the document, they go stale, and some name
// other people (`associatedCase` holds the case author's name and email,
// `sourceDesignAuthor` the source design's author).
//
// Since #1326 (epic #1321) the designs API returns the document and the row
// side by side (helpers/design-listing.js), and the save routes store the
// sent document as it is: an `ethicapp-design/v2` document is closed, so
// design validation (#1325) refuses one that carries these fields. This list
// is what is left to clean up in documents stored before:
// - upgradeDesignV1ToV2 drops them without a warning
//   (services/design-upgrade/);
// - the takeout package drops them from the v1 documents it exports
//   (services/takeout/content-designs.js, epic #1296, decision "No author
//   emails").
//
// It is every top-level field the listing merged that
// canonical-schemas/ethicapp-v1.schema.json does not define. `public`,
// `locked` and `userOwned`, which the listing merged too, are defined by the
// v1 schema and stay in a v1 document.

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
