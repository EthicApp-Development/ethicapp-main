import { createHash } from "node:crypto";

import { DROPPED_TAG_REASONS } from "./import-summary.js";

/**
 * The pure parts of the case import (#1463, epic #1460): the UUID of a copy,
 * the importing teacher's author name, the author entries, videos and
 * documents of a case envelope
 * (takeout-case-envelope/v1) as the tables take them, and the split of its
 * tags into those the installation has and those it drops.
 */

// The namespace of derivedItemUuid. Fixed forever: changing it would make a
// later import of the same package by the same teacher create a second copy
// of each case or design it copied.
export const IMPORT_COPY_UUID_NAMESPACE = "833f68e2-2a2c-44cf-a8ad-633d85b537e1";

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

// The kinds of item a copy UUID is derived for.
export const IMPORT_ITEM_KINDS = Object.freeze({ CASE: "case", DESIGN: "design" });

/**
 * The UUID of the copy an import makes of a case or design whose UUID
 * belongs to another teacher (epic decision 4). It depends only on the
 * importing teacher, the item's kind and its UUID in the package, never on
 * the import: an import run again after its lease ended, and any later import
 * of the same package by the same teacher, find the copy already made instead
 * of making another one. Another teacher gets a copy of their own.
 * @param {Object} item
 * @param {number|string} item.userId - The importing teacher.
 * @param {"case"|"design"} item.kind - One of IMPORT_ITEM_KINDS.
 * @param {string} item.sourceUuid - The item's UUID in the package.
 * @returns {string}
 */
export function derivedItemUuid({ userId, kind, sourceUuid }) {
    if (!Object.values(IMPORT_ITEM_KINDS).includes(kind)) {
        throw new TypeError("Unknown import item kind.");
    }
    if (!Number.isSafeInteger(Number(userId)) || Number(userId) <= 0) {
        throw new TypeError("derivedItemUuid needs the teacher's user id.");
    }
    const sourcePart = String(sourceUuid).toLowerCase();
    return uuidV5(IMPORT_COPY_UUID_NAMESPACE,
        `takeout-import/user/${Number(userId)}/${kind}/${sourcePart}`);
}

/**
 * The name of the importing teacher's own author entry, from the account
 * (the users row), never from the package: the entry is the account's, and
 * every later case of the teacher shares it. The account's first and last
 * names, or else its name as the first name.
 * @param {{ firstname?: string|null, lastname?: string|null, name?: string|null }} account
 * @returns {{ firstname: string, lastname: string }}
 */
export function accountAuthorName(account) {
    const firstname = String(account?.firstname ?? "").trim();
    const lastname = String(account?.lastname ?? "").trim();
    if (firstname || lastname) {
        return { firstname, lastname };
    }
    return { firstname: String(account?.name ?? "").trim(), lastname: "" };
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

// The column of `tags` that allows a tag on each kind of item (V7).
const USABLE_COLUMN = Object.freeze({ case: "usable_for_cases", design: "usable_for_designs" });

/**
 * Splits an envelope's tags into the tag ids to assign and the tags to drop.
 * A tag is matched by its taxonomy, category and tag codes, whatever the
 * taxonomy's version; it is kept only when it is active and usable for the
 * kind of item, as the tables' triggers require (V7's enforce_case_tag_scope
 * and enforce_design_tag_scope).
 * @param {Array<{ taxonomyCode: string, categoryCode: string, tagCode: string }>} tags
 * @param {Array<{ id: number, taxonomy_code: string, category_code: string, tag_code: string,
 *   usable_for_cases: boolean, usable_for_designs?: boolean, is_active: boolean }>} rows - The
 *   installation's matching tags.
 * @param {"case"|"design"} [kind] - One of IMPORT_ITEM_KINDS; a case by default.
 * @returns {{ tagIds: number[], droppedTags: Array<{ taxonomyCode: string,
 *   categoryCode: string, tagCode: string, reason: string }> }}
 */
export function classifyTags(tags, rows, kind = IMPORT_ITEM_KINDS.CASE) {
    const usableColumn = USABLE_COLUMN[kind];
    if (!usableColumn) {
        throw new TypeError("Unknown import item kind.");
    }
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
        if (row && row[usableColumn] === true && row.is_active === true) {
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

/** classifyTags for a case envelope's tags. */
export function classifyCaseTags(tags, rows) {
    return classifyTags(tags, rows, IMPORT_ITEM_KINDS.CASE);
}
