import { validateRepresentation } from "./content-schemas.js";

/**
 * The checks that make the builders' entries one consistent package (#1302,
 * epic #1296), before anything is written. Pure functions over the entries
 * of the builder contract (content-entries.js, activity-entries.js):
 * `{ path, kind, mediaType, document?, sourceFile? }`.
 *
 * - reconcileCaseEntries leaves out a case representation that does not
 *   validate, or whose `packagePath`s name files that are not in the package
 *   (a PDF that could not be read), with its rendered pages; the case's
 *   envelope stays, its `files` updated to what the package holds.
 * - assertPackageConsistency checks that every path is listed once and that
 *   every path a document names is an entry of the package.
 */

export const MANIFEST_PATH = "manifest.json";

const REPRESENTATION_PATH = /^(cases\/[0-9a-f-]{36})\/representation\.json$/;
const ENVELOPE_PATH = /^(cases\/[0-9a-f-]{36})\/envelope\.json$/;

export class TakeoutPackageError extends Error {
    constructor(code, message) {
        super(message);
        this.name = "TakeoutPackageError";
        this.code = code;
    }
}

/**
 * Every string value of a `packagePath` property in a document, at any
 * depth.
 * @param {unknown} value
 * @returns {string[]}
 */
export function packagePathsOf(value, found = []) {
    if (Array.isArray(value)) {
        for (const item of value) {
            packagePathsOf(item, found);
        }
    } else if (value !== null && typeof value === "object") {
        for (const [key, child] of Object.entries(value)) {
            if (key === "packagePath" && typeof child === "string") {
                found.push(child);
            } else {
                packagePathsOf(child, found);
            }
        }
    }
    return found;
}

/**
 * Why a case representation cannot go in the package, or null when it can.
 * Its `packagePath`s are relative to the case's directory.
 */
function representationProblem(entry, caseDirectory, paths) {
    if (!validateRepresentation(entry.document).valid) {
        return "representation_invalid";
    }
    const named = packagePathsOf(entry.document);
    if (named.length === 0) {
        return "representation_without_package_paths";
    }
    if (named.some(packagePath => !paths.has(`${caseDirectory}/${packagePath}`))) {
        return "representation_file_missing";
    }
    return null;
}

/**
 * The entries with each case representation that cannot go in the package
 * left out, with its rendered pages, and each case envelope's `files`
 * pointing only at entries that remain. Envelopes are copied, never changed
 * in place.
 * @param {Array<object>} entries
 * @param {{ warn: Function }} [logger]
 * @returns {Array<object>}
 */
export function reconcileCaseEntries(entries, logger = console) {
    const paths = new Set(entries.map(entry => entry.path));
    const leftOutDirectories = new Set();

    for (const entry of entries) {
        if (entry.kind !== "case_representation") {
            continue;
        }
        const caseDirectory = REPRESENTATION_PATH.exec(entry.path)?.[1];
        const problem = caseDirectory
            ? representationProblem(entry, caseDirectory, paths)
            : "representation_path_invalid";
        if (problem) {
            logger.warn(`[takeout] A case representation is left out of the package: ${problem}.`, {
                path: entry.path,
            });
            leftOutDirectories.add(caseDirectory ?? entry.path);
        }
    }
    if (leftOutDirectories.size === 0) {
        return entries;
    }

    const isLeftOut = (entry) => {
        if (entry.kind !== "case_representation" && entry.kind !== "case_rendered_page") {
            return false;
        }
        const caseDirectory = entry.path.split("/").slice(0, 2).join("/");
        return leftOutDirectories.has(caseDirectory) || leftOutDirectories.has(entry.path);
    };
    const kept = entries.filter(entry => !isLeftOut(entry));
    const keptPaths = new Set(kept.map(entry => entry.path));

    return kept.map((entry) => {
        if (entry.kind !== "case_envelope" || !ENVELOPE_PATH.test(entry.path)) {
            return entry;
        }
        const files = entry.document?.files;
        if (!files || typeof files !== "object") {
            return entry;
        }
        const document = structuredClone(entry.document);
        document.files = {
            ...files,
            pdf:            keptPaths.has(files.pdf) ? files.pdf : null,
            representation: keptPaths.has(files.representation) ? files.representation : null,
            renderedPages:  Array.isArray(files.renderedPages)
                ? files.renderedPages.filter(pagePath => keptPaths.has(pagePath))
                : [],
        };
        return { ...entry, document };
    });
}

function fail(message) {
    throw new TakeoutPackageError("PACKAGE_INCONSISTENT", message);
}

/**
 * The package paths a document names, from the root of the package.
 */
function namedPaths(entry) {
    const document = entry.document;
    if (entry.kind === "case_envelope") {
        const files = document?.files ?? {};
        return [files.pdf, files.representation, ...(files.renderedPages ?? [])]
            .filter(value => value !== null && value !== undefined);
    }
    if (entry.kind === "case_representation") {
        const caseDirectory = REPRESENTATION_PATH.exec(entry.path)?.[1];
        return packagePathsOf(document).map(packagePath => `${caseDirectory}/${packagePath}`);
    }
    if (entry.kind === "design_envelope") {
        const included = document?.case?.included === true ? [document.case.envelope] : [];
        return [document?.document, ...included];
    }
    return [];
}

/**
 * Throws a PACKAGE_INCONSISTENT TakeoutPackageError unless every entry has a
 * unique path other than the manifest's, file entries have a source file and
 * JSON entries a document, and every path a document names is an entry.
 * @param {Array<object>} entries
 */
export function assertPackageConsistency(entries) {
    const paths = new Set();
    for (const entry of entries) {
        const entryPath = entry.path;
        if (typeof entryPath !== "string" || entryPath === MANIFEST_PATH || paths.has(entryPath)) {
            fail(`Duplicate or reserved package path: ${entryPath}.`);
        }
        paths.add(entryPath);
        const isFile = entry.mediaType !== "application/json";
        if (isFile ? typeof entry.sourceFile !== "string" : !("document" in entry)) {
            fail(`Entry without content: ${entry.path}.`);
        }
    }
    for (const entry of entries) {
        for (const named of namedPaths(entry)) {
            if (!paths.has(named)) {
                fail(`${entry.path} names ${named}, which is not in the package.`);
            }
        }
    }
}
