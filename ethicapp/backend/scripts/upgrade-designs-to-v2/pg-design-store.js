// The PostgreSQL store of the cutover script (epic #1321, sub-issues #1327
// and #1350): reads `designs` in id order, in batches, with what the
// conversion needs from the creator's account and the design's claim
// typology, and writes a batch in one transaction.
//
// A design's `version` is its document as text, exactly as read. Every write
// replaces a row only while the stored document is still equal to it, so a
// design saved between the read and the write is left as its author saved it
// and reported as changed; a design deleted in between is reported the same
// way. A claim typology is written only after its design, in the same
// transaction, and only while its document, input hash and status are still
// the ones read.
import { getCaseAnalysis } from "../../helpers/case-analyses-helper.js";
import { getCaseRow, loadDesignCase } from "../../helpers/design-analysis-input-helper.js";
import { CLAIM_TYPOLOGY_SERVICE_ID } from "../../helpers/tutor-claim-typology.js";

export const READ_DESIGNS_SQL = `
    SELECT d.id, d.design_uuid::text AS uuid, d.creator, d.design::text AS design_text,
           d.case_id, d.complete, d.author_name IS NULL AS author_name_missing,
           COALESCE(u.anonymized_at IS NOT NULL, FALSE) AS creator_anonymized
    FROM designs AS d
    LEFT JOIN users AS u ON u.id = d.creator
    WHERE d.id > $1
    ORDER BY d.id
    LIMIT $2
`;

// The conversion of a v1 design: the v2 document with the completeness a save
// would store (V54), and, for a creator who is anonymized when the statement
// runs, the name kept from `metainfo.author` (V55, decision F) unless the
// design already has one. $6 is NULL when there is no name to keep.
export const WRITE_DESIGN_SQL = `
    UPDATE designs
    SET design = $2::jsonb,
        complete = $4,
        completeness_errors = $5::jsonb,
        author_name = COALESCE(author_name, CASE
            WHEN EXISTS (
                SELECT 1 FROM users AS u
                WHERE u.id = designs.creator AND u.anonymized_at IS NOT NULL
            ) THEN $6::text
        END)
    WHERE id = $1 AND design = $3::jsonb
`;

// The completeness of a design already v2 that has none stored.
export const WRITE_COMPLETENESS_SQL = `
    UPDATE designs
    SET complete = $2,
        completeness_errors = $3::jsonb
    WHERE id = $1 AND design = $4::jsonb AND complete IS NULL
`;

export const READ_CLAIM_TYPOLOGIES_SQL = `
    SELECT design_id, status, error_code, document::text AS document_text, input_hash
    FROM design_analyses
    WHERE design_id = ANY($1::int[])
      AND service_id = $2
      AND document IS NOT NULL
`;

// updated_at is left as it is: it dates the latest generation, and an
// in-flight generation counts as stale from it.
export const WRITE_CLAIM_TYPOLOGY_SQL = `
    UPDATE design_analyses
    SET document = $3::jsonb,
        input_hash = $4::text
    WHERE design_id = $1
      AND service_id = $2
      AND document = $5::jsonb
      AND input_hash IS NOT DISTINCT FROM $6::text
      AND status = $7
`;

/**
 * @param {{ query: Function, connect: Function }} pool A pg Pool.
 * @returns {import("./run-design-upgrade.js").DesignStore}
 */
export function createPgDesignStore(pool) {
    // rpg2.execSQL's signature over this pool, for the helpers that take it.
    const poolQuery = async ({ sql, sqlParams }) => (await pool.query(sql, sqlParams)).rows;

    return {
        async readBatch({ afterId, limit }) {
            const { rows } = await pool.query(READ_DESIGNS_SQL, [afterId, limit]);
            return rows.map(row => ({
                id:                row.id,
                uuid:              row.uuid,
                creatorId:         row.creator,
                document:          row.design_text === null ? null : JSON.parse(row.design_text),
                version:           row.design_text,
                caseId:            row.case_id,
                complete:          row.complete,
                authorNameMissing: row.author_name_missing,
                creatorAnonymized: row.creator_anonymized,
            }));
        },

        async readClaimTypologies(designIds) {
            if (designIds.length === 0) {
                return [];
            }
            const { rows } = await pool.query(READ_CLAIM_TYPOLOGIES_SQL, [
                designIds,
                CLAIM_TYPOLOGY_SERVICE_ID,
            ]);
            return rows.map(row => ({
                designId:  row.design_id,
                status:    row.status,
                errorCode: row.error_code,
                document:  JSON.parse(row.document_text),
                version:   row.document_text,
                inputHash: row.input_hash,
            }));
        },

        // The design's case as design analysis adapters receive it.
        loadDesignCase(caseId) {
            return loadDesignCase(caseId, { getCase: id => getCaseRow(id, poolQuery) });
        },

        // A case analysis row, such as the evidence inventory the claim
        // typology's input includes.
        getCaseAnalysis({ caseId, serviceId }) {
            return getCaseAnalysis({ caseId, serviceId }, poolQuery);
        },

        async writeBatch(designs) {
            const client = await pool.connect();
            try {
                await client.query("BEGIN");
                const writtenIds = [];
                const typologyWrittenIds = [];
                for (const design of designs) {
                    if (await writeDesign(client, design)) {
                        writtenIds.push(design.id);
                        if (design.typology && await writeTypology(client, design)) {
                            typologyWrittenIds.push(design.id);
                        }
                    }
                }
                await client.query("COMMIT");
                return { writtenIds, typologyWrittenIds };
            } catch (error) {
                await client.query("ROLLBACK").catch(() => {});
                throw error;
            } finally {
                client.release();
            }
        },
    };
}

// A conversion carries `document`; storing the completeness of a design
// already v2 does not.
async function writeDesign(client, { id, version, document, completeness, authorName = null }) {
    const errors = JSON.stringify(completeness.completenessErrors);
    const result = document === undefined
        ? await client.query(WRITE_COMPLETENESS_SQL, [id, completeness.complete, errors, version])
        : await client.query(WRITE_DESIGN_SQL, [
            id,
            JSON.stringify(document),
            version,
            completeness.complete,
            errors,
            authorName,
        ]);
    return result.rowCount === 1;
}

async function writeTypology(client, { id, typology }) {
    const result = await client.query(WRITE_CLAIM_TYPOLOGY_SQL, [
        id,
        CLAIM_TYPOLOGY_SERVICE_ID,
        JSON.stringify(typology.document),
        typology.inputHash,
        typology.version,
        typology.inputHashBefore,
        typology.status,
    ]);
    return result.rowCount === 1;
}
