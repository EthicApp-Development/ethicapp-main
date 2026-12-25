import { replaceCaseDocuments } from "../../helpers/case-documents.js";
import { replaceCaseVideos } from "../../helpers/case-videos.js";
import { PRIVATE_VISIBILITY } from "../../helpers/sharing-policy-helper.js";
import { ENQUEUE_CASE_JOB_SQL } from "../../workers/pdf-render-job-statements.js";
import { importedAuthorEmail } from "./case-import-plan.js";

/**
 * The statements of the case import (#1463, epic #1460), each run on the
 * client of one case's transaction (case-importer.js). They are kept apart
 * from the importer so that the importer can be tested with a fake store
 * and these against PostgreSQL.
 */

// Locks the importing teacher's account for the case's transaction, as the
// teacher's activity writes do (helpers/teacher-activity-writes.js):
// forgetting holds the row FOR UPDATE before it reads the teacher's
// materials, so a case either commits before forgetting reads them or sees
// the account anonymized and writes nothing. No row: the account is gone or
// anonymized.
export const LOCK_TEACHER_SQL = `
    SELECT id, mail
    FROM users
    WHERE id = $1
      AND anonymized_at IS NULL
    FOR SHARE
`;

export const CASE_BY_UUID_SQL = `
    SELECT id, case_uuid, creator
    FROM ethical_cases
    WHERE case_uuid = $1::uuid
`;

export const KNOWN_LICENSES_SQL = "SELECT code FROM licenses WHERE code = ANY($1::text[])";

export const KNOWN_LANGUAGES_SQL = "SELECT code FROM languages WHERE code = ANY($1::text[])";

// $1 taxonomy codes, $2 category codes, $3 tag codes, one triple per tag.
export const MATCHING_TAGS_SQL = `
    SELECT t.id,
           tc.taxonomy_code,
           tc.code AS category_code,
           t.code AS tag_code,
           t.usable_for_cases,
           t.is_active
    FROM tags t
    INNER JOIN tag_categories tc ON tc.id = t.category_id
    INNER JOIN unnest($1::text[], $2::text[], $3::text[])
        AS wanted (taxonomy_code, category_code, tag_code)
        ON wanted.taxonomy_code = tc.taxonomy_code
       AND wanted.category_code = tc.code
       AND wanted.tag_code = t.code
`;

export const NEXT_CASE_ID_SQL =
    "SELECT nextval(pg_get_serial_sequence('ethical_cases', 'id')) AS id";

const NEXT_AUTHOR_ID_SQL =
    "SELECT nextval(pg_get_serial_sequence('ethical_case_author', 'id')) AS id";

// The case row: private (roadmap decision 12), owned by the teacher, with no
// local lineage references (the package's lineage names cases of the
// source installation), and the envelope's times, or now when it has none.
// Returns no row when another case already has the UUID.
export const INSERT_CASE_SQL = `
    INSERT INTO ethical_cases
        (id, case_uuid, title, author_firstname, author_lastname, author_email, pdf_path,
         creator, visibility, license_code, attribution_text,
         original_case_id, imported_from_case_id,
         source_case_title, source_case_author, source_case_license_code,
         rights_status, license_notes, permission_statement, commercial_source,
         language_code, archived, created_at, updated_at)
    VALUES
        ($1, $2::uuid, $3, $4, $5, $6, $7,
         $8, '${PRIVATE_VISIBILITY}', $9, $10,
         NULL, NULL,
         $11, $12, $13,
         $14, $15, $16, $17,
         $18, $19,
         COALESCE($20::timestamptz::timestamp, NOW()),
         COALESCE($21::timestamptz::timestamp, NOW()))
    ON CONFLICT (case_uuid) DO NOTHING
    RETURNING id, case_uuid
`;

// The teacher's own author entry, by the account's email: created with the
// envelope's names when there is none; an existing entry keeps its names,
// which other cases share.
export const TEACHER_AUTHOR_SQL = `
    WITH inserted AS (
        INSERT INTO ethical_case_author (author_firstname, author_lastname, author_email)
        VALUES ($1, $2, $3)
        ON CONFLICT ((LOWER(author_email))) DO NOTHING
        RETURNING id
    )
    SELECT id FROM inserted
    UNION ALL
    SELECT id FROM ethical_case_author WHERE LOWER(author_email) = LOWER($3)
    LIMIT 1
`;

export const INSERT_AUTHOR_SQL = `
    INSERT INTO ethical_case_author (id, author_firstname, author_lastname, author_email)
    VALUES ($1, $2, $3, $4)
`;

export const LINK_AUTHOR_SQL = `
    INSERT INTO ethical_cases_authors (case_id, author_id, user_id, author_order, is_primary)
    VALUES ($1, $2, $3, $4, $5)
    ON CONFLICT (case_id, author_id) DO NOTHING
`;

export const INSERT_CASE_TAGS_SQL = `
    INSERT INTO ethical_cases_tags (case_id, tag_id, assigned_by)
    SELECT $1, tag_id, $3
    FROM unnest($2::integer[]) AS tag_id
    ON CONFLICT (case_id, tag_id) DO NOTHING
`;

async function rowsOf(client, sql, params) {
    return (await client.query(sql, params)).rows;
}

/**
 * The statements on a transaction's client.
 * @param {{ query: Function }} client
 */
export function caseImportStatements(client) {
    return {
        /** @returns {Promise<{ id: number, mail: string|null }|null>} */
        async lockTeacher(userId) {
            const [row] = await rowsOf(client, LOCK_TEACHER_SQL, [userId]);
            return row ? { id: Number(row.id), mail: row.mail ?? null } : null;
        },

        /** @returns {Promise<{ id: number, uuid: string, creator: number }|null>} */
        async findCaseByUuid(uuid) {
            const [row] = await rowsOf(client, CASE_BY_UUID_SQL, [uuid]);
            return row
                ? { id: Number(row.id), uuid: String(row.case_uuid), creator: Number(row.creator) }
                : null;
        },

        /** The codes, of those given, that are licenses of the installation. */
        async knownLicenses(codes) {
            const wanted = codes.filter(code => typeof code === "string");
            if (wanted.length === 0) {
                return new Set();
            }
            const rows = await rowsOf(client, KNOWN_LICENSES_SQL, [wanted]);
            return new Set(rows.map(row => row.code));
        },

        /** The codes, of those given, that are languages of the installation. */
        async knownLanguages(codes) {
            const wanted = codes.filter(code => typeof code === "string");
            if (wanted.length === 0) {
                return new Set();
            }
            const rows = await rowsOf(client, KNOWN_LANGUAGES_SQL, [wanted]);
            return new Set(rows.map(row => row.code));
        },

        /** The installation's tags with the codes of the envelope's tags. */
        async matchingTags(tags) {
            if (tags.length === 0) {
                return [];
            }
            return rowsOf(client, MATCHING_TAGS_SQL, [
                tags.map(tag => tag.taxonomyCode),
                tags.map(tag => tag.categoryCode),
                tags.map(tag => tag.tagCode),
            ]);
        },

        async nextCaseId() {
            const [row] = await rowsOf(client, NEXT_CASE_ID_SQL, []);
            return Number(row.id);
        },

        /**
         * Inserts the case row.
         * @returns {Promise<boolean>} false when another case has the UUID.
         */
        async insertCase(row) {
            const inserted = await rowsOf(client, INSERT_CASE_SQL, [
                row.id,
                row.uuid,
                row.title,
                row.authorFirstname,
                row.authorLastname,
                row.authorEmail,
                row.pdfPath,
                row.creator,
                row.licenseCode,
                row.attribution,
                row.sourceTitle,
                row.sourceAuthor,
                row.sourceLicenseCode,
                row.rightsStatus,
                row.licenseNotes,
                row.permissionStatement,
                row.commercialSource,
                row.languageCode,
                row.archived,
                row.createdAt,
                row.updatedAt,
            ]);
            return inserted.length > 0;
        },

        /**
         * The author entry of one planned author: the teacher's own entry
         * for an author with `isTeacher` when the account has an email, or
         * else a new entry with an address of the .invalid domain.
         * @returns {Promise<{ authorId: number, email: string }>}
         */
        async authorEntry(author, teacher) {
            if (author.isTeacher && teacher.mail) {
                const [row] = await rowsOf(client, TEACHER_AUTHOR_SQL,
                    [author.firstname, author.lastname, teacher.mail]);
                return { authorId: Number(row.id), email: teacher.mail };
            }
            const [{ id }] = await rowsOf(client, NEXT_AUTHOR_ID_SQL, []);
            const authorId = Number(id);
            const email = importedAuthorEmail(authorId);
            await client.query(INSERT_AUTHOR_SQL,
                [authorId, author.firstname, author.lastname, email]);
            return { authorId, email };
        },

        async linkAuthor({ caseId, authorId, userId, order, primary }) {
            await client.query(LINK_AUTHOR_SQL, [caseId, authorId, userId, order, primary]);
        },

        async insertTags(caseId, tagIds, assignedBy) {
            if (tagIds.length > 0) {
                await client.query(INSERT_CASE_TAGS_SQL, [caseId, tagIds, assignedBy]);
            }
        },

        async insertVideos(caseId, videoIds) {
            await replaceCaseVideos(client, caseId, videoIds);
        },

        async insertDocuments(caseId, documents) {
            await replaceCaseDocuments(client, caseId, documents);
        },

        /**
         * Queues the render of the case's PDF (ENQUEUE_CASE_JOB_SQL), in the
         * case's transaction: the job commits with the case, so the worker
         * can only claim it once the case and its PDF exist, and a process
         * that dies after the commit cannot leave the case without a render.
         */
        async queueRender({ caseId, pdfPath, sha256, byteCount, metadata }) {
            await client.query(ENQUEUE_CASE_JOB_SQL,
                [caseId, pdfPath, sha256, byteCount, JSON.stringify(metadata)]);
        },
    };
}
