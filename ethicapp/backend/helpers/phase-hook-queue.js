/**
 * The order of a session's after-commit work (epic #1414, #1417, #1430): what
 * a phase start (helpers/phase-start-helper.js), a phase restart
 * (helpers/phase-restart-helper.js, the structural correction's restart
 * included) and a finish (helpers/activity-finish-helper.js) do once their
 * change is committed runs in the order in which they committed.
 *
 * Two queues by session keep that order:
 *
 * - the hook queue (enqueuePhaseHooks()): each batch of phase hooks runs once
 *   the session's previous batch has settled. Without it, a "next phase" right
 *   after a restart could interleave with the restart's hooks: the start's
 *   `phase-ended` for the restarted phase could run while the restart's
 *   `phase-started` opens that phase's room jobs, and room jobs are closed by
 *   phase id only (external-services `closeRoomJobsForHook`) while Polyadic
 *   closes the rooms it holds by session and phase;
 * - the notice queue (enqueuePhaseNotices()): the students' cache
 *   invalidation and the socket events (`onPhaseTransition`, `onPhaseClock`,
 *   `onEndSession`) of each change, in the same order, so that students never
 *   get a restart's event after the next phase's. It is separate from the
 *   hook queue so that a socket event never waits for an AI service.
 *
 * A caller reserves its place in both queues right after its COMMIT, before
 * any other await (wave 4 contract 20): the place is taken when the enqueue
 * function is called, not when the batch runs. Batches of different sessions
 * run concurrently.
 *
 * The queues live in this process only. An installation runs one ethicapp
 * process today (Socket.IO has no Redis adapter either); a second process
 * would not see another one's queue.
 */

// Batches by session, each run after the session's previous one settled.
function createSessionQueue() {
    const tails = new Map();

    function enqueue(sessionId, run) {
        const key = String(Number(sessionId));
        const previous = tails.get(key) ?? Promise.resolve();
        const batch = previous
            .then(() => run())
            .then(() => undefined, () => undefined);
        tails.set(key, batch);
        batch.then(() => {
            if (tails.get(key) === batch) {
                tails.delete(key);
            }
        });
        return batch;
    }

    return { enqueue, sessionKeys: () => [...tails.keys()] };
}

/**
 * The hook and notice queues of a process.
 *
 * Each enqueue function runs `run` once the session's previous batch in that
 * queue settled. The returned promise settles when `run` settles, and never
 * rejects: a batch that throws neither breaks the queue nor reaches the
 * caller, whose change is already committed. Callers log their own failures,
 * or get them back through runInSessionQueue().
 *
 * @returns {{ enqueuePhaseHooks: (sessionId: number|string,
 *     run: () => Promise<unknown>) => Promise<void>,
 *     enqueuePhaseNotices: (sessionId: number|string,
 *     run: () => Promise<unknown>) => Promise<void>,
 *     pendingSessions: () => number }}
 */
export function createPhaseHookQueue() {
    const hooks = createSessionQueue();
    const notices = createSessionQueue();

    return {
        enqueuePhaseHooks:   hooks.enqueue,
        enqueuePhaseNotices: notices.enqueue,
        // Sessions with a batch pending in either queue.
        pendingSessions:     () => new Set([...hooks.sessionKeys(), ...notices.sessionKeys()]).size,
    };
}

/**
 * Runs `work` through `enqueue` (one of the queues above) and settles as
 * `work` does: with its value, or rejecting with its error. The place in the
 * queue is taken when this is called.
 *
 * @template T
 * @param {(sessionId: number|string, run: () => Promise<unknown>) => Promise<void>} enqueue
 * @param {number|string} sessionId
 * @param {() => Promise<T>|T} work
 * @returns {Promise<T>}
 */
export function runInSessionQueue(enqueue, sessionId, work) {
    let settled = null;
    return enqueue(sessionId, async () => {
        try {
            settled = { value: await work() };
        } catch (error) {
            settled = { error };
        }
    }).then(() => {
        if (settled === null) {
            throw new Error(`The queued work of session ${sessionId} did not run.`);
        }
        if (Object.hasOwn(settled, "error")) {
            throw settled.error;
        }
        return settled.value;
    });
}

const defaultPhaseHookQueue = createPhaseHookQueue();

/** The process's hook queue, which phase start, restart and finish share. */
export const enqueuePhaseHooks = defaultPhaseHookQueue.enqueuePhaseHooks;

/** The process's notice queue, which phase start, restart and finish share. */
export const enqueuePhaseNotices = defaultPhaseHookQueue.enqueuePhaseNotices;

export default defaultPhaseHookQueue;
