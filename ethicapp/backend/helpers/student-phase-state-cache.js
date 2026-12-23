// The cached parts of a student's full state that a phase start changes, and
// their keys (#1176). Callers pass the Redis client, so this module opens no
// connection of its own.
//
// A phase start adds a row to `stages` and moves `sessions.current_stage`.
// The descriptor reports the current phase and the phase list holds the
// started phases, so both are dropped together; otherwise a page loaded
// without `invalidate` would get the new current phase and the old list, and
// show no tab for the new phase. The tasks, responses and groups are cached
// under keys that name the listed phases, so a new phase reads them anew.
//
// A phase restart (helpers/phase-restart-helper.js, epic #1414) keeps the
// phase's id and number but replaces its item instances, so the keys that
// name the phase's number or id no longer change by themselves. Restarting a
// phase, and correcting its items, drop every cached part that holds item
// instances or responses (invalidatePhaseContentCachesWith()). The groups are
// kept, as a restart keeps them.

import { studentActivityDescriptorCacheKey } from "./student-activity-descriptor.js";

export const STUDENT_ACTIVITY_PHASES_TTL_SECONDS = 300;
export const STUDENT_ACTIVITY_GROUPS_TTL_SECONDS = 3600;

export function studentActivityPhasesCacheKey(sessionId) {
    return `session:${Number(sessionId)}:phases:v2`;
}

/**
 * The student's groups in the listed phases. A team phase forms its groups
 * when it starts, so the key changes with the list of phases.
 * @param {number|string} sessionId
 * @param {number|string} userId
 * @param {Array<number|string>} phaseNumbers
 */
export function studentActivityGroupsCacheKey(sessionId, userId, phaseNumbers) {
    const numbers = (Array.isArray(phaseNumbers) ? phaseNumbers : [])
        .map(Number)
        .sort((a, b) => a - b)
        .join(",");
    return `session:${Number(sessionId)}:user:${Number(userId)}:groups:${numbers}`;
}

/** Drops the descriptor and the phase list of a session, in one call. */
export async function invalidatePhaseStartCachesWith(redis, sessionId) {
    await redis.del(
        studentActivityDescriptorCacheKey(sessionId),
        studentActivityPhasesCacheKey(sessionId),
    );
}

// The pattern characters of a Redis MATCH pattern, escaped in a key prefix.
function escapeMatchPattern(text) {
    return String(text).replace(/[*?[\]\\]/gu, character => `\\${character}`);
}

/**
 * The keys of a session's cached parts that hold item instances or
 * responses, as MATCH patterns for SCAN: the tasks and responses by phase
 * numbers, and the group members' responses
 * (helpers/student-activity-state-helper.js).
 * @param {number|string} sessionId
 * @returns {string[]}
 */
export function studentPhaseContentCachePatterns(sessionId) {
    const id = Number(sessionId);
    return [
        `tasks:${id}:phases:*`,
        `responses:${id}:*`,
        `session:${id}:user:*:peer_responses:*`,
    ];
}

/**
 * The keys of a phase's cached parts that hold item instances or responses,
 * as MATCH patterns for SCAN: the previous responses of each group of the
 * phase (getCachedPreviousGroupResponses(), with the items they answered).
 * @param {number|string} phaseId
 * @returns {string[]}
 */
export function studentPhaseKeyedContentCachePatterns(phaseId) {
    return [`phase:${Number(phaseId)}:group:*:previous_group_responses:*`];
}

/**
 * The cached tasks of one phase (getCachedPhaseTasks(), read by
 * current_phase_state).
 * @param {number|string} phaseId
 */
export function studentPhaseTasksCacheKey(phaseId) {
    return `phase:${Number(phaseId)}:tasks:v3`;
}

/**
 * Drops what a phase start drops (invalidatePhaseStartCachesWith()) and every
 * cached part of the session that holds item instances or responses: the
 * keys of studentPhaseContentCachePatterns(), and for each phase of
 * `phaseIds` its tasks and the keys of studentPhaseKeyedContentCachePatterns(),
 * the patterns found with SCAN. Keys are removed with UNLINK, a page of SCAN
 * at a time.
 *
 * A phase's cached previous group responses hold the items of earlier
 * phases, so a caller that corrects an earlier phase passes every started
 * phase of the session.
 *
 * The client's `keyPrefix` (ioredis, db/redis.js) is added to the patterns,
 * since SCAN does not add it, and taken off the keys SCAN returns, since
 * UNLINK adds it.
 *
 * @param {{ del: Function, scan: Function, unlink: Function,
 *     options?: { keyPrefix?: string } }} redis
 * @param {number|string} sessionId
 * @param {{ phaseIds?: Array<number|string>, scanCount?: number }} [options]
 * @returns {Promise<number>} How many keys it found with SCAN and removed,
 *     besides the descriptor, the phase list and the phases' tasks.
 */
export async function invalidatePhaseContentCachesWith(
    redis, sessionId, { phaseIds = [], scanCount = 100 } = {}
) {
    await redis.del(
        studentActivityDescriptorCacheKey(sessionId),
        studentActivityPhasesCacheKey(sessionId),
        ...phaseIds.map(studentPhaseTasksCacheKey),
    );

    const prefix = redis.options?.keyPrefix ?? "";
    let found = 0;
    const patterns = [
        ...studentPhaseContentCachePatterns(sessionId),
        ...phaseIds.flatMap(studentPhaseKeyedContentCachePatterns),
    ];
    for (const pattern of patterns) {
        let cursor = "0";
        do {
            const [next, keys] = await redis.scan(cursor, "MATCH",
                `${escapeMatchPattern(prefix)}${pattern}`, "COUNT", scanCount);
            cursor = String(next);
            const unprefixed = keys.map(key => (prefix && key.startsWith(prefix)
                ? key.slice(prefix.length)
                : key));
            if (unprefixed.length > 0) {
                await redis.unlink(...unprefixed);
                found += unprefixed.length;
            }
        } while (cursor !== "0");
    }
    return found;
}
