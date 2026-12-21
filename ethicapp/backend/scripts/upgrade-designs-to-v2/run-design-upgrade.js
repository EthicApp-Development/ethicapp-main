// The core of the cutover script (epic #1321, sub-issue #1327): it reads every
// stored design in id order, in batches, converts each v1 design with
// upgradeDesignV1ToV2, and builds the report. In apply mode it writes each
// batch's converted designs in one transaction, through the store. It does no
// I/O of its own: the store, the upgrade and the completeness are injected.
//
// Each converted document, and each design already v2, is validated as a
// save validates it (validateDesign, helpers/design-validation.js, #1325):
// its shape errors, the key rules among them, are the upgrade's errors, and
// the completeness errors of a document without shape errors are the ones
// the design will be stored with.
//
// Each design gets one outcome:
//
// - `already-v2`: stored as `ethicapp-design/v2`; never written;
// - `convertible` (dry run) or `converted` (apply): a v1 design whose v2
//   document has no shape errors;
// - `shape-errors`: left unchanged. A v1 design whose v2 document has shape
//   errors (a key rule broken included), a design already v2 that has them, a
//   document that is not an object (`invalid-document`), or one with another
//   `schemaVersion` (`unsupported-schema-version`);
// - `changed-concurrently` (apply only): convertible, but the stored document
//   changed between the read and the write, so it was not written. A later
//   run converts it.
//
// The report holds no design text and no personal data beyond user ids:
// warnings and errors keep only their `code` and `path`, since a warning's
// `detail` and a schema error's `message` can quote the design's content.
import { upgradeDesignV1ToV2 } from "../../services/design-upgrade/upgrade-design-v1-to-v2.js";
import { DESIGN_V2_SCHEMA_VERSION } from "../../services/design-upgrade/design-v2-contract.js";
import { validateDesign } from "../../helpers/design-validation.js";

export const REPORT_FORMAT = "ethicapp-design-upgrade-report/v1";

export const RUN_MODES = Object.freeze({
    DRY_RUN: "dry-run",
    APPLY:   "apply",
});

export const OUTCOMES = Object.freeze({
    ALREADY_V2:           "already-v2",
    CONVERTIBLE:          "convertible",
    CONVERTED:            "converted",
    SHAPE_ERRORS:         "shape-errors",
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

/**
 * Converts one stored design in memory.
 * @returns {{ entry: object, document: object|null }} The report entry, and
 *   the v2 document to write when the design is convertible.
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
    };
    const stored = row.document;
    if (!isPlainObject(stored)) {
        entry.shapeErrors = [{ code: INVALID_DOCUMENT_CODE, path: "" }];
        return { entry, kind: "other", document: null };
    }
    const alreadyV2 = stored.schemaVersion === DESIGN_V2_SCHEMA_VERSION;
    const kind = alreadyV2 ? "v2" : Object.hasOwn(stored, "schemaVersion") ? "other" : "v1";

    const result = upgrade(stored);
    entry.warnings = result.warnings.map(codeAndPath);
    entry.shapeErrors = result.errors.map(codeAndPath);
    if (result.document === null || entry.shapeErrors.length > 0) {
        return { entry, kind, document: null };
    }
    entry.completenessErrors = computeCompleteness(result.document).map(codeAndPath);
    if (alreadyV2) {
        entry.outcome = OUTCOMES.ALREADY_V2;
        return { entry, kind, document: null };
    }
    entry.outcome = OUTCOMES.CONVERTIBLE;
    return { entry, kind, document: result.document };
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

function sortedByKey(table) {
    return Object.fromEntries(Object.entries(table).sort(([a], [b]) => a.localeCompare(b)));
}

function createCounts() {
    return {
        total:               0,
        v1:                  0,
        alreadyV2:           0,
        otherDocuments:      0,
        convertible:         0,
        converted:           0,
        changedConcurrently: 0,
        withShapeErrors:     0,
        incomplete:          0,
        byWarningCode:       {},
        byShapeErrorCode:    {},
        byCompletenessCode:  {},
    };
}

function countDesign(counts, kind, entry) {
    counts.total += 1;
    if (kind === "v1") {
        counts.v1 += 1;
    } else if (kind === "v2") {
        counts.alreadyV2 += 1;
    } else {
        counts.otherDocuments += 1;
    }
    if (entry.outcome === OUTCOMES.CONVERTIBLE || entry.outcome === OUTCOMES.CONVERTED
        || entry.outcome === OUTCOMES.CHANGED_CONCURRENTLY) {
        counts.convertible += 1;
    }
    if (entry.outcome === OUTCOMES.CONVERTED) {
        counts.converted += 1;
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

/**
 * @typedef {{
 *     id: number,
 *     uuid: string,
 *     creatorId: number|null,
 *     document: unknown,
 *     version: unknown,
 * }} StoredDesign `version` is opaque: the store gives it back to tell
 *   whether the design changed since it was read.
 *
 * @typedef {{
 *     readBatch: (options: { afterId: number, limit: number }) => Promise<StoredDesign[]>,
 *     writeBatch: (designs: Array<{ id: number, version: unknown, document: object }>)
 *         => Promise<{ writtenIds: number[] }>,
 * }} DesignStore `readBatch` returns up to `limit` designs with an id above
 *   `afterId`, in id order. `writeBatch` writes the given designs in one
 *   transaction, each only if its stored document is still the one read
 *   (`version`), and returns the ids it wrote.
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
        const writes = evaluated
            .filter(({ document }) => document !== null)
            .map(({ row, document }) => ({ id: row.id, version: row.version, document }));

        let progress = `${writes.length} convertible`;
        if (mode === RUN_MODES.APPLY && writes.length > 0) {
            const { writtenIds } = await store.writeBatch(writes);
            const written = new Set(writtenIds);
            progress += `, ${written.size} written`;
            for (const { entry, document } of evaluated) {
                if (document !== null) {
                    entry.outcome = written.has(entry.id)
                        ? OUTCOMES.CONVERTED
                        : OUTCOMES.CHANGED_CONCURRENTLY;
                }
            }
        }
        for (const { entry, kind } of evaluated) {
            countDesign(counts, kind, entry);
            designs.push(entry);
        }
        log(`Batch ${batches}: ${rows.length} designs read, ${progress}.`);
        afterId = rows.at(-1).id;
    }

    counts.byWarningCode = sortedByKey(counts.byWarningCode);
    counts.byShapeErrorCode = sortedByKey(counts.byShapeErrorCode);
    counts.byCompletenessCode = sortedByKey(counts.byCompletenessCode);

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
