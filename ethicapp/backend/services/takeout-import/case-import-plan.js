import { createHash } from "node:crypto";

import { DROPPED_TAG_REASONS } from "./import-summary.js";

/**
 * The pure parts of the case import (#1463, epic #1460): the UUID of a copy,
 * the author entries, videos and documents of a case envelope
 * (takeout-case-envelope/v1) as the tables take them, and the split of its
 * tags into those the installation has and those it drops.
 */

// The namespace of copyCaseUuid. Fixed forever: changing it would make an
// import that runs again create a second copy of each case it copied.
export const CASE_COPY_UUID_NAMESPACE = "833f68e2-2a2c-44cf-a8ad-633d85b537e1";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function uuidBytes(uuid) {
    if (!UUID_PATTERN.test(uuid)) {
        throw new TypeError("Not a UUID.");
    }
    return Buffer.from(uuid.replaceAll("-", ""), "hex");
}

/**
 * A name-based UUID, version 5 (RFC 9562, section 5.5): SHA-1 of the
 * namespace's bytes and the name's UTF-8 bytes.
 * @param {string} namespace - A UUID.
 * @param {string} name
 * @returns {string} The UUID, in lower case.
 */
export function uuidV5(namespace, name) {
    const hash = createHash("sha1")
        .update(uuidBytes(namespace))
        .update(Buffer.from(String(name), "utf8"))
        .digest();
    const bytes = hash.subarray(0, 16);
    bytes[6] = (bytes[6] & 0x0f) | 0x50;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = bytes.toString("hex");
    return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)]
        .join("-");
}

/**
 * The UUID of the copy an import makes of a case whose UUID belongs to
 * another teacher (epic decision 4). It depends only on the import and the
 * package's UUID, so an import that runs again after its lease ended finds
 * the copy it made and does not make a second one; another import of the
 * same package makes a copy of its own.
 * @param {string} importId - takeout_imports.id.
 * @param {string} sourceUuid - The case's UUID in the package.
 * @returns {string}
 */
export function copyCaseUuid(importId, sourceUuid) {
    const importPart = String(importId).toLowerCase();
    const sourcePart = String(sourceUuid).toLowerCase();
    return uuidV5(CASE_COPY_UUID_NAMESPACE, `takeout-import/${importPart}/case/${sourcePart}`);
}

/**
 * The email of the author entry (ethical_case_author) for an author named in
 * a package without one. The table requires a unique email and the package
 * carries none (canonical-schemas/takeout/README.md, "Authors"), so each such
 * author gets an address of the reserved .invalid domain, unique through the
 * entry's id, as forgetting does for erased authors (`anonymous.invalid`).
 * @param {number} authorId - The entry's id.
 * @returns {string}
 */
export function importedAuthorEmail(authorId) {
    return `takeout-author-${Number(authorId)}@imported.invalid`;
}

/**
 * The case's authors, in the envelope's order, with their author_order from
 * 1. Only the first author marked primary stays primary (one per case, V6's
 * idx_ethical_cases_authors_primary). An author with `isTeacher` is linked to
 * the importing teacher; a second one is dropped, since a case links an
 * author entry once.
 * @param {Array<{ firstname: string, lastname: string, primary: boolean,
 *   isTeacher: boolean }>} authors
 * @returns {Array<{ firstname: string, lastname: string, order: number, primary: boolean,
 *   isTeacher: boolean }>}
 */
export function planCaseAuthors(authors) {
    const planned = [];
    let primaryTaken = false;
    let teacherTaken = false;
    for (const author of Array.isArray(authors) ? authors : []) {
        if (author.isTeacher === true) {
            if (teacherTaken) {
                continue;
            }
            teacherTaken = true;
        }
        const primary = author.primary === true && !primaryTaken;
        primaryTaken ||= primary;
        planned.push({
            firstname: String(author.firstname ?? ""),
            lastname:  String(author.lastname ?? ""),
            order:     planned.length + 1,
            primary,
            isTeacher: author.isTeacher === true,
        });
    }
    return planned;
}

/**
 * The author whose name and email go into the case row's legacy author
 * columns, as the case form writes them: the primary author, or else the
 * first one; null for a case without authors.
 */
export function legacyAuthorOf(plannedAuthors) {
    return plannedAuthors.find(author => author.primary) ?? plannedAuthors[0] ?? null;
}

/** The YouTube ids of the envelope's videos, in order, each once. */
export function planCaseVideos(videos) {
    const ids = (Array.isArray(videos) ? videos : []).map(video => video.youtubeVideoId);
    return [...new Set(ids)];
}

/**
 * The envelope's documents as replaceCaseDocuments (helpers/case-documents.js)
 * takes them, in order, each (kind, external id) once.
 */
export function planCaseDocuments(documents) {
    const seen = new Set();
    const planned = [];
    for (const document of Array.isArray(documents) ? documents : []) {
        const key = `${document.kind}\u0000${document.externalId}`;
        if (seen.has(key)) {
            continue;
        }
        seen.add(key);
        planned.push({
            kind:        document.kind,
            product:     document.product,
            id:          document.externalId,
            resourceKey: document.resourceKey ?? null,
        });
    }
    return planned;
}

function tagKey(taxonomyCode, categoryCode, tagCode) {
    return JSON.stringify([taxonomyCode, categoryCode, tagCode]);
}

/**
 * Splits the envelope's tags into the tag ids to assign and the tags to
 * drop. A tag is matched by its taxonomy, category and tag codes, whatever
 * the taxonomy's version; it is kept only when it is active and usable for
 * cases, as the table's trigger requires (V7's enforce_case_tag_scope).
 * @param {Array<{ taxonomyCode: string, categoryCode: string, tagCode: string }>} tags
 * @param {Array<{ id: number, taxonomy_code: string, category_code: string, tag_code: string,
 *   usable_for_cases: boolean, is_active: boolean }>} rows - The installation's matching tags.
 * @returns {{ tagIds: number[], droppedTags: Array<{ taxonomyCode: string,
 *   categoryCode: string, tagCode: string, reason: string }> }}
 */
export function classifyCaseTags(tags, rows) {
    const byKey = new Map(rows.map(row => [
        tagKey(row.taxonomy_code, row.category_code, row.tag_code), row,
    ]));
    const tagIds = [];
    const droppedTags = [];
    const seen = new Set();
    for (const tag of Array.isArray(tags) ? tags : []) {
        const key = tagKey(tag.taxonomyCode, tag.categoryCode, tag.tagCode);
        if (seen.has(key)) {
            continue;
        }
        seen.add(key);
        const row = byKey.get(key);
        if (row && row.usable_for_cases === true && row.is_active === true) {
            tagIds.push(Number(row.id));
            continue;
        }
        droppedTags.push({
            taxonomyCode: tag.taxonomyCode,
            categoryCode: tag.categoryCode,
            tagCode:      tag.tagCode,
            reason:       row ? DROPPED_TAG_REASONS.NOT_USABLE : DROPPED_TAG_REASONS.UNKNOWN,
        });
    }
    return { tagIds: [...new Set(tagIds)], droppedTags };
}
