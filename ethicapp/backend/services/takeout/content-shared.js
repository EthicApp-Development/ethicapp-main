import path from "path";

import { uploadsPath as configuredUploadsPath } from "../../config/uploads.config.js";
import { poolQuery } from "../external-service-jobs.service.js";

/**
 * Pieces shared by the case and design builders of a takeout package
 * (#1300, epic #1296; #1332): defaults for their dependencies, the package paths of
 * canonical-schemas/takeout/README.md ("Zip layout"), and the SQL of tags by
 * code.
 */

// The format of every package this release writes (#1332); v1 is no longer
// written (canonical-schemas/takeout/README.md, "Versions").
export const PACKAGE_FORMAT = "ethicapp-takeout/v2";

/** The default `dbQuery`: the backend's pool, as the takeout store uses it. */
export const defaultDbQuery = poolQuery;

/** The uploads root the protected uploads controller serves. */
export function defaultUploadsRoot() {
    return path.resolve(process.cwd(), configuredUploadsPath);
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * A UUID in lower case, as package paths and documents write it, or null
 * when the value is not a UUID.
 * @param {unknown} value
 * @returns {string|null}
 */
export function packageUuid(value) {
    const text = typeof value === "string" ? value.toLowerCase() : "";
    return UUID_PATTERN.test(text) ? text : null;
}

export function caseDirectory(caseUuid) {
    return `cases/${caseUuid}`;
}

export function caseEnvelopePath(caseUuid) {
    return `${caseDirectory(caseUuid)}/envelope.json`;
}

export function designDirectory(designUuid) {
    return `designs/${designUuid}`;
}

/** Throws unless `userId` is a positive integer user id. */
export function assertTakeoutUserId(userId) {
    if (!Number.isSafeInteger(Number(userId)) || Number(userId) <= 0) {
        throw new TypeError("A takeout builder needs the teacher's positive integer user id.");
    }
}

/** An ISO 8601 date-time, or null for a missing or invalid value. */
export function isoDateTimeOrNull(value) {
    if (value === null || value === undefined || value === "") {
        return null;
    }
    const date = value instanceof Date ? value : new Date(value);
    return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/** The time of `now()`, which returns milliseconds or a Date, as ISO 8601. */
export function exportTime(now) {
    return new Date(now()).toISOString();
}

/** A text column as stored, or null. */
export function textOrNull(value) {
    return typeof value === "string" ? value : null;
}

/**
 * A subquery for the tags of a case or a design by code, as JSON
 * `[{ taxonomyCode, taxonomyVersion, categoryCode, tagCode }]`, with the
 * taxonomy's current version.
 * @param {"ethical_cases_tags"|"designs_tags"} joinTable
 * @param {"case_id"|"design_id"} ownerColumn
 * @param {string} ownerAlias - The alias of the case or design in the query.
 */
export function tagCodesJsonSql(joinTable, ownerColumn, ownerAlias) {
    return `COALESCE((
        SELECT json_agg(json_build_object(
            'taxonomyCode', tc.taxonomy_code,
            'taxonomyVersion', tx.version,
            'categoryCode', tc.code,
            'tagCode', t.code
        ) ORDER BY tc.taxonomy_code, tc.sort_order, tc.code, t.sort_order, t.code)
        FROM ${joinTable} owner_tags
        INNER JOIN tags t ON t.id = owner_tags.tag_id
        INNER JOIN tag_categories tc ON tc.id = t.category_id
        INNER JOIN tag_taxonomies tx ON tx.code = tc.taxonomy_code
        WHERE owner_tags.${ownerColumn} = ${ownerAlias}.id
    ), '[]'::json)`;
}

/** The tags of a row's JSON column, with their four codes as strings. */
export function normalizeTagCodes(value) {
    if (!Array.isArray(value)) {
        return [];
    }
    return value.map(tag => ({
        taxonomyCode:    String(tag.taxonomyCode),
        taxonomyVersion: String(tag.taxonomyVersion),
        categoryCode:    String(tag.categoryCode),
        tagCode:         String(tag.tagCode),
    }));
}
