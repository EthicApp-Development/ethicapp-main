// An in-memory stand-in for TakeoutImportsStore (import-store.js) with the
// same statuses, lease, monotonic progress and scoping as its SQL, on a
// clock the test moves. This file is a test helper, not a test: its name
// does not end in .node-test.mjs.
import { normalizeProgress, TAKEOUT_IMPORT_STAGES } from "../import-store.js";

export function createClock(start = Date.parse("2026-12-25T12:00:00.000Z")) {
    let current = start;
    return {
        now: () => current,
        advance(ms) {
            current += ms;
        },
    };
}

const IN_PROGRESS = ["uploaded", "processing"];
const FINISHED = ["completed", "failed"];

export function createInMemoryImportStore({ clock = createClock(), retentionMs = 30 * 24 * 3600 * 1000 } = {}) {
    const rows = [];
    const progressWrites = [];
    const date = ms => new Date(ms);
    const view = row => ({ ...row });
    const inProgress = row => IN_PROGRESS.includes(row.status);

    return {
        rows,
        progressWrites,
        clock,

        // A row as the test needs it.
        insert(fields) {
            const row = {
                status:         "uploaded",
                attempts:       0,
                nextAttemptAt:  date(clock.now()),
                lastAttemptAt:  null,
                filePath:       `takeout-imports/${fields.userId}/${fields.id}.zip`,
                sizeBytes:      10,
                stage:          null,
                processedItems: 0,
                totalItems:     null,
                errorCode:      null,
                errorEntryPath: null,
                summary:        null,
                uploadedAt:     date(clock.now()),
                finishedAt:     null,
                ...fields,
            };
            rows.push(row);
            return view(row);
        },

        async createUploaded({ id, userId, filePath, sizeBytes }) {
            const current = rows.find(row => row.userId === userId && inProgress(row));
            if (current) {
                return { import: view(current), created: false };
            }
            return { import: this.insert({ id, userId, filePath, sizeBytes }), created: true };
        },

        async findLatestForUser(userId) {
            const [latest] = rows
                .filter(row => row.userId === userId)
                .sort((left, right) => (right.uploadedAt - left.uploadedAt)
                    || right.id.localeCompare(left.id));
            return latest ? view(latest) : null;
        },

        async findInProgressForUser(userId) {
            const row = rows.find(candidate => candidate.userId === userId && inProgress(candidate));
            return row ? view(row) : null;
        },

        async claimDue({ limit, leaseMs, userId = null }) {
            const due = rows
                .filter(row => inProgress(row)
                    && row.nextAttemptAt.getTime() <= clock.now()
                    && (userId === null || row.userId === userId))
                .sort((left, right) => left.nextAttemptAt - right.nextAttemptAt)
                .slice(0, limit);
            for (const row of due) {
                row.status = "processing";
                row.nextAttemptAt = date(clock.now() + leaseMs);
                row.lastAttemptAt = date(clock.now());
            }
            return due.map(view);
        },

        async recordProgress(importId, progress, leaseMs) {
            const { stage, processedItems, totalItems } = normalizeProgress(progress);
            progressWrites.push({ importId, stage, processedItems, totalItems });
            const row = rows.find(candidate => candidate.id === importId && candidate.status === "processing");
            if (!row) {
                return false;
            }
            if (stage !== null && (row.stage === null
                || TAKEOUT_IMPORT_STAGES.indexOf(stage) > TAKEOUT_IMPORT_STAGES.indexOf(row.stage))) {
                row.stage = stage;
            }
            if (totalItems !== null || row.totalItems !== null) {
                row.totalItems = Math.max(row.totalItems ?? 0, totalItems ?? 0);
            }
            const processed = Math.max(row.processedItems, processedItems ?? 0);
            row.processedItems = row.totalItems === null ? processed : Math.min(processed, row.totalItems);
            row.nextAttemptAt = date(clock.now() + leaseMs);
            return true;
        },

        async markDone(importId, { summary = null } = {}) {
            const row = rows.find(candidate => candidate.id === importId && inProgress(candidate));
            if (!row) {
                return false;
            }
            Object.assign(row, {
                status:         "completed",
                attempts:       row.attempts + 1,
                errorCode:      null,
                errorEntryPath: null,
                summary,
                finishedAt:     date(clock.now()),
            });
            return true;
        },

        async markFailed(importId, errorCode, { entryPath = null, summary = null } = {}) {
            const row = rows.find(candidate => candidate.id === importId && inProgress(candidate));
            if (!row) {
                return false;
            }
            Object.assign(row, {
                status:         "failed",
                attempts:       row.attempts + 1,
                errorCode,
                errorEntryPath: entryPath,
                summary:        summary ?? row.summary,
                finishedAt:     date(clock.now()),
            });
            return true;
        },

        async markRetry() {
            throw new Error("Takeout imports are never retried.");
        },

        async listFinishedWithFile({ limit }) {
            return rows
                .filter(row => FINISHED.includes(row.status) && row.filePath !== null)
                .slice(0, limit)
                .map(view);
        },

        async clearFilePath(importId) {
            const row = rows.find(candidate => candidate.id === importId && FINISHED.includes(candidate.status));
            if (row) {
                row.filePath = null;
            }
        },

        async deleteExpiredRecords() {
            const expired = rows.filter(row => FINISHED.includes(row.status)
                && row.filePath === null
                && row.finishedAt.getTime() <= clock.now() - retentionMs);
            for (const row of expired) {
                rows.splice(rows.indexOf(row), 1);
            }
            return expired.length;
        },

        async findFileOwners(importIds, userIds = []) {
            return rows
                .filter(row => importIds.includes(row.id)
                    || (userIds.includes(row.userId) && inProgress(row)))
                .map(row => ({
                    id:        row.id,
                    userId:    row.userId,
                    status:    row.status,
                    filePath:  row.filePath,
                    leaseLive: row.nextAttemptAt.getTime() > clock.now(),
                }));
        },

        // Forgetting the account: its rows are deleted.
        deleteUser(userId) {
            for (const row of rows.filter(candidate => candidate.userId === userId)) {
                rows.splice(rows.indexOf(row), 1);
            }
        },
    };
}
