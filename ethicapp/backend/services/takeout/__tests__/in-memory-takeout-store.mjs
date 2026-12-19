// An in-memory stand-in for TakeoutRequestsStore (takeout-requests.store.js)
// with the same statuses, lease and scoping as its SQL, on a clock the test
// moves. This file is a test helper, not a test: its name does not end in
// .node-test.mjs.
import { randomUUID } from "node:crypto";

export function createClock(start = Date.parse("2026-12-19T12:00:00.000Z")) {
    let current = start;
    return {
        now: () => current,
        advance(ms) {
            current += ms;
        },
    };
}

const IN_PROGRESS = ["requested", "processing"];

export function createInMemoryTakeoutStore({ clock = createClock(), retentionMs = 7 * 24 * 3600 * 1000 } = {}) {
    const rows = [];
    const date = ms => new Date(ms);

    function view(row) {
        return { ...row };
    }

    return {
        rows,
        clock,

        // A row as the test needs it, for example a ready package.
        insert(fields) {
            const row = {
                id:            randomUUID(),
                status:        "requested",
                attempts:      0,
                nextAttemptAt: date(clock.now()),
                lastAttemptAt: null,
                filePath:      null,
                sizeBytes:     null,
                errorCode:     null,
                requestedAt:   date(clock.now()),
                readyAt:       null,
                expiresAt:     null,
                downloadedAt:  null,
                sourceBaseUrl: null,
                ...fields,
            };
            rows.push(row);
            return view(row);
        },

        async createOrGetInProgress(userId, { sourceBaseUrl = null } = {}) {
            const inProgress = rows.find(row => row.userId === userId && IN_PROGRESS.includes(row.status));
            if (inProgress) {
                return { request: view(inProgress), created: false };
            }
            for (const row of rows) {
                if (row.userId === userId && row.status === "ready") {
                    row.status = "expired";
                }
            }
            return { request: this.insert({ userId, sourceBaseUrl }), created: true };
        },

        async findDownloadable(userId, requestId) {
            const row = rows.find(candidate => candidate.id === requestId
                && candidate.userId === userId
                && candidate.status === "ready"
                && candidate.expiresAt.getTime() > clock.now());
            return row ? view(row) : null;
        },

        async recordDownload(userId, requestId) {
            const row = rows.find(candidate => candidate.id === requestId
                && candidate.userId === userId
                && candidate.status === "ready"
                && candidate.expiresAt.getTime() > clock.now());
            if (row) {
                row.downloadedAt = date(clock.now());
            }
            return Boolean(row);
        },

        async findLatestForUser(userId) {
            const own = rows.filter(row => row.userId === userId);
            return own.length > 0 ? view(own[own.length - 1]) : null;
        },

        async claimDue({ limit, leaseMs, userId = null }) {
            const due = rows
                .filter(row => IN_PROGRESS.includes(row.status)
                    && row.nextAttemptAt.getTime() <= clock.now()
                    && (userId === null || row.userId === userId))
                .sort((a, b) => a.nextAttemptAt - b.nextAttemptAt)
                .slice(0, limit);
            for (const row of due) {
                row.status = "processing";
                row.nextAttemptAt = date(clock.now() + leaseMs);
                row.lastAttemptAt = date(clock.now());
            }
            return due.map(view);
        },

        async markDone(id, { filePath, sizeBytes } = {}) {
            const row = rows.find(candidate => candidate.id === id && IN_PROGRESS.includes(candidate.status));
            if (!row) {
                return false;
            }
            Object.assign(row, {
                status:    "ready",
                attempts:  row.attempts + 1,
                errorCode: null,
                filePath,
                sizeBytes,
                readyAt:   date(clock.now()),
                expiresAt: date(clock.now() + retentionMs),
            });
            return true;
        },

        async markRetry(id, code, delayMs) {
            const row = rows.find(candidate => candidate.id === id && IN_PROGRESS.includes(candidate.status));
            if (row) {
                Object.assign(row, {
                    status:        "requested",
                    attempts:      row.attempts + 1,
                    errorCode:     code,
                    nextAttemptAt: date(clock.now() + delayMs),
                });
            }
        },

        async markFailed(id, code) {
            const row = rows.find(candidate => candidate.id === id && IN_PROGRESS.includes(candidate.status));
            if (row) {
                Object.assign(row, { status: "failed", attempts: row.attempts + 1, errorCode: code });
            }
        },

        async expireDuePackages() {
            let count = 0;
            for (const row of rows) {
                if (row.status === "ready" && row.expiresAt.getTime() <= clock.now()) {
                    row.status = "expired";
                    count += 1;
                }
            }
            return count;
        },

        async listExpiredWithFile({ limit }) {
            return rows.filter(row => row.status === "expired" && row.filePath !== null).slice(0, limit).map(view);
        },

        async findFileOwners(requestIds, userIds = []) {
            return rows
                .filter(row => requestIds.includes(row.id)
                    || (userIds.includes(row.userId) && IN_PROGRESS.includes(row.status)))
                .map(row => ({
                    id:        row.id,
                    userId:    row.userId,
                    status:    row.status,
                    filePath:  row.filePath,
                    leaseLive: row.nextAttemptAt.getTime() > clock.now(),
                }));
        },

        async clearFilePath(id) {
            const row = rows.find(candidate => candidate.id === id && candidate.status === "expired");
            if (row) {
                row.filePath = null;
            }
        },
    };
}
