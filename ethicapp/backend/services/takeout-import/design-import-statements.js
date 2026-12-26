import { associableCaseSql } from "../../helpers/design-case-association.js";
import { PRIVATE_VISIBILITY } from "../../helpers/sharing-policy-helper.js";
import { caseImportStatements } from "./case-import-statements.js";

/**
 * The statements of the design import (#1464, epic #1460), each run on the
 * client of one design's transaction (design-importer.js). The account lock,
 * the stored outcomes, licenses, languages and tag matching are the case
 * import's (case-import-statements.js).
 */

export const DESIGN_BY_UUID_SQL = `
    SELECT id, design_uuid, creator
    FROM designs
    WHERE design_uuid = $1::uuid
`;

// $1 case id, $2 teacher id. The local case an included case was imported
// as, or found as, when it still exists: an import run again after its
// lease ended takes it from the stored outcome, and the teacher may have
// deleted it since.
export const OWN_CASE_SQL = `
    SELECT id, case_uuid
    FROM ethical_cases
    WHERE id = $1
      AND creator = $2
`;

// $1 case UUID, $2 teacher id. A case the teacher may link a design to, by
// the rule of the editor's case search and of the design save routes
// (helpers/design-case-association.js): the teacher's own or public, and not
// archived.
export const READABLE_CASE_BY_UUID_SQL = `
    SELECT c.id, c.case_uuid
    FROM ethical_cases AS c
    WHERE c.case_uuid = $1::uuid
      AND ${associableCaseSql("c", "$2")}
`;

// The design row: private (roadmap decision 12), owned by the teacher, with
// no local lineage references (the package's lineage names designs of the
// source installation) but its text snapshots, the stored document's
// completeness (V54), and the envelope's creation time, or now when it has
// none. content_revision and is_editable_copy take their defaults, as for a
// design created in the editor (POST /designs). Returns no row when
// another design already has the UUID.
export const INSERT_DESIGN_SQL = `
    INSERT INTO designs
        (design_uuid, creator, design, case_id, visibility, public,
         license_code, attribution_text,
         original_design_id, imported_from_design_id,
         source_design_title, source_design_author, source_design_license_code,
         language_code, archived, complete, completeness_errors, created_at)
    VALUES
        ($1::uuid, $2, $3::jsonb, $4, '${PRIVATE_VISIBILITY}', false,
         $5, $6,
         NULL, NULL,
         $7, $8, $9,
         $10, $11, $12, $13::jsonb, COALESCE($14::timestamptz, NOW()))
    ON CONFLICT (design_uuid) DO NOTHING
    RETURNING id
`;

export const INSERT_DESIGN_TAGS_SQL = `
    INSERT INTO designs_tags (design_id, tag_id, assigned_by)
    SELECT $1, tag_id, $3
    FROM unnest($2::integer[]) AS tag_id
    ON CONFLICT (design_id, tag_id) DO NOTHING
`;

async function rowsOf(client, sql, params) {
    return (await client.query(sql, params)).rows;
}

const caseOf = row => (row ? { id: Number(row.id), uuid: String(row.case_uuid) } : null);

/**
 * The statements on a transaction's client.
 * @param {{ query: Function }} client
 */
export function designImportStatements(client) {
    const shared = caseImportStatements(client);
    return {
        lockTeacher:    shared.lockTeacher,
        loadOutcomes:   shared.loadOutcomes,
        recordOutcome:  shared.recordOutcome,
        knownLicenses:  shared.knownLicenses,
        knownLanguages: shared.knownLanguages,
        matchingTags:   shared.matchingTags,

        /** @returns {Promise<{ id: number, uuid: string, creator: number }|null>} */
        async findDesignByUuid(uuid) {
            const [row] = await rowsOf(client, DESIGN_BY_UUID_SQL, [uuid]);
            if (!row) {
                return null;
            }
            return {
                id:      Number(row.id),
                uuid:    String(row.design_uuid),
                creator: Number(row.creator),
            };
        },

        /** @returns {Promise<{ id: number, uuid: string }|null>} The teacher's case, if any. */
        async ownCase(caseId, teacherId) {
            const [row] = await rowsOf(client, OWN_CASE_SQL, [caseId, teacherId]);
            return caseOf(row);
        },

        /** @returns {Promise<{ id: number, uuid: string }|null>} A case the teacher may link. */
        async readableCaseByUuid(caseUuid, teacherId) {
            const [row] = await rowsOf(client, READABLE_CASE_BY_UUID_SQL, [caseUuid, teacherId]);
            return caseOf(row);
        },

        /**
         * Inserts the design row.
         * @returns {Promise<number|null>} The design's id, or null when
         *     another design has the UUID.
         */
        async insertDesign(row) {
            const [inserted] = await rowsOf(client, INSERT_DESIGN_SQL, [
                row.uuid,
                row.creator,
                JSON.stringify(row.document),
                row.caseId,
                row.licenseCode,
                row.attribution,
                row.sourceTitle,
                row.sourceAuthor,
                row.sourceLicenseCode,
                row.languageCode,
                row.archived,
                row.complete,
                JSON.stringify(row.completenessErrors),
                row.createdAt,
            ]);
            return inserted ? Number(inserted.id) : null;
        },

        async insertTags(designId, tagIds, assignedBy) {
            if (tagIds.length > 0) {
                await client.query(INSERT_DESIGN_TAGS_SQL, [designId, tagIds, assignedBy]);
            }
        },
    };
}
