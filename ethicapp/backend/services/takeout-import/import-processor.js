import fs from "fs";
import path from "path";

import { uploadsPath } from "../../config/uploads.config.js";
import { createLeasedRequestProcessor } from "../leased-queue/leased-request-processor.js";
import { createOrphanSweep } from "../takeout/takeout-orphan-sweep.js";
import {
    IMPORT_PIPELINE_ERROR_CODES,
    IMPORT_PROCESSOR_ERROR_CODES,
    importFailureCode,
} from "./import-codes.js";
import {
    resolveTakeoutImportPackagePath,
    TAKEOUT_IMPORTS_DIRECTORY,
    takeoutImportPackagePath,
} from "./import-paths.js";
import {
    IMPORT_LEASE_MS,
    IMPORTS_PER_BATCH,
    MAX_IN_PROGRESS_MS,
    ORPHAN_MIN_AGE_MS,
    ORPHAN_SWEEP_INTERVAL_MS,
    PROCESSING_INTERVAL_MS,
} from "./import-retention.js";
import {
    TAKEOUT_IMPORT_STAGES,
    TAKEOUT_IMPORT_STATUS,
    takeoutImportsStore,
} from "./import-store.js";

/**
 * Background processing of teachers' takeout imports (#1461, epic #1460),
 * with the claim and lease of createLeasedRequestProcessor, one import at a
 * time, inside the ethicapp web process, which serves the protected uploads
 * volume where the packages are.
 *
 * Before each processing it applies the retention rules
 * (import-retention.js): the packages of finished imports that are still on
 * disk are deleted, finished imports past their retention period are
 * deleted, and, at most once every ORPHAN_SWEEP_INTERVAL_MS, files under
 * takeout-imports/ that no import owns are deleted.
 *
 * For each claimed import:
 * - an import in progress for longer than MAX_IN_PROGRESS_MS fails with
 *   IMPORT_TIMED_OUT;
 * - a package that is not on disk fails it with PACKAGE_MISSING;
 * - the import's stage becomes `validating`, and IMPORT_CANCELLED fails it
 *   if it is no longer being processed;
 * - then `runImport` (the import pipeline of #1462, #1463 and #1464)
 *   reads the package and imports its cases and designs, reporting progress
 *   through `reportProgress`. Each report moves the import's stage and
 *   counts forward and extends its lease. When a report finds the import no
 *   longer being processed (forgetting the account deleted it), the
 *   pipeline's `signal` is aborted and the pipeline should stop;
 * - the import becomes completed with the pipeline's summary, or failed
 *   with its error code, one of IMPORT_FAILURE_CODES (import-codes.js): a
 *   file system or other system error as STORAGE_ERROR, and a code that is
 *   not listed, or none, as IMPORT_FAILED, with the error's own code in the
 *   log only. The entry path the failure belongs to is kept when the error
 *   names one in printable ASCII of at most 255 characters (the package
 *   reader's PackageReadError#toRecord()). Failures are not retried: the
 *   teacher may upload the package again;
 * - once the outcome is recorded, the package file is deleted, in both
 *   outcomes, and the row's file_path cleared. A file whose import is gone
 *   is deleted too;
 * - a process that dies mid-import leaves the import `processing`; once its
 *   lease ends, the next claim runs it again from the start. The pipeline
 *   must therefore be safe to run twice: #1463 and #1464 make the import of
 *   each case and design idempotent by UUID.
 *
 * The pipeline receives `{ importRequest, packagePath, signal,
 * reportProgress }` and resolves to `{ summary }` (an object, or null). It
 * reads the package with the reader's `maxPackageBytes` set to
 * import-package-size.js's value, and reports total_items as the package's
 * cases plus designs (the reader's `counts.cases + counts.designs`). It
 * rejects with the reader's PackageReadError (`toRecord()` → `{ code,
 * entryPath }`) or another Error whose `code` is one of IMPORT_FAILURE_CODES
 * and, when the failure belongs to one entry, whose `entryPath` names it.
 * Its database
 * writes for an item should take a share lock on the teacher's account and
 * write nothing when it is anonymized, as the teacher's activity writes do
 * (helpers/teacher-activity-writes.js): forgetting the account locks it
 * before it reads the teacher's materials.
 */

// Printable ASCII, at most 255 characters (V62's
// takeout_imports_error_entry_path_check), as the package reader reports it.
const ENTRY_PATH_PATTERN = /^[ -~]{1,255}$/;
const CLEANUP_BATCH_SIZE = 20;

// What an error says about itself: the package reader's PackageReadError
// gives `toRecord()` → `{ code, entryPath }`; other errors carry `code` and,
// optionally, `entryPath`.
function errorRecord(error) {
    if (typeof error?.toRecord === "function") {
        try {
            const record = error.toRecord();
            return { code: record?.code, entryPath: record?.entryPath };
        } catch {
            return {};
        }
    }
    return { code: error?.code, entryPath: error?.entryPath };
}

// Whether an error comes from a system call: the file system, mostly.
function isSystemError(error) {
    return Boolean(error?.syscall) || typeof error?.errno === "number";
}

/**
 * The error code a failed import is recorded with: one of
 * IMPORT_FAILURE_CODES. A system error is STORAGE_ERROR, and any code that
 * is not listed, or none, IMPORT_FAILED.
 * @param {unknown} error
 * @returns {string}
 */
export function importErrorCode(error) {
    if (isSystemError(error)) {
        return IMPORT_PROCESSOR_ERROR_CODES.STORAGE_ERROR;
    }
    return importFailureCode(errorRecord(error).code);
}

// The error's own code when the recorded one differs, for the log only: a
// system code (ENOSPC) or a code that is not listed. Never a message, which
// may quote the package.
function logDetailOf(error, code) {
    const own = errorRecord(error).code;
    if (typeof own !== "string" || own === code) {
        return "";
    }
    return ` (${own.replace(/[^A-Za-z0-9_.-]/g, "_").slice(0, 64)})`;
}

/**
 * The package entry a failure belongs to, when the error names one that
 * the table accepts (printable ASCII, at most 255 characters); otherwise
 * null. Nothing else of the package is ever recorded.
 * @param {unknown} error
 * @returns {string|null}
 */
export function importErrorEntryPath(error) {
    const { entryPath } = errorRecord(error);
    return typeof entryPath === "string" && ENTRY_PATH_PATTERN.test(entryPath) ? entryPath : null;
}

/**
 * Whether a file in user `userId`'s folder under takeout-imports/ is still
 * owned by its import: a package is, while its import names it as
 * file_path. A partial upload never is (its import is recorded once the
 * upload is complete); the sweep's minimum age keeps an upload in progress.
 * @param {{ userId: number, requestId: string, partial: boolean }} file
 * @param {object|undefined} owner
 * @returns {boolean}
 */
export function isOwnedImportFile({ userId, requestId, partial }, owner) {
    if (partial || !owner || owner.userId !== userId) {
        return false;
    }
    return owner.filePath === `${TAKEOUT_IMPORTS_DIRECTORY}/${userId}/${requestId}.zip`;
}

function failure(code) {
    return { outcome: "error", code, retryable: false };
}

// The failure log of the leased processor: imports are never retried, the
// teacher uploads the package again.
export const IMPORT_FAILURE_LOG_NOTE = "the teacher may upload the package again";

/**
 * @param {Object} [options]
 * @param {Object} [options.store] - A TakeoutImportsStore.
 * @param {(job: object) => Promise<{ summary?: object|null }|undefined>} options.runImport
 *     The import pipeline (see above).
 * @param {string} [options.uploadsRoot] - The uploads root; by default the
 *     one the protected uploads controller serves.
 * @param {Object} [options.fileSystem] - fs.promises, or a fake.
 * @param {() => number} [options.now] - The current time in milliseconds.
 */
export function createTakeoutImportProcessor({
    store = takeoutImportsStore,
    runImport,
    uploadsRoot = path.resolve(process.cwd(), uploadsPath),
    fileSystem = fs.promises,
    now = Date.now,
    maxInProgressMs = MAX_IN_PROGRESS_MS,
    logger = console,
    intervalMs = PROCESSING_INTERVAL_MS,
    leaseMs = IMPORT_LEASE_MS,
    timers,
    orphanSweepIntervalMs = ORPHAN_SWEEP_INTERVAL_MS,
    orphanMinAgeMs = ORPHAN_MIN_AGE_MS,
} = {}) {
    if (typeof runImport !== "function") {
        throw new TypeError("createTakeoutImportProcessor needs a runImport function.");
    }
    const root = path.resolve(uploadsRoot);
    const sweepOrphanedFiles = createOrphanSweep({
        store,
        uploadsRoot:        root,
        fileSystem,
        now,
        minAgeMs:           orphanMinAgeMs,
        logger,
        topLevelDirectory:  TAKEOUT_IMPORTS_DIRECTORY,
        isOwned:            isOwnedImportFile,
        inProgressStatuses: [TAKEOUT_IMPORT_STATUS.UPLOADED, TAKEOUT_IMPORT_STATUS.PROCESSING],
        label:              "[takeout-import]",
    });
    let lastSweepAt = null;
    // What an attempt leaves for recording its outcome: the package to
    // delete and the failing entry, by import id.
    const attemptDetails = new Map();

    async function removeQuietly(absolutePath) {
        try {
            await fileSystem.rm(absolutePath, { force: true });
            return true;
        } catch (error) {
            logger.warn("[takeout-import] Could not remove an uploaded package.", error?.code);
            return false;
        }
    }

    // Removes takeout-imports/<user_id> once its last package is gone.
    async function removeEmptyUserDirectory(absolutePath) {
        try {
            await fileSystem.rmdir(path.dirname(absolutePath));
        } catch {
            // Not empty, or already gone.
        }
    }

    // Deletes a finished import's package and clears its file_path. A
    // failure is logged; the next processing's retention tries again.
    async function discardPackage(importId, absolutePath) {
        if (!absolutePath || !await removeQuietly(absolutePath)) {
            return;
        }
        await removeEmptyUserDirectory(absolutePath);
        try {
            await store.clearFilePath(importId);
        } catch (error) {
            logger.warn("[takeout-import] Could not clear a package path.", error?.code);
        }
    }

    function isTimedOut(request) {
        const uploadedAt = request.uploadedAt ? new Date(request.uploadedAt).getTime() : NaN;
        return Number.isFinite(uploadedAt) && now() - uploadedAt > maxInProgressMs;
    }

    function packagePathOf(request) {
        try {
            return resolveTakeoutImportPackagePath(
                root,
                takeoutImportPackagePath(request.userId, request.id)
            );
        } catch {
            return null;
        }
    }

    async function isOnDisk(absolutePath) {
        try {
            return (await fileSystem.lstat(absolutePath)).isFile();
        } catch (error) {
            if (error?.code === "ENOENT" || error?.code === "ENOTDIR") {
                return false;
            }
            throw error;
        }
    }

    async function runPipeline(request, packagePath) {
        const controller = new AbortController();
        const reportProgress = async (progress) => {
            const stillProcessing = await store.recordProgress(request.id, progress, leaseMs);
            if (!stillProcessing && !controller.signal.aborted) {
                controller.abort();
            }
            return stillProcessing;
        };
        // The import starts by validating its package; the teacher's page
        // shows it as soon as the import is claimed.
        if (!await reportProgress({ stage: TAKEOUT_IMPORT_STAGES[0] })) {
            throw Object.assign(new Error("The import is no longer in progress."), {
                code: IMPORT_PIPELINE_ERROR_CODES.IMPORT_CANCELLED,
            });
        }
        return runImport({
            importRequest: request,
            packagePath,
            signal:        controller.signal,
            reportProgress,
        });
    }

    async function attempt(request) {
        const packagePath = packagePathOf(request);
        if (!packagePath) {
            return failure(IMPORT_PROCESSOR_ERROR_CODES.INVALID_REQUEST);
        }
        attemptDetails.set(request.id, { packagePath, entryPath: null });

        if (isTimedOut(request)) {
            return failure(IMPORT_PROCESSOR_ERROR_CODES.IMPORT_TIMED_OUT);
        }

        try {
            if (!await isOnDisk(packagePath)) {
                return failure(IMPORT_PROCESSOR_ERROR_CODES.PACKAGE_MISSING);
            }
            const result = await runPipeline(request, packagePath);
            const summary = result?.summary ?? null;
            return {
                outcome: "done",
                summary: summary && typeof summary === "object" ? summary : null,
            };
        } catch (error) {
            const code = importErrorCode(error);
            const entryPath = importErrorEntryPath(error);
            attemptDetails.set(request.id, { packagePath, entryPath });
            logger.warn(`[takeout-import] Import ${request.id} failed: ${code}`
                + `${logDetailOf(error, code)}.`);
            return failure(code);
        }
    }

    // Deletes the packages of finished imports that are still on disk.
    // Stops at the first file it cannot delete, which the next processing
    // tries again.
    async function deleteFinishedPackages() {
        for (;;) {
            const finished = await store.listFinishedWithFile({ limit: CLEANUP_BATCH_SIZE });
            for (const request of finished) {
                const absolutePath = resolveTakeoutImportPackagePath(root, request.filePath);
                if (absolutePath) {
                    await fileSystem.rm(absolutePath, { force: true });
                    await removeEmptyUserDirectory(absolutePath);
                }
                await store.clearFilePath(request.id);
            }
            if (finished.length < CLEANUP_BATCH_SIZE) {
                return;
            }
        }
    }

    // The retention rules, before each processing. A failure is logged and
    // never stops the processing of new imports.
    async function applyRetention() {
        try {
            await deleteFinishedPackages();
            const deletedCount = await store.deleteExpiredRecords();
            if (deletedCount > 0) {
                logger.info(`[takeout-import] ${deletedCount} finished import(s) deleted.`);
            }
        } catch (error) {
            logger.error(
                "[takeout-import] Could not apply the retention rules.",
                error?.code || error?.message
            );
        }
        if (lastSweepAt === null || now() - lastSweepAt >= orphanSweepIntervalMs) {
            lastSweepAt = now();
            try {
                await sweepOrphanedFiles();
            } catch (error) {
                logger.error(
                    "[takeout-import] Could not sweep orphaned import files.",
                    error?.code || error?.message
                );
            }
        }
    }

    function takeDetails(importId) {
        const details = attemptDetails.get(importId) ?? { packagePath: null, entryPath: null };
        attemptDetails.delete(importId);
        return details;
    }

    // The leased processor's view of the store. Once the outcome is
    // recorded, or the import turns out to be gone or already finished, its
    // package is deleted. A failure to record leaves the file for the import
    // to run again once its lease ends.
    const leasedStore = {
        claimDue:  options => store.claimDue(options),
        markRetry: (...args) => store.markRetry(...args),
        async markDone(importId, result) {
            const { packagePath } = takeDetails(importId);
            await store.markDone(importId, { summary: result?.summary ?? null });
            await discardPackage(importId, packagePath);
        },
        async markFailed(importId, code) {
            const { packagePath, entryPath } = takeDetails(importId);
            // Only a listed code is stored, whatever the leased processor
            // passes (UNKNOWN_ERROR when an attempt gives none).
            await store.markFailed(importId, importFailureCode(code), { entryPath });
            await discardPackage(importId, packagePath);
        },
    };

    return createLeasedRequestProcessor({
        label:       "[takeout-import]",
        store:       leasedStore,
        attempt,
        describe:    request => `Import ${request.id}`,
        prepare:     applyRetention,
        failureNote: IMPORT_FAILURE_LOG_NOTE,
        logger,
        intervalMs,
        batchSize:   IMPORTS_PER_BATCH,
        leaseMs,
        timers,
    });
}
