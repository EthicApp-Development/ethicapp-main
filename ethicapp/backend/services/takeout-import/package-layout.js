import { MANIFEST_PATH } from "../takeout/takeout-package-contents.js";
import { MAX_ENTRY_PATH_BYTES } from "./package-limits.js";

/**
 * The paths a takeout package may hold (canonical-schemas/takeout/README.md,
 * "Zip layout"), the same in ethicapp-takeout/v1 and v2, and the safety rules
 * every zip entry name must follow before the layout is even considered.
 */

export { MANIFEST_PATH };

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";

// `<directory>/<uuid>/<rest>`, capturing the UUID.
const owned = (directory, rest) => new RegExp(`^${directory}/(${UUID})/${rest}$`, "u");

/**
 * Each entry kind with its path pattern. The first capture group of a case or
 * design pattern is the UUID of the case or design the entry belongs to.
 */
export const ENTRY_LAYOUT = Object.freeze([
    { kind: "case_envelope", pattern: owned("cases", "envelope\\.json") },
    { kind: "case_pdf", pattern: owned("cases", "source/case\\.pdf") },
    { kind: "case_representation", pattern: owned("cases", "representation\\.json") },
    { kind: "case_rendered_page", pattern: owned("cases", "rendered/page-[1-9][0-9]*\\.png") },
    { kind: "design_envelope", pattern: owned("designs", "envelope\\.json") },
    { kind: "design_document", pattern: owned("designs", "design\\.json") },
    { kind: "activity_document", pattern: /^activities\/[1-9][0-9]*\/activity\.json$/u },
]);

/**
 * Whether a zip entry name is safe to consider: at most
 * MAX_ENTRY_PATH_BYTES bytes of printable ASCII, relative (no leading `/`, no
 * drive letter), with forward slashes only, no empty, `.` or `..` segment, and
 * not a directory. The layout's paths all are.
 * @param {string} name
 * @returns {boolean}
 */
export function isSafeEntryPath(name) {
    if (typeof name !== "string" || name.length === 0 || name.length > MAX_ENTRY_PATH_BYTES) {
        return false;
    }
    if (!/^[\x21-\x7e]+$/u.test(name) || name.includes("\\") || /^[A-Za-z]:/u.test(name)) {
        return false;
    }
    return name.split("/").every(segment => segment !== "" && segment !== "." && segment !== "..");
}

/**
 * Where an entry path fits the layout.
 * @param {string} entryPath
 * @returns {{ kind: string, ownerUuid: string|null }|null} The entry kind and
 *     the UUID of its case or design, or null for a path outside the layout
 *     (manifest.json included).
 */
export function classifyEntryPath(entryPath) {
    for (const { kind, pattern } of ENTRY_LAYOUT) {
        const match = pattern.exec(entryPath);
        if (match) {
            return { kind, ownerUuid: match[1] ?? null };
        }
    }
    return null;
}

export function caseEnvelopePath(caseUuid) {
    return `cases/${caseUuid}/envelope.json`;
}

export function casePdfPath(caseUuid) {
    return `cases/${caseUuid}/source/case.pdf`;
}

export function designEnvelopePath(designUuid) {
    return `designs/${designUuid}/envelope.json`;
}

export function designDocumentPath(designUuid) {
    return `designs/${designUuid}/design.json`;
}
