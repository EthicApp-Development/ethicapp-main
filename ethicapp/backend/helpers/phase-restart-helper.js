/**
 * Restarting the phase in progress (epic #1414, #1417): the activity's
 * teacher starts its current phase again, with the same groups, and
 * participants answer it anew. Nothing is deleted.
 *
 * restartPhaseInTransaction() does the writes, in a transaction its caller
 * opened, with the session locked:
 *
 * 1. the session must be the teacher's, neither finished nor archived, and
 *    the phase must be its current phase;
 * 2. the phase's current item instances are superseded (`superseded_at`);
 * 3. new instances, at revision 1, are materialized from the phase of the
 *    activity's design snapshot, or from `correctedPhase` when a structural
 *    correction (sub-issue 06) passes one, through the item type registry
 *    (helpers/phase-items-helper.js), as phase start does;
 * 4. the phase's open chat rooms are closed and one new room is opened for
 *    each of its groups (helpers/phase-chat-rooms.js);
 * 5. the hook jobs (`kind = 'hook'`) of the superseded instances and closed
 *    rooms that are still `pending` or `dispatched` are `cancelled` (epic
 *    decision 6, wave 2 contract 2). Room jobs are closed by the
 *    `phase-ended` hook dispatched after the commit, as at a phase's end;
 * 6. the clock starts again: `started_at` is now, `ends_at` now plus the
 *    phase's `duration_seconds` when it has one, and `deadline_handled_at`
 *    null, so that the deadline runner handles the new deadline;
 * 7. the restart is logged in `phase_restarts` (V59), with its counts.
 *
 * Responses, messages and groups of the old run are left as they are: the
 * readers leave superseded instances and closed rooms out.
 *
 * createPhaseRestarter().restartPhase() is what the route calls: it opens the
 * transaction, locks the teacher's account and the session in the order phase
 * start does (helpers/phase-start-helper.js), restarts, commits and then
 * announces the restart:
 *
 * - drops the students' cached phase content
 *   (invalidateCachedStudentPhaseContent(), wave 2 contract 3);
 * - tells the students and the teacher with `onPhaseTransition`, `reason:
 *   "restart"`, followed by `onPhaseClock` (contract 4);
 * - dispatches `phase-ended` for the restarted run, then `phase-started` for
 *   the new one, both with the context `{ sessionId, phaseId, startedPhaseId,
 *   endedPhaseId, reason: "restart" }`, all three ids the phase's (epic
 *   decision 2, contract 1). The request does not wait for them, as at a
 *   phase start, but `phase-started` waits until `phase-ended` finished,
 *   and the pair waits for the session's previous hooks, those of a phase
 *   start or of an earlier restart, within this process
 *   (helpers/phase-hook-queue.js). `phase-started` is not dispatched when
 *   the session is finished by the time it runs: a finish that committed
 *   right after the restart already closed what it would open (#1430).
 *
 * The announcement takes its place in the session's notice and hook queues
 * right after the commit, before any other await (wave 4 contract 20,
 * #1430): the cache invalidation and the events, then the hooks, follow
 * those of a change that committed before and precede those of one that
 * commits after, such as the next phase's start or the activity's finish.
 *
 * A repeated restart is refused only when the request names the start it
 * restarts. restartPhaseInTransaction() refuses with `changed` when, under
 * the session's lock, the phase's `started_at` is no longer the expected
 * one: another restart committed in between. The client passes the start it
 * shows (`expectedStartedAt`), which the dashboard always does, so a second
 * request for the same run is refused however late it arrives. Without it,
 * `restartPhase()` reads `started_at` when the request arrives, before it
 * waits for the lock: two such requests give one restart only when the
 * second one read the start before the first one committed, and two
 * restarts otherwise.
 *
 * Lock order: the teacher's account FOR SHARE, then the session FOR UPDATE,
 * as phase start; every row of the phase (stage, instances, rooms, jobs) is
 * written only after the session's lock. The writes use the transaction's
 * now(), so `superseded_at`, `closed_at`, the jobs' `completed_at`, the
 * phase's new `started_at` and `restarted_at` are one instant, by which a
 * restart is matched to what it superseded.
 *
 * The case inputs that a phase start checks (#1220) are not checked again:
 * a restart keeps the phase's services, and the phase already started with
 * them.
 */
import {
    ACTIVITY_DESIGN_SQL,
    LOCK_TEACHER_SQL,
    connectTransactionClient,
    dispatchHookLoggingErrors,
    notifyPhaseStartedToClients,
    phaseDesignProblem,
} from "./phase-start-helper.js";
import { dispatchPhaseHook as defaultDispatchPhaseHook } from "./external-service-dispatch.js";
import {
    insertItemInstances,
    supersedeItemInstances,
    tryMaterializePhaseItems,
} from "./phase-items-helper.js";
import { reopenChatRooms } from "./phase-chat-rooms.js";
import {
    enqueuePhaseHooks as defaultEnqueuePhaseHooks,
    enqueuePhaseNotices as defaultEnqueuePhaseNotices,
} from "./phase-hook-queue.js";
import { getStatusCode } from "../../common/modules/session-status.js";
import { getItemTypeRegistry } from "../services/item-types/index.js";

const FINISHED = getStatusCode("finished");

// The reason the route stores, at most this many characters once trimmed.
export const RESTART_REASON_MAX_LENGTH = 500;

// $1 session id. Locks the session, or reads it again when the caller locked
// it already. Without joins, as phase start's LOCK_SESSION_SQL.
export const LOCK_RESTART_SESSION_SQL = `
    SELECT id, creator, status, archived, current_stage
    FROM sessions
    WHERE id = $1
    FOR UPDATE
`;

// $1 phase id, $2 session id. The phase when it is one of the session's.
// started_at is compared at the millisecond, the precision of the clock's
// times (helpers/phase-clock.js), and $3, the start the caller expects, is
// null when it expects none; $4 says whether there is an expectation.
export const RESTART_PHASE_SQL = `
    SELECT id,
           number,
           duration_seconds,
           started_at,
           (NOT $4::boolean
            OR date_trunc('milliseconds', started_at)
               IS NOT DISTINCT FROM $3::timestamptz) AS start_as_expected
    FROM stages
    WHERE id = $1
      AND sesid = $2
`;

// $1 phase id. The phase's start, read before the session's lock: see the
// module's comment on concurrent restarts.
export const PHASE_STARTED_AT_SQL = `
    SELECT to_char(date_trunc('milliseconds', started_at) AT TIME ZONE 'UTC',
                   'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS started_at
    FROM stages
    WHERE id = $1
`;

// $1 session id. Whether the session is finished, read when a restart's
// `phase-started` is about to run.
export const SESSION_FINISHED_SQL = `
    SELECT status = $2 AS finished
    FROM sessions
    WHERE id = $1
`;

// $1 superseded item instance ids, $2 closed chat room ids. The hook jobs of
// the old run that have not reached the service or not answered yet.
export const CANCEL_RESTARTED_JOBS_SQL = `
    UPDATE external_service_jobs
    SET status = 'cancelled',
        completed_at = now(),
        updated_at = now()
    WHERE kind = 'hook'
      AND status IN ('pending', 'dispatched')
      AND (item_instance_id = ANY($1::integer[])
           OR chat_room_id = ANY($2::integer[]))
    RETURNING id
`;

// $1 phase id. The clock starts again from the database's now(); a phase
// without a duration keeps no deadline.
export const RESET_PHASE_CLOCK_SQL = `
    UPDATE stages
    SET started_at = now(),
        ends_at = CASE
            WHEN duration_seconds IS NULL THEN NULL
            ELSE now() + duration_seconds * interval '1 second'
        END,
        deadline_handled_at = NULL
    WHERE id = $1
    RETURNING started_at, ends_at
`;

// $1 session id, $2 phase id, $3 teacher id, $4 reason, $5 structural
// correction, $6 superseded instances, $7 closed rooms, $8 cancelled jobs.
export const INSERT_PHASE_RESTART_SQL = `
    INSERT INTO phase_restarts (
        session_id, phase_id, restarted_by, reason, structural_correction,
        superseded_instances, closed_rooms, cancelled_jobs
    )
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
    RETURNING id, restarted_at
`;

/**
 * The teacher's reason for a restart, trimmed, or null when there is none;
 * undefined when it is not text or is longer than RESTART_REASON_MAX_LENGTH.
 *
 * @param {unknown} value
 * @returns {string|null|undefined}
 */
export function normalizeRestartReason(value) {
    if (value === undefined || value === null) {
        return null;
    }
    if (typeof value !== "string") {
        return undefined;
    }
    const reason = value.trim();
    if (reason.length > RESTART_REASON_MAX_LENGTH) {
        return undefined;
    }
    return reason === "" ? null : reason;
}

/**
 * Restarts phase `phaseId` of session `sessionId`, in the caller's
 * transaction, with the session already locked (wave 2 contract 5). See the
 * module's comment for what it writes. A refusal writes nothing, so the
 * caller may roll back or go on.
 *
 * @param {{ query: Function }} client In a transaction.
 * @param {Object} request
 * @param {number} request.sessionId
 * @param {number} request.phaseId
 * @param {number} request.userId The teacher who restarts; the session's
 *     creator.
 * @param {string|null} [request.reason] Stored as given.
 * @param {Object|null} [request.correctedPhase] A phase of an
 *     `ethicapp-design/v2` document that replaces the snapshot's phase for
 *     the new instances. The caller writes the snapshot.
 * @param {boolean} [request.structuralCorrection]
 * @param {string|Date|null} [request.expectedStartedAt] When given, the
 *     restart goes on only while the phase's `started_at` is this time, to
 *     the millisecond (null: the phase has no start).
 * @param {Object} [dependencies]
 * @param {{ isAvailable: Function, materializeItem: Function }} [dependencies.itemTypes]
 * @returns {Promise<
 *     { status: "restarted", sessionId: number,
 *       phase: { id: number, number: number },
 *       clock: { startedAt: Date, endsAt: Date|null },
 *       restart: { id: number, restartedAt: Date, structuralCorrection: boolean,
 *         supersededInstances: number, createdInstances: number,
 *         closedRooms: number, openedRooms: number, cancelledJobs: number,
 *         supersededInstanceIds: number[], closedRoomIds: number[] } }
 *   | { status: "not_found" | "phase_not_found" | "finished" | "archived"
 *       | "not_current" | "not_launched" }
 *   | { status: "changed", startedAt: Date|null }
 *   | { status: "invalid_design", problem: string }>}
 */
export async function restartPhaseInTransaction(client, {
    sessionId,
    phaseId,
    userId,
    reason = null,
    correctedPhase = null,
    structuralCorrection = false,
    expectedStartedAt = undefined,
}, { itemTypes = null } = {}) {
    const ids = {
        sessionId: Number(sessionId),
        phaseId:   Number(phaseId),
        userId:    Number(userId),
    };
    const registry = itemTypes ?? getItemTypeRegistry();

    const { rows: [session] } = await client.query(LOCK_RESTART_SESSION_SQL, [ids.sessionId]);
    if (!session || Number(session.creator) !== ids.userId) {
        return { status: "not_found" };
    }

    const hasExpectation = expectedStartedAt !== undefined;
    const expected = hasExpectation && expectedStartedAt !== null
        ? new Date(expectedStartedAt).toISOString()
        : null;
    const { rows: [phase] } = await client.query(RESTART_PHASE_SQL,
        [ids.phaseId, ids.sessionId, expected, hasExpectation]);
    if (!phase) {
        return { status: "phase_not_found" };
    }
    if (Number(session.status) === FINISHED) {
        return { status: "finished" };
    }
    if (session.archived === true) {
        return { status: "archived" };
    }
    if (session.current_stage === null || Number(session.current_stage) !== ids.phaseId) {
        return { status: "not_current" };
    }
    if (phase.start_as_expected !== true) {
        return { status: "changed", startedAt: phase.started_at ?? null };
    }

    const number = Number(phase.number);
    let designPhase = correctedPhase;
    if (!designPhase) {
        const { rows: [activity] } = await client.query(ACTIVITY_DESIGN_SQL, [ids.sessionId]);
        if (!activity?.design) {
            return { status: "not_launched" };
        }
        const phases = Array.isArray(activity.design.phases) ? activity.design.phases : [];
        designPhase = phases[number - 1] ?? null;
    }
    const problem = phaseDesignProblem(designPhase, registry);
    if (problem) {
        return { status: "invalid_design", problem };
    }
    const materialized = tryMaterializePhaseItems(designPhase, registry);
    if (materialized.problem) {
        return { status: "invalid_design", problem: materialized.problem };
    }

    const supersededInstanceIds = await supersedeItemInstances(client, ids.phaseId);
    const createdInstances = await insertItemInstances(client, {
        sessionId: ids.sessionId,
        phaseId:   ids.phaseId,
        instances: materialized.instances,
    });
    const { closedRoomIds, groupIds } = await reopenChatRooms(client, {
        sessionId: ids.sessionId,
        phaseId:   ids.phaseId,
    });
    const cancelled = await client.query(CANCEL_RESTARTED_JOBS_SQL,
        [supersededInstanceIds, closedRoomIds]);
    const { rows: [clock] } = await client.query(RESET_PHASE_CLOCK_SQL, [ids.phaseId]);

    const counts = {
        supersededInstances: supersededInstanceIds.length,
        closedRooms:         closedRoomIds.length,
        cancelledJobs:       cancelled.rows.length,
    };
    const { rows: [logged] } = await client.query(INSERT_PHASE_RESTART_SQL, [
        ids.sessionId,
        ids.phaseId,
        ids.userId,
        reason,
        structuralCorrection === true,
        counts.supersededInstances,
        counts.closedRooms,
        counts.cancelledJobs,
    ]);

    return {
        status:    "restarted",
        sessionId: ids.sessionId,
        phase:     { id: ids.phaseId, number },
        clock:     { startedAt: clock.started_at, endsAt: clock.ends_at ?? null },
        restart:   {
            id:                   Number(logged.id),
            restartedAt:          logged.restarted_at,
            structuralCorrection: structuralCorrection === true,
            ...counts,
            createdInstances,
            openedRooms:          groupIds.length,
            supersededInstanceIds,
            closedRoomIds,
        },
    };
}

// Whether the session is finished, on a client from `connect`.
async function readSessionFinished(connect, sessionId) {
    const client = await connect();
    try {
        const { rows: [row] } = await client.query(SESSION_FINISHED_SQL,
            [Number(sessionId), FINISHED]);
        return row?.finished === true;
    } finally {
        client.release();
    }
}

// Loaded on first use: the student state module opens a Redis connection
// when it is imported, which tests importing this module avoid.
async function defaultInvalidateStudentPhaseContent(sessionId, options) {
    const studentState = await import("./student-activity-state-helper.js");
    await studentState.invalidateCachedStudentPhaseContent(sessionId, options);
}

/**
 * The hook context of a restart (wave 2 contract 1): the restarted phase is
 * the one that ends and the one that starts.
 *
 * @param {number} sessionId
 * @param {number} phaseId
 */
export function restartHookContext(sessionId, phaseId) {
    return {
        sessionId,
        phaseId,
        startedPhaseId: phaseId,
        endedPhaseId:   phaseId,
        reason:         "restart",
    };
}

/**
 * @param {Object} [dependencies]
 * @param {() => Promise<{ query: Function, release: Function }>} [dependencies.connect]
 * @param {(sessionId: number, options: { phaseIds: number[] }) => Promise<void>}
 *        [dependencies.invalidateStudentPhaseContent] Drops the students'
 *        cached phase content (helpers/student-activity-state-helper.js).
 * @param {(sessionId: number, transition: { phaseId: number, phaseNumber: number,
 *         reason: "restart" }) => Promise<void>} [dependencies.notifyPhaseStarted]
 * @param {(hookName: string, context: Object) => Promise<unknown>} [dependencies.dispatchPhaseHook]
 * @param {{ error: Function }} [dependencies.logger]
 * @param {{ isAvailable: Function, materializeItem: Function }} [dependencies.itemTypes]
 * @param {(sessionId: number, run: () => Promise<unknown>) => Promise<void>}
 *        [dependencies.enqueuePhaseHooks] The process's queue of phase hooks
 *        by session (helpers/phase-hook-queue.js), shared with phase start
 *        and finish.
 * @param {(sessionId: number, run: () => Promise<unknown>) => Promise<void>}
 *        [dependencies.enqueuePhaseNotices] The process's queue of cache
 *        invalidations and socket events by session, shared likewise.
 * @param {(sessionId: number) => Promise<boolean>} [dependencies.isSessionFinished]
 *        Read before the restart's `phase-started` runs; by default, with
 *        a client from `connect`.
 */
export function createPhaseRestarter({
    connect = connectTransactionClient,
    invalidateStudentPhaseContent = defaultInvalidateStudentPhaseContent,
    notifyPhaseStarted = notifyPhaseStartedToClients,
    dispatchPhaseHook = defaultDispatchPhaseHook,
    logger = console,
    itemTypes = null,
    enqueuePhaseHooks = defaultEnqueuePhaseHooks,
    enqueuePhaseNotices = defaultEnqueuePhaseNotices,
    isSessionFinished = sessionId => readSessionFinished(connect, sessionId),
} = {}) {
    async function restartInTransaction(client, request) {
        const teacher = await client.query(LOCK_TEACHER_SQL, [request.userId]);
        if (teacher.rows.length === 0) {
            return { status: "not_found" };
        }
        return restartPhaseInTransaction(client, request, { itemTypes });
    }

    // `phase-ended` must finish before `phase-started` starts: the room jobs
    // are closed by phase id only, and Polyadic closes the rooms it holds by
    // session and phase, so a concurrent `phase-ended` would close the new
    // run's rooms. The pair runs after the session's previous hooks, those
    // of a phase start or of another restart (helpers/phase-hook-queue.js).
    // A finish whose commit reached this process first ran its hooks before
    // the pair; `phase-started` would then open rooms and room jobs that no
    // hook closes, so it is not dispatched for a finished session (#1430).
    // The pair also waits for `told`, the restart's own events.
    function dispatchRestartHooks(sessionId, phaseId, told) {
        const context = restartHookContext(sessionId, phaseId);
        return enqueuePhaseHooks(sessionId, async () => {
            await told;
            await dispatchHookLoggingErrors(dispatchPhaseHook, logger, "phase-ended", context);
            let finished;
            try {
                finished = await isSessionFinished(sessionId);
            } catch (error) {
                logger.error("[phase-restart] Could not read whether session "
                    + `${sessionId} is finished; phase-started is not dispatched.`, error);
                return;
            }
            if (finished) {
                logger.warn?.(`[phase-restart] Session ${sessionId} finished after the restart `
                    + `of phase ${phaseId}; phase-started is not dispatched.`);
                return;
            }
            await dispatchHookLoggingErrors(dispatchPhaseHook, logger, "phase-started", context);
        });
    }

    // Called right after the commit: both places in the session's queues
    // are taken before the first await (wave 4 contract 20, #1430). The
    // hooks are not awaited: they call external services, and the teacher's
    // request does not wait for them. `hooks` settles once both are
    // dispatched, in order, and never rejects. Exported as `announceRestart`
    // for the structural corrections that restart the phase in their own
    // transaction (helpers/activity-structural-corrections.js, #1420), which
    // call it right after their commit too.
    async function announce({ sessionId, phase }) {
        const told = enqueuePhaseNotices(sessionId, async () => {
            try {
                await invalidateStudentPhaseContent(sessionId, { phaseIds: [phase.id] });
            } catch (error) {
                logger.error("[phase-restart] Could not drop the cached student phase content of "
                    + `session ${sessionId}.`, error);
            }

            try {
                await notifyPhaseStarted(sessionId, {
                    phaseId:     phase.id,
                    phaseNumber: phase.number,
                    reason:      "restart",
                });
            } catch (error) {
                logger.error("[phase-restart] Could not notify the students and the teacher of "
                    + `session ${sessionId}.`, error);
            }
        });
        const hooks = dispatchRestartHooks(sessionId, phase.id, told);

        await told;
        return { hooks };
    }

    /**
     * Restarts phase `phaseId` of session `sessionId` for its teacher, in a
     * transaction of its own, and announces it once committed. Resolves once
     * the students and the teacher were told; `hooks` settles when the hooks
     * are dispatched. A refusal (any status but `restarted`) writes nothing.
     *
     * @param {{ sessionId: number, phaseId: number, teacherId: number,
     *     reason?: string|null, expectedStartedAt?: string|null }} request
     * @returns {Promise<Awaited<ReturnType<typeof restartPhaseInTransaction>>
     *     & { hooks?: Promise<void> }>}
     */
    async function restartPhase({
        sessionId, phaseId, teacherId, reason = null, expectedStartedAt,
    }) {
        const request = {
            sessionId: Number(sessionId),
            phaseId:   Number(phaseId),
            userId:    Number(teacherId),
            reason,
        };

        const client = await connect();
        let result;
        try {
            await client.query("BEGIN");
            // The start this request restarts, read before it may wait for
            // the session's lock behind another restart.
            if (expectedStartedAt === undefined) {
                const { rows: [current] } = await client.query(PHASE_STARTED_AT_SQL,
                    [request.phaseId]);
                request.expectedStartedAt = current?.started_at ?? null;
            } else {
                request.expectedStartedAt = expectedStartedAt;
            }
            result = await restartInTransaction(client, request);
            await client.query(result.status === "restarted" ? "COMMIT" : "ROLLBACK");
        } catch (error) {
            await client.query("ROLLBACK").catch((rollbackError) => {
                logger.error("[phase-restart] Error rolling back the restart of a phase:",
                    rollbackError);
            });
            throw error;
        } finally {
            client.release();
        }

        if (result.status === "restarted") {
            const { hooks } = await announce(result);
            return { ...result, hooks };
        }
        return result;
    }

    return { restartPhase, announceRestart: announce };
}

const defaultPhaseRestarter = createPhaseRestarter();

export default defaultPhaseRestarter;
