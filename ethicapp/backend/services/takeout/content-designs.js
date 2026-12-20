import {
    ROW_DERIVED_DESIGN_FIELDS,
    withoutRowDerivedFields,
} from "../../helpers/design-document.js";
import {
    readInstallationName,
    withInstallationInstitution,
} from "../../helpers/design-institution.js";
import { DESIGN_SCHEMA_FILE, validateDesignDocument } from "./content-schemas.js";
import {
    assertTakeoutUserId,
    caseEnvelopePath,
    defaultDbQuery,
    designDirectory,
    isoDateTimeOrNull,
    normalizeTagCodes,
    packageUuid,
    tagCodesJsonSql,
    textOrNull,
} from "./content-shared.js";

/**
 * The design entries of a takeout package (#1300, epic #1296): every design
 * the teacher created, archived ones included, as its v1 document and an
 * envelope (takeout-design-envelope/v1), plus one validation result per
 * document for the manifest. canonical-schemas/takeout/README.md ("Design
 * envelopes", "Manifest") is the contract.
 *
 * - The document goes out as stored, without the fields GET /designs derives
 *   from the row (ROW_DERIVED_DOCUMENT_FIELDS) and without a `metainfo.email`
 *   that is not the exporting teacher's own address (#1342); nothing else is
 *   corrected (#1296, review decision 2). The row is their source of truth,
 *   and the envelope carries what the package needs of it.
 * - An empty or missing `metainfo.institution` is filled with the
 *   installation's name, read once per package, before validation, when the
 *   installation has one (#1341, helpers/design-institution.js). A non-empty
 *   one goes out as stored.
 * - A design that does not validate against ethicapp-v1.schema.json is
 *   exported all the same, with its leaf errors in `designValidations`.
 * - The teacher's own case is referenced as included, by the path of its
 *   envelope, which the case builder writes. Another teacher's case is a
 *   reference only (UUID, title, attribution, license), without files
 *   (#1296, review decision 1).
 */

export const DESIGN_ENVELOPE_SCHEMA_VERSION = "takeout-design-envelope/v1";
export const DESIGN_ENVELOPE_KIND = "ethicapp_takeout_design_envelope";

// Fields of a stored document whose source of truth is the designs row: the
// top-level fields normalizeDesignRow (controllers/designs.js) merges into a
// listed design that ethicapp-v1.schema.json does not define. The editor sent
// them back on save until the save routes dropped them, so stored documents
// may hold them. Beyond the stale `caseId`, `tags` and `languageCode` of
// review decision 2, they include `associatedCase`, whose `authorEmail` is the
// case author's (decision "No author emails"), and the source design's author.
// The fields the schema defines (`public`, `locked`, `userOwned`, `metainfo`)
// stay as stored, so that validation results do not change, except for a
// `metainfo.email` that is not the teacher's (packageDesignDocument) and an
// empty `metainfo.institution`, which is filled (#1341). The list lives in
// helpers/design-document.js, which the save routes share.
export const ROW_DERIVED_DOCUMENT_FIELDS = ROW_DERIVED_DESIGN_FIELDS;

export const OWN_DESIGNS_SQL = `
    SELECT d.id,
           d.design_uuid,
           d.design,
           d.language_code,
           d.license_code,
           d.attribution_text,
           COALESCE(d.archived, false) AS archived,
           d.created_at,
           original_design.design_uuid AS original_design_uuid,
           imported_from_design.design_uuid AS imported_from_design_uuid,
           d.source_design_title,
           d.source_design_author,
           d.source_design_license_code,
           c.case_uuid,
           (c.creator = $1) AS case_is_own,
           c.title AS case_title,
           c.attribution_text AS case_attribution_text,
           c.license_code AS case_license_code,
           ${tagCodesJsonSql("designs_tags", "design_id", "d")} AS tags
    FROM designs d
    LEFT JOIN designs original_design ON original_design.id = d.original_design_id
    LEFT JOIN designs imported_from_design ON imported_from_design.id = d.imported_from_design_id
    LEFT JOIN ethical_cases c ON c.id = d.case_id
    WHERE d.creator = $1
    ORDER BY d.id
`;

// The exporting teacher's own address, the only one a design document in
// the package may keep at `metainfo.email` (#1342).
export const TEACHER_EMAIL_SQL = `
    SELECT mail
    FROM users
    WHERE id = $1
`;

function isPlainObject(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
}

function comparableEmail(value) {
    return typeof value === "string" ? value.trim().toLowerCase() : "";
}

/**
 * The package's copy of a stored design document: the document without
 * ROW_DERIVED_DOCUMENT_FIELDS, and without its `metainfo.email` unless that
 * is the exporting teacher's own address, compared case-insensitively after
 * trimming (#1342). A copy imported from a colleague's design may hold the
 * colleague's address there, and a downloaded zip is out of reach of the
 * console's erasure (#1296, decision "No author emails"). The schema makes
 * the email optional, so dropping an address does not change the validation
 * result. A stored value that is not an object goes out as it is, and its
 * validation records why it is not a design.
 * @param {unknown} stored
 * @param {Object} [options]
 * @param {string|null} [options.teacherEmail] - The exporting teacher's
 *     address; without one, every `metainfo.email` is dropped.
 * @returns {unknown}
 */
export function packageDesignDocument(stored, { teacherEmail = null } = {}) {
    if (!isPlainObject(stored)) {
        return stored ?? null;
    }
    const document = withoutRowDerivedFields(structuredClone(stored));
    const { metainfo } = document;
    const ownEmail = comparableEmail(teacherEmail);
    if (isPlainObject(metainfo) && Object.hasOwn(metainfo, "email")
        && (!ownEmail || comparableEmail(metainfo.email) !== ownEmail)) {
        delete metainfo.email;
    }
    return document;
}

function designTitle(document) {
    const title = isPlainObject(document) && isPlainObject(document.metainfo)
        ? document.metainfo.title
        : null;
    return typeof title === "string" ? title : null;
}

function caseReference(row) {
    const caseUuid = packageUuid(row.case_uuid);
    if (!caseUuid) {
        return null;
    }
    if (row.case_is_own === true) {
        return { caseUuid, included: true, envelope: caseEnvelopePath(caseUuid) };
    }
    return {
        caseUuid,
        included:    false,
        title:       String(row.case_title ?? ""),
        attribution: textOrNull(row.case_attribution_text),
        licenseCode: textOrNull(row.case_license_code),
    };
}

function designEntries(row, { teacherEmail, installationName }) {
    const designUuid = packageUuid(row.design_uuid);
    const directory = designDirectory(designUuid);
    const documentPath = `${directory}/design.json`;
    const document = withInstallationInstitution(
        packageDesignDocument(row.design, { teacherEmail }),
        installationName
    );
    const validation = validateDesignDocument(document);

    const envelope = {
        schemaVersion: DESIGN_ENVELOPE_SCHEMA_VERSION,
        kind:          DESIGN_ENVELOPE_KIND,
        designUuid,
        title:         designTitle(document),
        case:          caseReference(row),
        languageCode:  textOrNull(row.language_code),
        licenseCode:   textOrNull(row.license_code),
        attribution:   textOrNull(row.attribution_text),
        tags:          normalizeTagCodes(row.tags),
        archived:      row.archived === true,
        createdAt:     isoDateTimeOrNull(row.created_at),
        lineage:       {
            originalDesignUuid:     packageUuid(row.original_design_uuid),
            importedFromDesignUuid: packageUuid(row.imported_from_design_uuid),
            sourceTitle:            textOrNull(row.source_design_title),
            sourceAuthor:           textOrNull(row.source_design_author),
            sourceLicenseCode:      textOrNull(row.source_design_license_code),
        },
        document: documentPath,
    };

    return {
        entries: [
            {
                path:      `${directory}/envelope.json`,
                kind:      "design_envelope",
                mediaType: "application/json",
                document:  envelope,
            },
            {
                path:      documentPath,
                kind:      "design_document",
                mediaType: "application/json",
                document,
            },
        ],
        validation: {
            designUuid,
            document: documentPath,
            schema:   DESIGN_SCHEMA_FILE,
            valid:    validation.valid,
            errors:   validation.errors,
        },
    };
}

/**
 * The design entries of the teacher's takeout package and the validation
 * result of each design document. See content-entries.js for the builder
 * contract.
 * @param {Object} options
 * @param {number} options.userId - The teacher.
 * @param {(sql: string, params: unknown[]) => Promise<object[]>} [options.dbQuery]
 * @returns {Promise<{ entries: Array<object>, designValidations: Array<object> }>}
 */
export async function buildDesignEntries({ userId, dbQuery = defaultDbQuery } = {}) {
    assertTakeoutUserId(userId);
    const rows = await dbQuery(OWN_DESIGNS_SQL, [Number(userId)]);
    const [teacher] = await dbQuery(TEACHER_EMAIL_SQL, [Number(userId)]);
    const installationName = await readInstallationName(dbQuery);
    const entries = [];
    const designValidations = [];
    for (const row of rows) {
        const built = designEntries(row, {
            teacherEmail: teacher?.mail ?? null,
            installationName,
        });
        entries.push(...built.entries);
        designValidations.push(built.validation);
    }
    return { entries, designValidations };
}
