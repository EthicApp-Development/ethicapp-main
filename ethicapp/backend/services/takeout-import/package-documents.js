import { validateDesign } from "../../helpers/design-validation.js";
import {
    TAKEOUT_V1_SCHEMA_FILES,
    validateEntryDocument,
    validateManifest,
    validateWithSchemaFile,
} from "../takeout/takeout-schemas.js";
import { PACKAGE_READ_ERROR_CODES as CODES, PackageReadError } from "./package-errors.js";
import {
    MANIFEST_PATH,
    caseEnvelopePath,
    casePdfPath,
    classifyEntryPath,
    designDocumentPath,
    designEnvelopePath,
} from "./package-layout.js";

/**
 * The documents of a takeout package (#1462): which formats the reader
 * accepts, the schema each document must satisfy, and the checks that make
 * the documents one consistent package. Pure functions over parsed JSON; the
 * reader (package-reader.js) reads the zip.
 *
 * Schemas, by format (canonical-schemas/takeout/README.md):
 *
 * - the manifest: takeout-manifest-v1 or v2;
 * - case envelopes: takeout-case-envelope-v1 in both formats;
 * - design envelopes: takeout-design-envelope-v1 or v2;
 * - design documents: in v2, the design v2 schema, and then the design
 *   validation of the target installation (helpers/design-validation.js),
 *   whose result is returned with the design and does not fail the package:
 *   an item type the target does not know, or a definition it refuses, is
 *   reported in the import summary ("What an import accepts"). In v1, the
 *   document is only parsed; the design import upgrades it (#1464).
 *
 * Case representations, rendered pages and activity documents are not read:
 * the import queues a new render (epic decision 5) and never imports
 * activities (roadmap decision 10).
 */

export const TAKEOUT_FORMATS = Object.freeze({
    V1: "ethicapp-takeout/v1",
    V2: "ethicapp-takeout/v2",
});

/** The entry kinds whose JSON the reader parses and validates. */
export const READ_JSON_KINDS = Object.freeze(new Set([
    "case_envelope",
    "design_envelope",
    "design_document",
]));

const SUPPORTED_FORMATS = new Set(Object.values(TAKEOUT_FORMATS));

// Where a schema failed: locations and rule names, never values or messages.
function schemaLocations(errors) {
    return errors
        .slice(0, 20)
        .map(({ instanceLocation, keyword }) => ({ instanceLocation, keyword }));
}

function isPlainObject(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
}

function inconsistent(entryPath) {
    return new PackageReadError(CODES.INCONSISTENT_PACKAGE, { entryPath });
}

/**
 * The manifest's format, once the reader knows it.
 * @param {unknown} manifest - The parsed manifest.json.
 * @returns {string} One of TAKEOUT_FORMATS.
 * @throws {PackageReadError} INVALID_MANIFEST when the manifest is not an
 *     object, UNSUPPORTED_FORMAT for any other format.
 */
export function packageFormatOf(manifest) {
    if (!isPlainObject(manifest)) {
        throw new PackageReadError(CODES.INVALID_MANIFEST, { entryPath: MANIFEST_PATH });
    }
    if (!SUPPORTED_FORMATS.has(manifest.format)) {
        throw new PackageReadError(CODES.UNSUPPORTED_FORMAT);
    }
    return manifest.format;
}

/**
 * Validates the manifest against its format's schema.
 * @throws {PackageReadError} INVALID_MANIFEST
 */
export function assertValidManifest(format, manifest) {
    const result = format === TAKEOUT_FORMATS.V2
        ? validateManifest(manifest)
        : validateWithSchemaFile(TAKEOUT_V1_SCHEMA_FILES.manifest, manifest);
    if (!result.valid) {
        throw new PackageReadError(CODES.INVALID_MANIFEST, {
            entryPath: MANIFEST_PATH,
            details:   schemaLocations(result.errors),
        });
    }
}

/**
 * The manifest's entries by path.
 * @returns {Map<string, { path: string, kind: string, mediaType: string,
 *   byteCount?: number, sha256?: string }>}
 * @throws {PackageReadError} DUPLICATE_ENTRY
 */
export function indexManifestEntries(manifest) {
    const listed = new Map();
    for (const entry of manifest.entries) {
        if (listed.has(entry.path)) {
            throw new PackageReadError(CODES.DUPLICATE_ENTRY, { entryPath: entry.path });
        }
        listed.set(entry.path, entry);
    }
    return listed;
}

function assertValidEntry(result, code, entryPath) {
    if (!result.valid) {
        throw new PackageReadError(code, { entryPath, details: schemaLocations(result.errors) });
    }
}

function validateDesignEnvelope(format, entryPath, envelope) {
    const result = format === TAKEOUT_FORMATS.V2
        ? validateEntryDocument("design_envelope", envelope)
        : validateWithSchemaFile(TAKEOUT_V1_SCHEMA_FILES.design_envelope, envelope);
    assertValidEntry(result, CODES.INVALID_DESIGN_ENVELOPE, entryPath);
}

const findings = errors => errors.map(({ code, path }) => ({ code, path }));

// A v2 design document: the design v2 schema must pass; the registry and the
// key rules give a result the design import reports.
function checkDesignDocument(format, entryPath, document, validate) {
    if (format !== TAKEOUT_FORMATS.V2) {
        return { documentFormat: "ethicapp-v1", validation: null };
    }
    assertValidEntry(validateEntryDocument("design_document", document),
        CODES.INVALID_DESIGN_DOCUMENT, entryPath);
    const { shapeErrors, completenessErrors } = validate(document);
    return {
        documentFormat: "ethicapp-design/v2",
        validation:     {
            shapeErrors:        findings(shapeErrors),
            completenessErrors: findings(completenessErrors),
        },
    };
}

// The manifest's result for each design document: `designs` in v2 (exported
// and left out), `designValidations` in v1.
function designResults(format, manifest, entriesByKind) {
    const documents = new Set(entriesByKind.design_document.map(entry => entry.path));
    const designEntries = [...entriesByKind.design_envelope, ...entriesByKind.design_document];
    const designsWithEntries = new Set(designEntries.map(entry => entry.ownerUuid));
    const byUuid = new Map();
    const leftOut = [];
    const seen = new Set();
    const results = format === TAKEOUT_FORMATS.V2 ? manifest.designs : manifest.designValidations;
    for (const result of results) {
        if (seen.has(result.designUuid)) {
            throw inconsistent(MANIFEST_PATH);
        }
        seen.add(result.designUuid);
        if (format === TAKEOUT_FORMATS.V2 && !result.exported) {
            if (designsWithEntries.has(result.designUuid)) {
                throw inconsistent(MANIFEST_PATH);
            }
            leftOut.push(result);
            continue;
        }
        if (result.document !== designDocumentPath(result.designUuid)
            || !documents.has(result.document)) {
            throw inconsistent(MANIFEST_PATH);
        }
        byUuid.set(result.designUuid, result);
    }
    return { byUuid, leftOut };
}

function entriesByKind(manifest) {
    const grouped = {
        case_envelope:       [],
        case_pdf:            [],
        case_representation: [],
        case_rendered_page:  [],
        design_envelope:     [],
        design_document:     [],
        activity_document:   [],
    };
    for (const entry of manifest.entries) {
        grouped[entry.kind].push({ ...entry, ownerUuid: classifyEntryPath(entry.path).ownerUuid });
    }
    return grouped;
}

function buildCases(byKind, documents, listed) {
    const cases = byKind.case_envelope.map(({ path: envelopePath, ownerUuid: caseUuid }) => {
        const envelope = documents.get(envelopePath);
        assertValidEntry(validateEntryDocument("case_envelope", envelope),
            CODES.INVALID_CASE_ENVELOPE, envelopePath);
        if (envelope.caseUuid !== caseUuid) {
            throw inconsistent(envelopePath);
        }
        const pdfPath = envelope.files.pdf;
        if (pdfPath !== null && (pdfPath !== casePdfPath(caseUuid) || !listed.has(pdfPath))) {
            throw inconsistent(envelopePath);
        }
        return { caseUuid, envelopePath, envelope, pdfPath };
    });
    const caseUuids = new Set(cases.map(item => item.caseUuid));
    for (const kind of ["case_pdf", "case_representation", "case_rendered_page"]) {
        const orphan = byKind[kind].find(entry => !caseUuids.has(entry.ownerUuid));
        if (orphan) {
            throw inconsistent(orphan.path);
        }
    }
    return cases;
}

function buildDesigns(format, byKind, documents, listed, results, validate) {
    const designs = byKind.design_envelope.map(({ path: envelopePath, ownerUuid: designUuid }) => {
        const envelope = documents.get(envelopePath);
        validateDesignEnvelope(format, envelopePath, envelope);
        const documentPath = designDocumentPath(designUuid);
        if (envelope.designUuid !== designUuid || envelope.document !== documentPath
            || !listed.has(documentPath)) {
            throw inconsistent(envelopePath);
        }
        const caseReference = envelope.case;
        if (caseReference?.included
            && (caseReference.envelope !== caseEnvelopePath(caseReference.caseUuid)
                || !listed.has(caseReference.envelope))) {
            throw inconsistent(envelopePath);
        }
        const manifestResult = results.byUuid.get(designUuid);
        if (!manifestResult) {
            throw inconsistent(envelopePath);
        }
        const document = documents.get(documentPath);
        return {
            designUuid,
            envelopePath,
            envelope,
            documentPath,
            document,
            manifestResult,
            ...checkDesignDocument(format, documentPath, document, validate),
        };
    });
    const orphan = byKind.design_document
        .find(entry => !listed.has(designEnvelopePath(entry.ownerUuid)));
    if (orphan) {
        throw inconsistent(orphan.path);
    }
    return designs;
}

/**
 * The validated view of a package's documents.
 * @param {Object} input
 * @param {string} input.format - One of TAKEOUT_FORMATS.
 * @param {object} input.manifest - A manifest that validates.
 * @param {Map<string, unknown>} input.documents - The parsed JSON of every
 *     entry of a kind in READ_JSON_KINDS, by path.
 * @param {Function} [input.validate] - `(document) => ({ shapeErrors,
 *     completenessErrors })`, the design validation (by default validateDesign, with the target
 *     installation's item type registry).
 * @returns {{
 *   cases: Array<{ caseUuid: string, envelopePath: string, envelope: object,
 *     pdfPath: string|null }>,
 *   designs: Array<{ designUuid: string, envelopePath: string, envelope: object,
 *     documentPath: string, document: unknown, documentFormat: string,
 *     manifestResult: object,
 *     validation: { shapeErrors: object[], completenessErrors: object[] }|null }>,
 *   leftOutDesigns: Array<object>,
 *   counts: { cases: number, designs: number, leftOutDesigns: number, activities: number },
 * }}
 * @throws {PackageReadError}
 */
export function buildPackageView({ format, manifest, documents, validate = validateDesign }) {
    const listed = indexManifestEntries(manifest);
    const byKind = entriesByKind(manifest);
    const cases = buildCases(byKind, documents, listed);
    const results = designResults(format, manifest, byKind);
    const designs = buildDesigns(format, byKind, documents, listed, results, validate);
    if (results.byUuid.size !== designs.length) {
        throw inconsistent(MANIFEST_PATH);
    }
    return {
        cases,
        designs,
        leftOutDesigns: results.leftOut,
        counts:         {
            cases:          cases.length,
            designs:        designs.length,
            leftOutDesigns: results.leftOut.length,
            activities:     byKind.activity_document.length,
        },
    };
}
