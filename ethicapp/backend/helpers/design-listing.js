// How the designs API returns a design (#1326, epic #1321): the stored
// document and the fields of its row side by side, `{ design, ...row }`.
//
// `design` is `designs.design` exactly as stored: an `ethicapp-design/v2`
// document holds content only (canonical-schemas/design/README.md). Nothing
// from the row or its joins is merged into it, so a client that saves the
// document it received cannot write row fields into it. The case, the
// language, the license, the tags, the sharing state and the lineage are
// columns (roadmap #1294, decision 12) and come back as top-level fields; the
// save routes read them from top-level fields of the request too.
//
// Another teacher's design names its author from the creator's account:
// `authorName`, and `authorEmail` unless the account was anonymized (#877).
// An anonymized creator's design is attributed to the name forgetting kept,
// the row's `author_name` (#1353; getDesignAuthorName).
// The teacher's own designs carry null in both. The stored completeness
// (#1325) is a row field too: `complete`, and on GET /designs/:id also
// `completenessErrors`. So is `available` (#1331, decision D): whether every
// item type the document uses is available, computed from the stored
// document (helpers/design-availability.js); the library hides edit and
// launch for a design that is not.

import { isDesignAvailable } from "./design-availability.js";
import { designCreatedAt, designUsesAiServices } from "./design-list-fields.js";
import {
    CASE_DEFAULT_LICENSE,
    DEFAULT_LANGUAGE_CODE,
    DESIGN_DEFAULT_LICENSE,
    PRIVATE_VISIBILITY,
    PUBLIC_VISIBILITY,
    getDesignAuthorName,
    isPublicVisibility,
    normalizeVisibility,
} from "./sharing-policy-helper.js";

function storedDocument(value) {
    if (typeof value !== "string") {
        return value ?? null;
    }
    try {
        return JSON.parse(value);
    } catch {
        return null;
    }
}

function associatedCaseOf(row) {
    if (!row.case_id) {
        return null;
    }
    return {
        id:                    row.case_id,
        title:                 row.case_title,
        authorFirstname:       row.case_author_firstname,
        authorLastname:        row.case_author_lastname,
        authorEmail:           row.case_author_email,
        visibility:            row.case_visibility || PRIVATE_VISIBILITY,
        licenseCode:           row.case_license_code || CASE_DEFAULT_LICENSE,
        languageCode:          row.case_language_code || DEFAULT_LANGUAGE_CODE,
        archived:              row.case_archived === true,
        attributionText:       row.case_attribution_text,
        originalCaseId:        row.case_original_case_id,
        importedFromCaseId:    row.case_imported_from_case_id,
        sourceCaseTitle:       row.case_source_case_title,
        sourceCaseAuthor:      row.case_source_case_author,
        sourceCaseLicenseCode: row.case_source_case_license_code,
        isEditableCopy:        row.case_is_editable_copy !== false,
        rightsStatus:          row.case_rights_status,
        licenseNotes:          row.case_license_notes,
        permissionStatement:   row.case_permission_statement,
        commercialSource:      row.case_commercial_source,
    };
}

// The author of another teacher's design. An anonymized creator's address
// names no one, so none is given.
function authorOf(row, document) {
    if (row.user_owned) {
        return { authorName: null, authorEmail: null };
    }
    const authorName = getDesignAuthorName(row, document) || null;
    const authorEmail = authorName && row.creator_anonymized !== true
        ? row.creator_email || null
        : null;
    return { authorName, authorEmail };
}

/**
 * A design as GET /designs returns it.
 *
 * @param {object} row - A row of the GET /designs query.
 * @returns {object} `{ design, id, uuid, ...row fields }`, where `design` is
 *     the stored document, unchanged.
 */
export function normalizeDesignRow(row) {
    const document = storedDocument(row.design);
    const visibility = normalizeVisibility(
        row.visibility,
        row.public ? PUBLIC_VISIBILITY : PRIVATE_VISIBILITY
    );

    return {
        design:                  document,
        id:                      row.id,
        // The design's stable UUID (#1297), which the takeout export uses.
        uuid:                    row.design_uuid,
        public:                  isPublicVisibility(visibility),
        visibility,
        // Whether activities use it (epic #1364, decision D): it cannot be
        // deleted, and the Designs page shows it in use.
        inUse:                   row.in_use === true,
        archived:                row.archived === true,
        licenseCode:             row.license_code || DESIGN_DEFAULT_LICENSE,
        languageCode:            row.language_code || DEFAULT_LANGUAGE_CODE,
        attributionText:         row.attribution_text,
        originalDesignId:        row.original_design_id,
        importedFromDesignId:    row.imported_from_design_id,
        sourceDesignTitle:       row.source_design_title,
        sourceDesignAuthor:      row.source_design_author,
        sourceDesignLicenseCode: row.source_design_license_code,
        isEditableCopy:          row.is_editable_copy !== false,
        caseId:                  row.case_id,
        tags:                    Array.isArray(row.tags) ? row.tags : [],
        associatedCase:          associatedCaseOf(row),
        userOwned:               row.user_owned,
        ...authorOf(row, document),

        // For the launch wizard's list (#967).
        createdAt:      designCreatedAt(row.created_at),
        usesAiServices: designUsesAiServices(document),

        // The stored completeness (#1325): null until the design is saved
        // as a v2 document.
        complete:  row.complete ?? null,
        // Whether it can be edited and launched (#1331): null for a document
        // that is not v2.
        available: isDesignAvailable(document),
    };
}

/**
 * A design as GET /designs/:id returns it: the stored document and the
 * columns of its own row, without the joins of the list.
 *
 * @param {object} row - `id`, `design_uuid`, `design`, `creator`,
 *     `visibility`, `public`, `archived`, `case_id`,
 *     `language_code`, `license_code`, `attribution_text`, `created_at`,
 *     `complete`, `completeness_errors` and `in_use`.
 * @param {number|string} userId - The teacher who reads it.
 * @returns {object}
 */
export function designFromOwnRow(row, userId) {
    const document = storedDocument(row.design);
    const visibility = normalizeVisibility(
        row.visibility,
        row.public ? PUBLIC_VISIBILITY : PRIVATE_VISIBILITY
    );
    return {
        design:          document,
        id:              row.id,
        uuid:            row.design_uuid,
        public:          isPublicVisibility(visibility),
        visibility,
        archived:        row.archived === true,
        caseId:          row.case_id ?? null,
        languageCode:    row.language_code || DEFAULT_LANGUAGE_CODE,
        licenseCode:     row.license_code || DESIGN_DEFAULT_LICENSE,
        attributionText: row.attribution_text ?? null,
        userOwned:       row.creator !== null && row.creator !== undefined
            && Number(row.creator) === Number(userId),
        createdAt:          designCreatedAt(row.created_at),
        // The stored completeness and its errors (#1325), null for a design
        // not yet saved as a v2 document.
        complete:           row.complete ?? null,
        completenessErrors: row.completeness_errors ?? null,
        // Whether it can be edited and launched (#1331), as in the list.
        available:          isDesignAvailable(document),
        // Whether activities use it (epic #1364): the editor then shows its
        // case and language read-only, as a save may not change them.
        inUse:              row.in_use === true,
    };
}
