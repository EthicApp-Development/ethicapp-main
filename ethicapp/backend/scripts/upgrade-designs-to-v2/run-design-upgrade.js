// The core of the cutover script (epic #1321, sub-issues #1327 and #1350): it
// reads every stored design in id order, in batches, converts each v1 design
// with upgradeDesignV1ToV2, and builds the report. In apply mode it writes
// each batch in one transaction, through the store. It does no I/O of its
// own: the store, the upgrade, the completeness and the claim typology's
// analysis input are injected.
//
// Each converted document, and each design already v2, is validated as a
// save validates it (validateDesign, helpers/design-validation.js, #1325):
// its shape errors, the key rules among them, are the upgrade's errors, and
// the completeness errors of a document without shape errors are the ones
// the design is stored with (`designs.complete` and
// `designs.completeness_errors`, V54), in the same guarded write as its
// document.
//
// Each design gets one outcome:
//
// - `already-v2`: stored as `ethicapp-design/v2` with its completeness; never
//   written;
// - `completeness-pending` (dry run) or `completeness-stored` (apply): stored
//   as v2 without shape errors but without a completeness, which is written;
// - `convertible` (dry run) or `converted` (apply): a v1 design whose v2
//   document has no shape errors. Its document and completeness are written
//   together and, in the same statement, for a creator whose account is
//   anonymized and a design without `author_name`, the name kept from
//   `metainfo.author` (V55, decision F, author-name.js); the entry's
//   `authorName` says what was found. After it, in the same transaction, its
//   claim typology gets item keys in place of positional unit ids, and a new
//   input hash (decision G, claim-typology-rewrite.js); the entry's
//   `claimTypology` says what;
// - `shape-errors`: left unchanged. A v1 design whose v2 document has shape
//   errors (a key rule broken included), a design already v2 that has them, a
//   document that is not an object (`invalid-document`), or one with another
//   `schemaVersion` (`unsupported-schema-version`);
// - `changed-concurrently` (apply only): to be written, but the stored
//   document changed between the read and the write, so nothing was written.
//   A later run takes it again.
//
// A claim typology is rewritten only with the conversion of its design: a
// design already v2 has lost the v1 positions its typology names, so its
// typology is never touched, and a second run rewrites nothing twice.
//
// The report holds no design text and no personal data beyond user ids:
// warnings and errors keep only their `code` and `path`, since a warning's
// `detail` and a schema error's `message` can quote the design's content; a
// claim typology keeps unit ids and codes; an author name only its outcome.
import { upgradeDesignV1ToV2 } from "../../services/design-upgrade/upgrade-design-v1-to-v2.js";
import { DESIGN_V2_SCHEMA_VERSION } from "../../services/design-upgrade/design-v2-contract.js";
import { validateDesign } from "../../helpers/design-validation.js";
import { AUTHOR_NAME_OUTCOMES, keptAuthorName } from "./author-name.js";
import {
    READY_STATUS,
    hasLegacyUnits,
    planClaimTypologyRewrite,
} from "./claim-typology-rewrite.js";
import { legacyQuestionPositions } from "./legacy-question-positions.js";

export const REPORT_FORMAT = "ethicapp-design-upgrade-report/v1";

export const RUN_MODES = Object.freeze({
    DRY_RUN: "dry-run",
    APPLY:   "apply",
});

export const OUTCOMES = Object.freeze({
    ALREADY_V2:           "already-v2",
    COMPLETENESS_PENDING: "completeness-pending",
    COMPLETENESS_STORED:  "completeness-stored",
    CONVERTIBLE:          "convertible",
    CONVERTED:            "converted",
    SHAPE_ERRORS:         "shape-errors",
    CHANGED_CONCURRENTLY: "changed-concurrently",
});

/** The `outcome` of an entry's `claimTypology`. */
export const TYPOLOGY_OUTCOMES = Object.freeze({
    // Dry run: apply writes it.
    REWRITABLE:           "rewritable",
    // Apply: written with its design.
    REWRITTEN:            "rewritten",
    // Nothing to write: no unit can be rewritten and its hash stays.
    UNCHANGED:            "unchanged",
    // Apply: its design, or the typology itself, changed since it was read.
    CHANGED_CONCURRENTLY: "changed-concurrently",
});

export const INVALID_DOCUMENT_CODE = "invalid-document";

// Which rules the report's completeness follows: validateDesign's, the ones
// a save stores.
export const DESIGN_VALIDATION_SOURCE = "design-validation";

export const DEFAULT_BATCH_SIZE = 100;

function isPlainObject(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
}

const codeAndPath = ({ code, path }) => ({ code, path });

/**
 * validateDesign once per document: the upgrade's shape check and the
 * completeness read the same result, since the upgrade validates the very
 * document it returns.
 * @param {(document: unknown) => { shapeErrors: object[], completenessErrors: object[] }} validate
 */
export function createSharedValidation(validate = validateDesign) {
    const results = new WeakMap();
    const resultOf = document => {
        if (!results.has(document)) {
            results.set(document, validate(document));
        }
        return results.get(document);
    };
    return {
        shapeErrors:        document => resultOf(document).shapeErrors,
        completenessErrors: document => resultOf(document).completenessErrors,
    };
}

const defaultValidation = createSharedValidation();

const isConversion = write => write !== null && write.document !== undefined;
const isCompletenessOnly = write => write !== null && write.document === undefined;

/**
 * Converts one stored design in memory.
 * @returns {{ entry: object, kind: string, write: DesignWrite|null }} The
 *   report entry, and what to write when the design is written.
 */
function evaluateDesign(row, { upgrade, computeCompleteness }) {
    const entry = {
        id:                 row.id,
        uuid:               row.uuid,
        creatorId:          row.creatorId,
        outcome:            OUTCOMES.SHAPE_ERRORS,
        warnings:           [],
        shapeErrors:        [],
        completenessErrors: null,
        authorName:         null,
        claimTypology:      null,
    };
    const stored = row.document;
    if (!isPlainObject(stored)) {
        entry.shapeErrors = [{ code: INVALID_DOCUMENT_CODE, path: "" }];
        return { entry, kind: "other", write: null };
    }
    const alreadyV2 = stored.schemaVersion === DESIGN_V2_SCHEMA_VERSION;
    const kind = alreadyV2 ? "v2" : Object.hasOwn(stored, "schemaVersion") ? "other" : "v1";

    const result = upgrade(stored);
    entry.warnings = result.warnings.map(codeAndPath);
    entry.shapeErrors = result.errors.map(codeAndPath);
    if (result.document === null || entry.shapeErrors.length > 0) {
        return { entry, kind, write: null };
    }
    // Stored as a save stores them, with every detail; reported as codes and
    // paths only.
    const completenessErrors = computeCompleteness(result.document);
    entry.completenessErrors = completenessErrors.map(codeAndPath);
    const completeness = { complete: completenessErrors.length === 0, completenessErrors };

    if (alreadyV2) {
        if (row.complete !== null && row.complete !== undefined) {
            entry.outcome = OUTCOMES.ALREADY_V2;
            return { entry, kind, write: null };
        }
        entry.outcome = OUTCOMES.COMPLETENESS_PENDING;
        return { entry, kind, write: { id: row.id, version: row.version, completeness } };
    }

    entry.outcome = OUTCOMES.CONVERTIBLE;
    let authorName = null;
    if (row.creatorAnonymized === true && row.authorNameMissing === true) {
        const kept = keptAuthorName(stored);
        entry.authorName = kept.outcome;
        authorName = kept.name;
    }
    return {
        entry,
        kind,
        write: {
            id:       row.id,
            version:  row.version,
            document: result.document,
            completeness,
            authorName,
            typology: null,
        },
    };
}

/**
 * Plans the rewrite of the claim typologies of the batch's conversions: sets
 * each one's report in its design's entry and its write in its design's.
 */
async function planClaimTypologies(evaluated, { store, claimTypologyInput }) {
    const conversions = new Map(evaluated
        .filter(({ write }) => isConversion(write))
        .map(evaluation => [evaluation.row.id, evaluation]));
    if (conversions.size === 0) {
        return;
    }
    const typologies = await store.readClaimTypologies([...conversions.keys()]);
    for (const typology of typologies) {
        const conversion = conversions.get(typology.designId);
        if (!conversion || !hasLegacyUnits(typology.document)) {
            continue;
        }
        const { row, entry, write } = conversion;
        const positions = legacyQuestionPositions(row.document, write.document);
        let analysis = null;
        if (typology.status === READY_STATUS) {
            if (typeof claimTypologyInput !== "function") {
                throw new TypeError("A claim typology to rewrite needs claimTypologyInput.");
            }
            analysis = await claimTypologyInput({ design: write.document, caseId: row.caseId });
        }
        const plan = planClaimTypologyRewrite({ typology, positions, analysis });
        entry.claimTypology = {
            ...plan.report,
            outcome: plan.write ? TYPOLOGY_OUTCOMES.REWRITABLE : TYPOLOGY_OUTCOMES.UNCHANGED,
        };
        if (plan.write) {
            write.typology = {
                status:          typology.status,
                version:         typology.version,
                inputHashBefore: typology.inputHash,
                document:        plan.write.document,
                inputHash:       plan.write.inputHash,
            };
        }
    }
}

function tally(table, codes) {
    const inDesign = new Set();
    for (const code of codes) {
        table[code] ??= { occurrences: 0, designs: 0 };
        table[code].occurrences += 1;
        inDesign.add(code);
    }
    for (const code of inDesign) {
        table[code].designs += 1;
    }
}

function increment(table, key) {
    table[key] = (table[key] ?? 0) + 1;
}

function sortedByKey(table) {
    return Object.fromEntries(Object.entries(table).sort(([a], [b]) => a.localeCompare(b)));
}

const COUNT_TABLES = [
    "byWarningCode",
    "byShapeErrorCode",
    "byCompletenessCode",
    "byAuthorNameOutcome",
    "byKeptUnitReason",
    "byInputHashOutcome",
];

function createCounts() {
    return {
        total:                       0,
        v1:                          0,
        alreadyV2:                   0,
        otherDocuments:              0,
        convertible:                 0,
        converted:                   0,
        completenessPending:         0,
        completenessStored:          0,
        changedConcurrently:         0,
        withShapeErrors:             0,
        incomplete:                  0,
        authorNamesToKeep:           0,
        claimTypologies:             0,
        claimTypologiesToRewrite:    0,
        claimTypologiesRewritten:    0,
        claimTypologyUnits:          0,
        claimTypologyUnitsToRewrite: 0,
        claimTypologyUnitsKept:      0,
        ...Object.fromEntries(COUNT_TABLES.map(table => [table, {}])),
    };
}

function countClaimTypology(counts, typology) {
    counts.claimTypologies += 1;
    counts.claimTypologyUnits += typology.units;
    counts.claimTypologyUnitsKept += typology.keptUnits.length;
    if (typology.outcome !== TYPOLOGY_OUTCOMES.UNCHANGED) {
        counts.claimTypologiesToRewrite += 1;
        counts.claimTypologyUnitsToRewrite += typology.rewrittenUnits;
    }
    if (typology.outcome === TYPOLOGY_OUTCOMES.REWRITTEN) {
        counts.claimTypologiesRewritten += 1;
    }
    for (const { reason } of typology.keptUnits) {
        increment(counts.byKeptUnitReason, reason);
    }
    increment(counts.byInputHashOutcome, typology.inputHash);
}

// `write` is what the design was to be written with, whether or not the
// write found it unchanged: the counts of what is to be written count it,
// and `converted`, `completenessStored` and `claimTypologiesRewritten` count
// what was written.
function countDesign(counts, kind, entry, write) {
    counts.total += 1;
    if (kind === "v1") {
        counts.v1 += 1;
    } else if (kind === "v2") {
        counts.alreadyV2 += 1;
    } else {
        counts.otherDocuments += 1;
    }
    if (isConversion(write)) {
        counts.convertible += 1;
        if (entry.authorName !== null) {
            increment(counts.byAuthorNameOutcome, entry.authorName);
        }
        if (entry.authorName === AUTHOR_NAME_OUTCOMES.FROM_METAINFO) {
            counts.authorNamesToKeep += 1;
        }
        if (entry.claimTypology !== null) {
            countClaimTypology(counts, entry.claimTypology);
        }
    }
    if (isCompletenessOnly(write)) {
        counts.completenessPending += 1;
    }
    if (entry.outcome === OUTCOMES.CONVERTED) {
        counts.converted += 1;
    }
    if (entry.outcome === OUTCOMES.COMPLETENESS_STORED) {
        counts.completenessStored += 1;
    }
    if (entry.outcome === OUTCOMES.CHANGED_CONCURRENTLY) {
        counts.changedConcurrently += 1;
    }
    if (entry.shapeErrors.length > 0) {
        counts.withShapeErrors += 1;
    }
    if (entry.completenessErrors !== null && entry.completenessErrors.length > 0) {
        counts.incomplete += 1;
    }
    tally(counts.byWarningCode, entry.warnings.map(warning => warning.code));
    tally(counts.byShapeErrorCode, entry.shapeErrors.map(error => error.code));
    tally(counts.byCompletenessCode, (entry.completenessErrors ?? []).map(error => error.code));
}

/** Sets each written design's outcome; returns how many were written. */
function applyWriteResults(evaluated, { writtenIds, typologyWrittenIds = [] }) {
    const written = new Set(writtenIds);
    const typologiesWritten = new Set(typologyWrittenIds);
    for (const { entry, write } of evaluated) {
        if (write === null) {
            continue;
        }
        if (!written.has(entry.id)) {
            entry.outcome = OUTCOMES.CHANGED_CONCURRENTLY;
        } else {
            entry.outcome = isConversion(write) ? OUTCOMES.CONVERTED : OUTCOMES.COMPLETENESS_STORED;
        }
        if (write.typology) {
            entry.claimTypology.outcome = typologiesWritten.has(entry.id)
                ? TYPOLOGY_OUTCOMES.REWRITTEN
                : TYPOLOGY_OUTCOMES.CHANGED_CONCURRENTLY;
        }
    }
    return written.size;
}

/**
 * @typedef {{
 *     id: number,
 *     uuid: string,
 *     creatorId: number|null,
 *     document: unknown,
 *     version: unknown,
 *     caseId: number|null,
 *     complete: boolean|null,
 *     authorNameMissing: boolean,
 *     creatorAnonymized: boolean,
 * }} StoredDesign `version` is opaque: the store gives it back to tell
 *   whether the design changed since it was read.
 *
 * @typedef {{
 *     designId: number,
 *     status: string,
 *     document: object,
 *     version: unknown,
 *     inputHash: string|null,
 * }} StoredClaimTypology A design's `case-analyst-claim-typology` analysis
 *   that has a document. `version` is opaque, as a design's.
 *
 * @typedef {{
 *     id: number,
 *     version: unknown,
 *     document?: object,
 *     completeness: { complete: boolean, completenessErrors: object[] },
 *     authorName?: string|null,
 *     typology?: { status: string, version: unknown, inputHashBefore: string|null,
 *         document: object, inputHash: string|null }|null,
 * }} DesignWrite A conversion carries the v2 `document`; storing the
 *   completeness of a design already v2 does not.
 *
 * @typedef {{
 *     readBatch: (options: { afterId: number, limit: number }) => Promise<StoredDesign[]>,
 *     readClaimTypologies: (designIds: number[]) => Promise<StoredClaimTypology[]>,
 *     writeBatch: (designs: DesignWrite[])
 *         => Promise<{ writtenIds: number[], typologyWrittenIds: number[] }>,
 * }} DesignStore `readBatch` returns up to `limit` designs with an id above
 *   `afterId`, in id order. `writeBatch` writes the given designs in one
 *   transaction, each only if its stored document is still the one read
 *   (`version`), and a design's typology only after its design and only while
 *   it is still the one read; it returns the ids of the designs and of the
 *   typologies it wrote.
 */

/**
 * Runs the conversion and returns its report.
 * @param {object} options
 * @param {DesignStore} options.store
 * @param {"dry-run"|"apply"} [options.mode] `dry-run` (the default) never
 *   calls `store.writeBatch`.
 * @param {number} [options.batchSize]
 * @param {(document: object) => { document: object|null, warnings: object[], errors: object[] }}
 *   [options.upgrade] Defaults to upgradeDesignV1ToV2 with its default keys,
 *   whose errors are validateDesign's shape errors.
 * @param {(document: object) => Array<{ code: string, path: string }>}
 *   [options.computeCompleteness] The completeness errors of a v2 document
 *   with no shape errors; defaults to validateDesign's.
 * @param {(args: { design: object, caseId: number|null })
 *     => Promise<{ input: object, hash: string }|null>} [options.claimTypologyInput]
 *   The claim typology adapter's analysis input for a converted design, as a
 *   save computes it (claim-typology-input.js). Needed only when a converted
 *   design has a ready claim typology with positional unit ids.
 * @param {string} [options.completenessSource] Named in the report.
 * @param {(message: string) => void} [options.log] Progress, counts only.
 * @param {() => Date} [options.now]
 */
export async function runDesignUpgrade({
    store,
    mode = RUN_MODES.DRY_RUN,
    batchSize = DEFAULT_BATCH_SIZE,
    upgrade = document => upgradeDesignV1ToV2(document, {
        validate: defaultValidation.shapeErrors,
    }),
    computeCompleteness = defaultValidation.completenessErrors,
    claimTypologyInput = null,
    completenessSource = DESIGN_VALIDATION_SOURCE,
    log = () => {},
    now = () => new Date(),
}) {
    if (!Object.values(RUN_MODES).includes(mode)) {
        throw new TypeError(`Unknown mode: ${mode}`);
    }
    if (!Number.isSafeInteger(batchSize) || batchSize < 1) {
        throw new TypeError(`The batch size must be a positive integer: ${batchSize}`);
    }
    const startedAt = now().toISOString();
    const counts = createCounts();
    const designs = [];
    let afterId = 0;
    let batches = 0;

    for (;;) {
        const rows = await store.readBatch({ afterId, limit: batchSize });
        if (rows.length === 0) {
            break;
        }
        batches += 1;
        const evaluated = rows.map(row => ({
            row,
            ...evaluateDesign(row, { upgrade, computeCompleteness }),
        }));
        await planClaimTypologies(evaluated, { store, claimTypologyInput });
        const writes = evaluated.filter(({ write }) => write !== null).map(({ write }) => write);

        let progress = `${writes.filter(isConversion).length} convertible, `
            + `${writes.filter(isCompletenessOnly).length} without completeness`;
        if (mode === RUN_MODES.APPLY && writes.length > 0) {
            const written = applyWriteResults(evaluated, await store.writeBatch(writes));
            progress += `, ${written} written`;
        }
        for (const { entry, kind, write } of evaluated) {
            countDesign(counts, kind, entry, write);
            designs.push(entry);
        }
        log(`Batch ${batches}: ${rows.length} designs read, ${progress}.`);
        afterId = rows.at(-1).id;
    }

    for (const table of COUNT_TABLES) {
        counts[table] = sortedByKey(counts[table]);
    }

    return {
        reportFormat: REPORT_FORMAT,
        mode,
        startedAt,
        finishedAt:   now().toISOString(),
        completenessSource,
        counts,
        designs,
    };
}
