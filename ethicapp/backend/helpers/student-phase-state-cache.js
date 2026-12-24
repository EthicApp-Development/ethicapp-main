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
// name the phase's number or id no longer change by themselves. Every cached
// part that holds item instances or responses (the tasks, the responses, the
// group members' responses, a group's previous responses and a phase's
// tasks) is therefore keyed by a per-session content generation too (#1430,
// wave 4 contract 22). Restarting a phase, and correcting its items, replace
// the generation (invalidatePhaseContentCachesWith()), so every entry of the
// old one is no longer read and expires with its TTL. The groups are kept,
// as a restart keeps them.
//
// The generation is read before the database, and the entry is written
// under the generation read. A request that read the database before a
// restart committed, and writes after the restart replaced the generation,
// writes under the old one, which no reader asks for any more; a SCAN
// deletion could not stop such a late write.
//
// The generation key carries a TTL, STUDENT_PHASE_CONTENT_GENERATION_TTL_SECONDS,
// longer than any entry keyed by it. When it is missing (it expired, was
// evicted, or the session never had one), a reader stores a new random
// generation, so no entry written before can match it. The content entries
// keep their own TTL, so a replaced generation leaves nothing behind for
// good. The cache client is db/redis.js's.

import { randomBytes } from "node:crypto";
import { studentActivityDescriptorCacheKey } from "./student-activity-descriptor.js";

export const STUDENT_ACTIVITY_PHASES_TTL_SECONDS = 300;
export const STUDENT_ACTIVITY_GROUPS_TTL_SECONDS = 3600;

// How long the parts keyed by the content generation are kept.
export const STUDENT_PHASE_CONTENT_TTL_SECONDS = 300;

// How long a generation is kept after it was stored: longer than any entry
// keyed by it (STUDENT_PHASE_CONTENT_TTL_SECONDS).
export const STUDENT_PHASE_CONTENT_GENERATION_TTL_SECONDS = 3600;

// Phase numbers in a key: sorted, whatever their order and type.
function phaseNumbersKey(phaseNumbers) {
    return (Array.isArray(phaseNumbers) ? phaseNumbers : [])
        .map(Number)
        .sort((a, b) => a - b)
        .join(",");
}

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
    return `session:${Number(sessionId)}:user:${Number(userId)}:groups:`
        + phaseNumbersKey(phaseNumbers);
}

/** Drops the descriptor and the phase list of a session, in one call. */
export async function invalidatePhaseStartCachesWith(redis, sessionId) {
    await redis.del(
        studentActivityDescriptorCacheKey(sessionId),
        studentActivityPhasesCacheKey(sessionId),
    );
}

/** The key of a session's content generation. */
export function studentPhaseContentGenerationKey(sessionId) {
    return `session:${Number(sessionId)}:content_generation`;
}

function newGeneration() {
    return randomBytes(9).toString("base64url");
}

/**
 * The session's content generation, to key the cached parts that hold item
 * instances or responses. A session without one gets a new one, stored with
 * its TTL unless another request stored one first.
 *
 * @param {{ get: Function, set: Function }} redis
 * @param {number|string} sessionId
 * @returns {Promise<string>}
 */
export async function readPhaseContentGenerationWith(redis, sessionId) {
    const key = studentPhaseContentGenerationKey(sessionId);
    const current = await redis.get(key);
    if (current) {
        return current;
    }
    const generation = newGeneration();
    const stored = await redis.set(key, generation, "EX",
        STUDENT_PHASE_CONTENT_GENERATION_TTL_SECONDS, "NX");
    if (stored === "OK") {
        return generation;
    }
    return (await redis.get(key)) ?? generation;
}

/**
 * Replaces the session's content generation with a new one, with its TTL.
 *
 * @param {{ set: Function }} redis
 * @param {number|string} sessionId
 * @returns {Promise<void>}
 */
export async function bumpPhaseContentGenerationWith(redis, sessionId) {
    await redis.set(studentPhaseContentGenerationKey(sessionId), newGeneration(), "EX",
        STUDENT_PHASE_CONTENT_GENERATION_TTL_SECONDS);
}

/** The tasks of the listed phases (getCachedStudentActivityTasks()). */
export function studentActivityTasksCacheKey(sessionId, generation, phaseNumbers) {
    return `tasks:${Number(sessionId)}:g:${generation}:phases:${phaseNumbersKey(phaseNumbers)}:v3`;
}

/** A student's responses in the listed phases (getCachedStudentActivityResponses()). */
export function studentActivityResponsesCacheKey(sessionId, generation, userId, phaseNumbers) {
    return `responses:${Number(sessionId)}:g:${generation}:${Number(userId)}:`
        + `${phaseNumbersKey(phaseNumbers)}:v3`;
}

/** The responses of a student's group members (getCachedStudentActivityPeerResponses()). */
export function studentActivityPeerResponsesCacheKey(sessionId, generation, userId) {
    return `session:${Number(sessionId)}:user:${Number(userId)}:peer_responses:g:${generation}:v3`;
}

/**
 * The tasks of one phase (getCachedPhaseTasks(), read by
 * current_phase_state), under its session's generation.
 */
export function studentPhaseTasksCacheKey(generation, phaseId) {
    return `phase:${Number(phaseId)}:tasks:g:${generation}:v3`;
}

/**
 * A group's answers in phase `phaseId` to the listed earlier phases
 * (getCachedPreviousGroupResponses(), with the items they answered), under
 * the phase's session's generation.
 */
export function studentPreviousGroupResponsesCacheKey(generation, phaseId, groupId, phaseNumbers) {
    return `phase:${Number(phaseId)}:group:${Number(groupId)}:previous_group_responses:`
        + `g:${generation}:v3:${phaseNumbersKey(phaseNumbers)}`;
}

/**
 * Drops what a phase start drops (invalidatePhaseStartCachesWith()) and
 * replaces the session's content generation, so that no cached part of the
 * session that holds item instances or responses is read any more, those
 * written late included (#1430). One DEL and one SET, whatever the number of
 * cached entries.
 *
 * The generation covers every phase of the session, so no phase is named.
 *
 * @param {{ del: Function, set: Function }} redis
 * @param {number|string} sessionId
 * @returns {Promise<void>}
 */
export async function invalidatePhaseContentCachesWith(redis, sessionId) {
    await bumpPhaseContentGenerationWith(redis, sessionId);
    await invalidatePhaseStartCachesWith(redis, sessionId);
}
