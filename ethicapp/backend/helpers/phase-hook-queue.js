/**
 * The order of a session's phase hooks (epic #1414, #1417): each batch of
 * phase hooks that a phase start (helpers/phase-start-helper.js) or a phase
 * restart (helpers/phase-restart-helper.js) dispatches after its commit runs
 * once the session's previous batch has settled.
 *
 * Without it, a "next phase" right after a restart could interleave with the
 * restart's hooks: the start's `phase-ended` for the restarted phase could run
 * while the restart's `phase-started` opens that phase's room jobs, and room
 * jobs are closed by phase id only (external-services `closeRoomJobsForHook`)
 * while Polyadic closes the rooms it holds by session and phase. Batches of
 * different sessions run concurrently.
 *
 * The queue lives in this process only. An installation runs one ethicapp
 * process today (Socket.IO has no Redis adapter either); a second process
 * would not see another one's queue.
 */

/**
 * A queue of hook batches by session.
 *
 * @returns {{ enqueuePhaseHooks: (sessionId: number|string,
 *     run: () => Promise<unknown>) => Promise<void>, pendingSessions: () => number }}
 */
export function createPhaseHookQueue() {
    const tails = new Map();

    /**
     * Runs `run` once the session's previous batch settled. The returned
     * promise settles when `run` settles, and never rejects: a batch that
     * throws neither breaks the queue nor reaches the caller, whose change is
     * already committed. Callers log their own failures.
     */
    function enqueuePhaseHooks(sessionId, run) {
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

    return { enqueuePhaseHooks, pendingSessions: () => tails.size };
}

const defaultPhaseHookQueue = createPhaseHookQueue();

/** The process's queue, which phase start and phase restart share. */
export const enqueuePhaseHooks = defaultPhaseHookQueue.enqueuePhaseHooks;

export default defaultPhaseHookQueue;
