import { validateDesign } from "../../helpers/design-validation.js";
import { getDesignAuthorName } from "../../helpers/sharing-policy-helper.js";
import { DESIGN_V2_SCHEMA_VERSION } from "../design-upgrade/design-v2-contract.js";
import { upgradeDesignV1ToV2 } from "../design-upgrade/upgrade-design-v1-to-v2.js";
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
 * The design entries of an `ethicapp-takeout/v2` package (#1332, epic #1321;
 * #1300, epic #1296 for v1): every design the teacher created, archived ones
 * included, as an `ethicapp-design/v2` document and an envelope
 * (takeout-design-envelope/v2), plus one result per design for the
 * manifest's `designs`. canonical-schemas/takeout/README.md ("Design
 * envelopes", "Manifest") is the contract.
 *
 * - A design stored as v2 goes out exactly as stored: the document holds
 *   content only (roadmap #1294, decision 12), so nothing is removed from it.
 * - A design the cutover left as v1 is converted in memory with
 *   upgradeDesignV1ToV2, with fresh keys; the manifest records the
 *   conversion's warnings, by code and path. Its `metainfo` does not reach
 *   the package.
 * - A design whose document does not have the v2 shape (schema, item type
 *   registry and key rules, helpers/design-validation.js), as stored or once
 *   converted, is not exported: the manifest lists it with its errors, and
 *   the package is built all the same (#1296, review decision 2).
 * - Each exported document's completeness is computed with validateDesign,
 *   on the document the package holds.
 * - The envelope names the design's author with getDesignAuthorName, so a
 *   forgotten teacher's design keeps its `author_name` (V55, #1353). No email
 *   is read: the author is a name or null.
 * - The teacher's own case is referenced as included, by the path of its
 *   envelope, which the case builder writes. Another teacher's case is a
 *   reference only (UUID, title, attribution, license), without files
 *   (#1296, review decision 1).
 */

export const DESIGN_ENVELOPE_SCHEMA_VERSION = "takeout-design-envelope/v2";
export const DESIGN_ENVELOPE_KIND = "ethicapp_takeout_design_envelope";

/** How a design was stored (`storedFormat` in the manifest). */
export const STORED_FORMAT = Object.freeze({
    V2:      DESIGN_V2_SCHEMA_VERSION,
    V1:      "ethicapp-v1",
    UNKNOWN: "unknown",
});

/** The code of a v1 design whose conversion threw. */
export const UPGRADE_FAILED_CODE = "upgrade-failed";

// No creator email is selected: an author is attributed by name only.
export const OWN_DESIGNS_SQL = `
    SELECT d.id,
           d.design_uuid,
           d.design,
           d.language_code,
           d.license_code,
           d.attribution_text,
           COALESCE(d.archived, false) AS archived,
           d.created_at,
           d.author_name,
           creator.firstname AS creator_firstname,
           creator.lastname AS creator_lastname,
           creator.name AS creator_name,
           creator.anonymized_at IS NOT NULL AS creator_anonymized,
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
    LEFT JOIN users creator ON creator.id = d.creator
    LEFT JOIN designs original_design ON original_design.id = d.original_design_id
    LEFT JOIN designs imported_from_design ON imported_from_design.id = d.imported_from_design_id
    LEFT JOIN ethical_cases c ON c.id = d.case_id
    WHERE d.creator = $1
    ORDER BY d.id
`;

function isPlainObject(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
}

function parsedDocument(value) {
    if (typeof value !== "string") {
        return value ?? null;
    }
    try {
        return JSON.parse(value);
    } catch {
        return value;
    }
}

/**
 * How a stored design document was stored: `ethicapp-design/v2`, a legacy
 * `ethicapp-v1` document (an object without `schemaVersion`), or neither.
 * @param {unknown} stored
 * @returns {string} One of STORED_FORMAT.
 */
export function storedFormatOf(stored) {
    if (!isPlainObject(stored)) {
        return STORED_FORMAT.UNKNOWN;
    }
    if (stored.schemaVersion === DESIGN_V2_SCHEMA_VERSION) {
        return STORED_FORMAT.V2;
    }
    return stored.schemaVersion === undefined ? STORED_FORMAT.V1 : STORED_FORMAT.UNKNOWN;
}

// What the manifest keeps of an error or a warning: its code and where it
// is, never the values involved, which may quote the document.
function findings(list) {
    return list.map(({ code, path }) => ({ code: String(code), path: String(path ?? "") }));
}

function nonEmptyString(value) {
    return typeof value === "string" && value !== "" ? value : null;
}

// The title a design left out is listed under: the one the library shows.
function storedTitle(stored) {
    if (!isPlainObject(stored)) {
        return null;
    }
    const metainfoTitle = isPlainObject(stored.metainfo)
        ? nonEmptyString(stored.metainfo.title)
        : null;
    return metainfoTitle ?? (typeof stored.title === "string" ? stored.title : null);
}

/**
 * A name as an envelope may carry it: trimmed, and null when it is empty or
 * holds an email address. getDesignAuthorName and the copy routes fall back
 * to an account's email when it has no name, and a package never carries
 * another teacher's email (#1296, decision "No author emails").
 * @param {unknown} value
 * @returns {string|null}
 */
export function nameWithoutEmail(value) {
    const name = typeof value === "string" ? value.trim() : "";
    return name === "" || name.includes("@") ? null : name;
}

/**
 * The package's copy of a stored design document (#1332): the document the
 * package holds, how it was stored, the warnings of its conversion and its
 * completeness, or the errors that keep it out of the package.
 * @param {unknown} storedValue - designs.design as the database returns it.
 * @param {Object} [options]
 * @param {() => string} [options.newKey] - Key generator for the conversion
 *     of a v1 document (default: upgradeDesignV1ToV2's).
 * @param {object} [options.registry] - The item type registry (default:
 *     validateDesign's).
 * @returns {{ storedFormat: string, exported: true, document: object,
 *     upgradeWarnings: Array<{ code: string, path: string }>,
 *     complete: boolean, completenessErrors: Array<{ code: string, path: string }> }
 *   | { storedFormat: string, exported: false,
 *     errors: Array<{ code: string, path: string }> }}
 */
export function packageDesignDocument(storedValue, { newKey, registry } = {}) {
    const stored = parsedDocument(storedValue);
    const storedFormat = storedFormatOf(stored);
    const leftOut = errors => ({ storedFormat, exported: false, errors: findings(errors) });

    let document;
    let upgradeWarnings = [];
    if (storedFormat === STORED_FORMAT.V1) {
        let upgraded;
        try {
            upgraded = upgradeDesignV1ToV2(stored, newKey ? { newKey } : {});
        } catch {
            return leftOut([{ code: UPGRADE_FAILED_CODE, path: "" }]);
        }
        if (upgraded.document === null || upgraded.errors.length > 0) {
            return leftOut(upgraded.errors);
        }
        document = upgraded.document;
        upgradeWarnings = findings(upgraded.warnings);
    } else {
        document = isPlainObject(stored) ? structuredClone(stored) : stored;
    }

    const { shapeErrors, completenessErrors } = validateDesign(document,
        registry ? { registry } : undefined);
    if (shapeErrors.length > 0) {
        return leftOut(shapeErrors);
    }
    return {
        storedFormat,
        exported:           true,
        document,
        upgradeWarnings,
        complete:           completenessErrors.length === 0,
        completenessErrors: findings(completenessErrors),
    };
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

function designEntries(row, options) {
    const designUuid = packageUuid(row.design_uuid);
    const directory = designDirectory(designUuid);
    const documentPath = `${directory}/design.json`;
    const stored = parsedDocument(row.design);
    const packaged = packageDesignDocument(stored, options);

    if (!packaged.exported) {
        return {
            entries: [],
            design:  {
                designUuid,
                title:        storedTitle(stored),
                exported:     false,
                storedFormat: packaged.storedFormat,
                errors:       packaged.errors,
            },
        };
    }

    const { document } = packaged;
    const envelope = {
        schemaVersion: DESIGN_ENVELOPE_SCHEMA_VERSION,
        kind:          DESIGN_ENVELOPE_KIND,
        designUuid,
        title:         document.title,
        author:        nameWithoutEmail(getDesignAuthorName(row, stored)),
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
            sourceAuthor:           nameWithoutEmail(row.source_design_author),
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
        design: {
            designUuid,
            title:              document.title,
            exported:           true,
            document:           documentPath,
            storedFormat:       packaged.storedFormat,
            upgradeWarnings:    packaged.upgradeWarnings,
            complete:           packaged.complete,
            completenessErrors: packaged.completenessErrors,
        },
    };
}

/**
 * The design entries of the teacher's takeout package and the manifest
 * result of each design. See content-entries.js for the builder contract.
 * @param {Object} options
 * @param {number} options.userId - The teacher.
 * @param {(sql: string, params: unknown[]) => Promise<object[]>} [options.dbQuery]
 * @param {{ warn: Function }} [options.logger]
 * @param {() => string} [options.newKey] - The keys of converted v1
 *     documents, for tests.
 * @param {object} [options.registry] - The item type registry, for tests.
 * @returns {Promise<{ entries: Array<object>, designs: Array<object> }>}
 */
export async function buildDesignEntries({
    userId,
    dbQuery = defaultDbQuery,
    logger = console,
    newKey,
    registry,
} = {}) {
    assertTakeoutUserId(userId);
    const rows = await dbQuery(OWN_DESIGNS_SQL, [Number(userId)]);
    const entries = [];
    const designs = [];
    for (const row of rows) {
        const built = designEntries(row, { newKey, registry });
        if (!built.design.exported) {
            // Where and why, never a value of the document.
            logger.warn(`[takeout] Design ${built.design.designUuid} is not exported.`, {
                storedFormat: built.design.storedFormat,
                errors:       built.design.errors.slice(0, 10),
            });
        }
        entries.push(...built.entries);
        designs.push(built.design);
    }
    return { entries, designs };
}
