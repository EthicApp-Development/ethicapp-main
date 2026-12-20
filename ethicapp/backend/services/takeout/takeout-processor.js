import fs from "fs";
import path from "path";

import { uploadsPath } from "../../config/uploads.config.js";
import { createLeasedRequestProcessor } from "../leased-queue/leased-request-processor.js";
import { createOrphanSweep } from "./takeout-orphan-sweep.js";
import { createTakeoutPackageBuilder } from "./takeout-package-builder.js";
import { resolveTakeoutPackagePath, takeoutPackagePath } from "./takeout-paths.js";
import { takeoutRequestsStore } from "./takeout-requests.store.js";
import {
    BUILD_LEASE_MS,
    MAX_IN_PROGRESS_MS,
    ORPHAN_MIN_AGE_MS,
    ORPHAN_SWEEP_INTERVAL_MS,
    PACKAGES_PER_BATCH,
    PROCESSING_INTERVAL_MS,
} from "./takeout-retention.js";

/**
 * Background building of teachers' takeout packages (#1299), with the claim
 * and lease of createLeasedRequestProcessor, one package at a time, inside
 * the ethicapp web process, which serves the protected uploads volume.
 *
 * Before each processing it applies the retention rules
 * (takeout-retention.js): ready packages past their download period become
 * expired, and the files of expired requests (past their period or replaced
 * by a newer request) are deleted, and, at most once every
 * ORPHAN_SWEEP_INTERVAL_MS, files under takeouts/ that no request owns any
 * more are deleted (takeout-orphan-sweep.js).
 *
 * For each claimed request:
 * - a request in progress for longer than MAX_IN_PROGRESS_MS fails with
 *   REQUEST_TIMED_OUT;
 * - otherwise the package builder (takeout-package-builder.js, #1302) writes
 *   the package as a stream to a partial file next to its final path,
 *   `takeouts/<user_id>/<request_id>.zip` under the uploads root, which is
 *   then renamed into place, and the request becomes ready with its size;
 * - a request that is no longer in progress when its build is recorded
 *   (markDone returns false: forgetting the account deleted the request or
 *   marked it expired while the package was being built) leaves no file:
 *   the package just written is deleted;
 * - a failure removes the partial file and fails the request, without
 *   retries: the teacher may ask again. The builder's upper-case error code
 *   is kept (PACKAGE_BUILD_FAILED when it has none); a file system error is
 *   recorded as FS_<code>;
 * - a process that dies mid-build leaves the request `processing`; once its
 *   lease ends, the next claim takes it again and rebuilds the package.
 */

const ERROR_CODE_PATTERN = /^[A-Z][A-Z0-9_]{0,63}$/;
const CLEANUP_BATCH_SIZE = 20;

/**
 * The error code a failed build is recorded with.
 * @param {unknown} error
 * @returns {string}
 */
export function takeoutErrorCode(error) {
    const code = typeof error?.code === "string" ? error.code : "";
    if (error?.syscall || typeof error?.errno === "number") {
        const normalized = code.toUpperCase().replace(/[^A-Z0-9_]/g, "_").slice(0, 48);
        return normalized ? `FS_${normalized}` : "FS_ERROR";
    }
    return ERROR_CODE_PATTERN.test(code) ? code : "PACKAGE_BUILD_FAILED";
}

function failure(code) {
    return { outcome: "error", code, retryable: false };
}

/**
 * @param {Object} [options]
 * @param {Object} [options.store] - A TakeoutRequestsStore.
 * @param {(job: { request: object, outputPath: string }) => Promise<unknown>}
 *     [options.buildPackage] Writes the package of `request` to
 *     `outputPath`; by default the package assembly of
 *     takeout-package-builder.js on the backend's pool and `uploadsRoot`.
 * @param {string} [options.uploadsRoot] - The uploads root; by default the
 *     one the protected uploads controller serves.
 * @param {Object} [options.fileSystem] - fs.promises, or a fake.
 * @param {() => number} [options.now] - The current time in milliseconds.
 */
export function createTakeoutProcessor({
    store = takeoutRequestsStore,
    buildPackage,
    uploadsRoot = path.resolve(process.cwd(), uploadsPath),
    fileSystem = fs.promises,
    now = Date.now,
    maxInProgressMs = MAX_IN_PROGRESS_MS,
    logger = console,
    intervalMs = PROCESSING_INTERVAL_MS,
    leaseMs = BUILD_LEASE_MS,
    timers,
    orphanSweepIntervalMs = ORPHAN_SWEEP_INTERVAL_MS,
    orphanMinAgeMs = ORPHAN_MIN_AGE_MS,
} = {}) {
    const root = path.resolve(uploadsRoot);
    const sweepOrphanedFiles = createOrphanSweep({
        store, uploadsRoot: root, fileSystem, now, minAgeMs: orphanMinAgeMs, logger,
    });
    let lastSweepAt = null;
    const writePackage = buildPackage
        ?? createTakeoutPackageBuilder({ uploadsPath: root, now, logger });

    async function removeQuietly(absolutePath) {
        try {
            await fileSystem.rm(absolutePath, { force: true });
        } catch (error) {
            logger.warn("[takeout] Could not remove a takeout file.", error?.code);
        }
    }

    // Removes takeouts/<user_id> once its last package is gone.
    async function removeEmptyUserDirectory(absolutePath) {
        try {
            await fileSystem.rmdir(path.dirname(absolutePath));
        } catch {
            // Not empty, or already gone.
        }
    }

    function isTimedOut(request) {
        const requestedAt = request.requestedAt ? new Date(request.requestedAt).getTime() : NaN;
        return Number.isFinite(requestedAt) && now() - requestedAt > maxInProgressMs;
    }

    async function attempt(request) {
        let finalPath;
        let relativePath;
        try {
            relativePath = takeoutPackagePath(request.userId, request.id);
            finalPath = resolveTakeoutPackagePath(root, relativePath);
        } catch {
            finalPath = null;
        }
        if (!finalPath) {
            return failure("INVALID_REQUEST");
        }
        const partialPath = `${finalPath}.partial`;

        if (isTimedOut(request)) {
            await removeQuietly(partialPath);
            return failure("REQUEST_TIMED_OUT");
        }

        try {
            await fileSystem.mkdir(path.dirname(finalPath), { recursive: true });
            await writePackage({ request, outputPath: partialPath });
            await fileSystem.rename(partialPath, finalPath);
            const { size } = await fileSystem.stat(finalPath);
            return {
                outcome:      "done",
                filePath:     relativePath,
                sizeBytes:    size,
                absolutePath: finalPath,
            };
        } catch (error) {
            await removeQuietly(partialPath);
            await removeEmptyUserDirectory(finalPath);
            const code = takeoutErrorCode(error);
            logger.warn(`[takeout] Takeout ${request.id} could not be built: ${code}.`);
            return failure(code);
        }
    }

    // Deletes the files of expired requests. Stops at the first file it
    // cannot delete, which the next processing tries again.
    async function deleteExpiredFiles() {
        for (;;) {
            const expired = await store.listExpiredWithFile({ limit: CLEANUP_BATCH_SIZE });
            for (const request of expired) {
                const absolutePath = resolveTakeoutPackagePath(root, request.filePath);
                if (absolutePath) {
                    await fileSystem.rm(absolutePath, { force: true });
                    await removeEmptyUserDirectory(absolutePath);
                }
                await store.clearFilePath(request.id);
            }
            if (expired.length < CLEANUP_BATCH_SIZE) {
                return;
            }
        }
    }

    // The retention rules, before each processing. A failure is logged and
    // never stops the processing of new requests.
    async function applyRetention() {
        try {
            const expiredCount = await store.expireDuePackages();
            if (expiredCount > 0) {
                logger.info(`[takeout] ${expiredCount} package(s) expired.`);
            }
            await deleteExpiredFiles();
        } catch (error) {
            logger.error(
                "[takeout] Could not delete expired packages.",
                error?.code || error?.message
            );
        }
        if (lastSweepAt === null || now() - lastSweepAt >= orphanSweepIntervalMs) {
            lastSweepAt = now();
            try {
                await sweepOrphanedFiles();
            } catch (error) {
                logger.error(
                    "[takeout] Could not sweep orphaned takeout files.",
                    error?.code || error?.message
                );
            }
        }
    }

    // The leased processor's view of the store. A build whose request is no
    // longer in progress (deleted with its account) leaves no file behind.
    const leasedStore = {
        claimDue:   options => store.claimDue(options),
        markRetry:  (...args) => store.markRetry(...args),
        markFailed: (...args) => store.markFailed(...args),
        async markDone(requestId, result) {
            const recorded = await store.markDone(requestId, result);
            if (recorded === false && result?.absolutePath) {
                await removeQuietly(result.absolutePath);
                await removeEmptyUserDirectory(result.absolutePath);
            }
        },
    };

    return createLeasedRequestProcessor({
        label:     "[takeout]",
        store:     leasedStore,
        attempt,
        describe:  request => `Takeout ${request.id}`,
        prepare:   applyRetention,
        logger,
        intervalMs,
        batchSize: PACKAGES_PER_BATCH,
        leaseMs,
        timers,
    });
}
