import fs from "fs";
import path from "path";

import { TAKEOUTS_DIRECTORY } from "./takeout-paths.js";
import { ORPHAN_MIN_AGE_MS } from "./takeout-retention.js";

/**
 * Deletes the files under `<uploads root>/takeouts/<user_id>/` that no
 * takeout request owns any more (#1302, epic #1296):
 *
 * - `<request_id>.zip.partial`, unless its request is `processing`, belongs
 *   to that user and its claim's lease is still running. A process that died
 *   mid-build leaves one; if the account is then forgotten, nothing would
 *   ever claim the request again;
 * - `<request_id>.zip`, unless its request names it as `file_path`, or is
 *   still in progress (`requested` or `processing`: the processor renames the
 *   package into place just before it records it).
 *
 * Only names of that exact form, regular files and real directories are
 * considered: anything else, symbolic links included, is left alone, and no
 * link is followed. A file modified in the last `minAgeMs` is kept, so that
 * a build another process has just started is not disturbed. A user's
 * folder is removed once it is empty, unless the user has a request in
 * progress. One query reads every request the sweep needs.
 *
 * The takeout import (#1461) sweeps `<uploads root>/takeout-imports/` with
 * the same rules about names, links, ages and folders, and its own
 * directory, ownership rule, statuses in progress and log label.
 */

const USER_DIRECTORY_PATTERN = /^[1-9][0-9]{0,9}$/;
const FILE_NAME_PATTERN =
    /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.zip(\.partial)?$/;
const IN_PROGRESS = Object.freeze(["requested", "processing"]);

/**
 * Whether a file in user `userId`'s folder is still owned by its request.
 * @param {{ userId: number, requestId: string, partial: boolean }} file
 * @param {object|undefined} owner - The request named by the file, if any
 *     (TakeoutRequestsStore#findFileOwners).
 * @returns {boolean}
 */
export function isOwnedTakeoutFile({ userId, requestId, partial }, owner) {
    if (!owner || owner.userId !== userId) {
        return false;
    }
    if (partial) {
        return owner.status === "processing" && owner.leaseLive === true;
    }
    return owner.filePath === `${TAKEOUTS_DIRECTORY}/${userId}/${requestId}.zip`
        || IN_PROGRESS.includes(owner.status);
}

/**
 * @param {Object} options
 * @param {Object} options.store - A TakeoutRequestsStore (findFileOwners).
 * @param {string} options.uploadsRoot - Absolute uploads root.
 * @param {Object} [options.fileSystem] - fs.promises, or a fake.
 * @param {() => number} [options.now]
 * @param {number} [options.minAgeMs]
 * @param {Object} [options.logger]
 * @param {string} [options.topLevelDirectory] - The folder swept.
 * @param {(file: object, owner: object|undefined) => boolean} [options.isOwned]
 *     Whether a file is still owned by the row it is named after.
 * @param {string[]} [options.inProgressStatuses] - The statuses of a row
 *     in progress, whose user's folder is left in place.
 * @param {string} [options.label] - Log prefix.
 * @returns {() => Promise<{ deleted: number }>}
 */
export function createOrphanSweep({
    store,
    uploadsRoot,
    fileSystem = fs.promises,
    now = Date.now,
    minAgeMs = ORPHAN_MIN_AGE_MS,
    logger = console,
    topLevelDirectory = TAKEOUTS_DIRECTORY,
    isOwned = isOwnedTakeoutFile,
    inProgressStatuses = IN_PROGRESS,
    label = "[takeout]",
}) {
    const takeoutsRoot = path.join(path.resolve(uploadsRoot), topLevelDirectory);
    const inProgress = new Set(inProgressStatuses);

    async function directoryEntries(directory) {
        try {
            return await fileSystem.readdir(directory, { withFileTypes: true });
        } catch (error) {
            if (error?.code === "ENOENT") {
                return [];
            }
            throw error;
        }
    }

    // The takeout files of one user's folder that the sweep may consider.
    async function candidatesOf(userName) {
        const userId = Number(userName);
        const directory = path.join(takeoutsRoot, userName);
        const candidates = [];
        for (const entry of await directoryEntries(directory)) {
            const match = entry.isFile() ? FILE_NAME_PATTERN.exec(entry.name) : null;
            if (match) {
                candidates.push({
                    userId,
                    requestId: match[1],
                    partial:   Boolean(match[2]),
                    filePath:  path.join(directory, entry.name),
                });
            }
        }
        return candidates;
    }

    async function deleteIfOld(file) {
        try {
            const stats = await fileSystem.lstat(file.filePath);
            if (!stats.isFile() || now() - stats.mtimeMs < minAgeMs) {
                return false;
            }
            await fileSystem.rm(file.filePath, { force: true });
            return true;
        } catch (error) {
            logger.warn(`${label} Could not delete an orphaned file.`, error?.code);
            return false;
        }
    }

    return async function sweepOrphanedFiles() {
        const userNames = (await directoryEntries(takeoutsRoot))
            .filter(entry => entry.isDirectory() && USER_DIRECTORY_PATTERN.test(entry.name))
            .map(entry => entry.name);
        if (userNames.length === 0) {
            return { deleted: 0 };
        }
        const files = [];
        for (const userName of userNames) {
            files.push(...await candidatesOf(userName));
        }

        const owners = await store.findFileOwners(
            [...new Set(files.map(file => file.requestId))],
            userNames.map(Number)
        );
        const ownerById = new Map(owners.map(owner => [owner.id, owner]));
        const usersInProgress = new Set(owners
            .filter(owner => inProgress.has(owner.status))
            .map(owner => owner.userId));

        let deleted = 0;
        for (const file of files) {
            const owned = isOwned(file, ownerById.get(file.requestId));
            if (!owned && await deleteIfOld(file)) {
                deleted += 1;
            }
        }
        // A folder is left alone while its user has a request in progress:
        // the processor may have just created it for the next package.
        for (const userName of userNames) {
            if (!usersInProgress.has(Number(userName))) {
                try {
                    await fileSystem.rmdir(path.join(takeoutsRoot, userName));
                } catch {
                    // Not empty, or already gone.
                }
            }
        }
        if (deleted > 0) {
            logger.info(`${label} ${deleted} orphaned file(s) deleted.`);
        }
        return { deleted };
    };
}
