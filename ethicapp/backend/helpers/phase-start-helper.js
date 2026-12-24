/**
 * Starting an activity's next phase (#906), its first phase included, in one
 * transaction on a dedicated client:
 *
 * 1. the teacher's account row is locked FOR SHARE while it is not
 *    anonymized, then the session FOR UPDATE, in the order of
 *    teacher-activity-writes.js, so that forgetting the teacher (#877) and
 *    starting a phase cannot deadlock, and a start waiting for a forgetting
 *    writes nothing once it commits;
 * 2. the session must be the teacher's, not finished, and at phase
 *    `expectedPhaseNumber` (0 before the first phase); a second request for
 *    the same phase waits for the first and then finds the session moved on;
 * 3. a start by the deadline runner (`trigger: "deadline"`, #1110) goes on
 *    only when the activity's time mode is hard and the current phase's
 *    deadline has passed and was not yet handled, which it marks handled;
 * 4. the phase after the current one is read from the activity's design
 *    snapshot (#1368, helpers/activity-design.js), not from the request, and
 *    it must be one that can run: a phase with no mode, an unknown grouping or
 *    an item whose type the item type registry does not make available
 *    (#1371) is refused, and so is a phase whose services require a case input
 *    (#1220) that the case's analyses do not provide, telling the teacher what
 *    is missing;
 * 5. a start by the teacher marks the current phase's deadline, if it has
 *    one, as handled, so that the runner never acts on it;
 * 6. phases numbered above the current one, left by a start that failed
 *    halfway before this transaction existed, are removed with their items
 *    and groups; their item instances and chat rooms go with them, through
 *    the cascades of V56;
 * 7. the phase, its item instances (helpers/phase-items-helper.js) and, for
 *    a team phase, its groups and one chat room per group
 *    (helpers/phase-chat-rooms.js) are inserted; the phase records its start,
 *    what started it and, in an activity with a time mode, its duration and
 *    deadline (epic #1105), all from the database's clock;
 * 8. the session moves to the new phase (TRANSITION_SESSION_SQL).
 *
 * Any failure rolls all of it back. Only after the commit are the students'
 * cached descriptor dropped, the students and the teacher notified (the
 * phase transition and the new clock, #1111) and the phase hooks dispatched,
 * as the old phase transition endpoint did. Their failures are logged and
 * never undo the phase. Right after the commit, before any other await, the
 * start takes its place in the session's notice and hook queues
 * (helpers/phase-hook-queue.js, #1430), so that its events and hooks follow
 * those of a restart or a start that committed before it.
 *
 * Times come from the database's now(), the start of the transaction, so a
 * phase's start, its deadline and the handling of the deadline it leaves
 * share one instant, and no Node clock is involved.
 *
 * Restarting the phase in progress (helpers/phase-restart-helper.js, epic
 * #1414) reuses the locks, the design's phase check, the materialization of
 * items and the notifications defined here.
 */
import * as config from "../config/database.config.js";
import * as rpg2 from "../db/rest-pg-2.js";
import { getStatusCode } from "../../common/modules/session-status.js";
import defaultPhaseClockNotifier from "./phase-clock-notifier.js";
import { dispatchPhaseHook as defaultDispatchPhaseHook } from "./external-service-dispatch.js";
import { shouldDispatchActivityStarted } from "./activity-lifecycle-helper.js";
import { TRANSITION_SESSION_SQL } from "./teacher-activity-writes.js";
import {
    insertItemInstances,
    tryMaterializePhaseItems,
    unavailableItemTypeProblem,
} from "./phase-items-helper.js";
import { openChatRooms } from "./phase-chat-rooms.js";
import {
    enqueuePhaseHooks as defaultEnqueuePhaseHooks,
    enqueuePhaseNotices as defaultEnqueuePhaseNotices,
} from "./phase-hook-queue.js";
import { groupingAlgorithms, insertGroups } from "./groups-helper.js";
import { isValidPhaseDuration } from "./phase-duration.js";
import { phaseExternalServices } from "./phase-external-services.js";
import { activityDesignDocumentSql } from "./activity-design.js";
import externalServicesRegistry from "../services/external-services.service.js";
import { checkCaseInputsWithRegistry } from "../services/case-input-validation.service.js";
import { getItemTypeRegistry } from "../services/item-types/index.js";

const IN_PROGRESS = getStatusCode("in_progress");
const FINISHED = getStatusCode("finished");

// What starts a phase: the teacher's request, or the deadline runner (#1113)
// once the current phase's deadline passed in a hard-mode activity.
export const PHASE_START_TRIGGERS = Object.freeze(["teacher", "deadline"]);

// The time modes (sessions.time_mode, V45) in which a phase with a duration
// gets a deadline. 'none' gives no phase a clock.
const TIMED_MODES = new Set(["soft", "hard"]);

// $1 teacher id. No row when the account is anonymized.
export const LOCK_TEACHER_SQL = `
    SELECT id
    FROM users
    WHERE id = $1
      AND anonymized_at IS NULL
    FOR SHARE
`;

// $1 session id. Without joins, so that a request that waited for the lock
// reads the session as the other transaction left it.
export const LOCK_SESSION_SQL = `
    SELECT id, creator, status, current_stage, time_mode
    FROM sessions
    WHERE id = $1
    FOR UPDATE
`;

// $1 phase id.
export const PHASE_NUMBER_SQL = `
    SELECT number
    FROM stages
    WHERE id = $1
`;

// $1 session id. The design of the activity launched in the session (its
// snapshot, #1368, read through helpers/activity-design.js's rule), and the
// design's case, a column of its row. A session has at most one activity
// (V57).
export const ACTIVITY_DESIGN_SQL = `
    SELECT ${activityDesignDocumentSql("a")} AS design, d.case_id
    FROM activity AS a
    INNER JOIN designs AS d
        ON a.design = d.id
    WHERE a.session = $1
`;

// $1 session id, $2 number of its current phase. Phases never started.
export const LEFTOVER_PHASES_SQL = `
    SELECT id
    FROM stages
    WHERE sesid = $1
      AND number > $2
    ORDER BY id
`;

// $1 phase ids, in this order. Item instances and chat rooms cascade from
// stages (V56), and rooms also from teams.
export const DELETE_LEFTOVER_PHASES_SQL = [
    `DELETE FROM teamusers AS tu
     USING teams AS t
     WHERE tu.tmid = t.id
       AND t.stageid = ANY($1::integer[])`,
    "DELETE FROM teams WHERE stageid = ANY($1::integer[])",
    "DELETE FROM stages WHERE id = ANY($1::integer[])",
];

// $1 phase id. A deadline runner's start: marks the current phase's deadline
// handled when it has passed and was not handled yet. No row otherwise. A
// concurrent "+1 min" that moved ends_at is seen, since PostgreSQL checks the
// conditions again on the row's latest version.
export const CLAIM_DUE_DEADLINE_SQL = `
    UPDATE stages
    SET deadline_handled_at = now()
    WHERE id = $1
      AND ends_at <= now()
      AND deadline_handled_at IS NULL
    RETURNING id
`;

// $1 phase id. A teacher's start: the deadline of the phase it leaves, if it
// has one, is handled, so the deadline runner never acts on it.
export const MARK_DEADLINE_HANDLED_SQL = `
    UPDATE stages
    SET deadline_handled_at = now()
    WHERE id = $1
      AND ends_at IS NOT NULL
      AND deadline_handled_at IS NULL
`;

// $1 number, $2 type (the phase's mode), $3 anon, $4 chat, $5 session id,
// $6 prev_ans, $7 grouping, $8 start_trigger, $9 duration_seconds, or null
// for a phase without a deadline. started_at and ends_at come from the
// database's clock. `question`, a v1 ranking phase's text, is left null: a v2
// item carries its own text.
export const INSERT_PHASE_SQL = `
    INSERT INTO stages (
        number, type, anon, chat, sesid, prev_ans, grouping,
        started_at, start_trigger, duration_seconds, ends_at
    )
    VALUES (
        $1, $2, $3, $4, $5, $6, $7,
        now(), $8, $9, now() + $9::integer * interval '1 second'
    )
    RETURNING id
`;

/**
 * The numbers (from 1, as `stages.number`) of the earlier phases whose
 * responses phase `phaseIndex` shows: its `prevPhasesResponse`, which holds
 * phase keys in a v2 design, resolved against the design's phases, in the
 * design's order. A key of no earlier phase, which design validation refuses,
 * is left out.
 *
 * `stages.prev_ans` keeps phase numbers, as before v2, so that the readers of
 * previous responses, which take phase numbers, need no change (#1372).
 *
 * @param {Object[]} phases The design's phases.
 * @param {number} phaseIndex The phase's index in `phases`, from 0.
 * @returns {number[]}
 */
export function previousPhaseNumbers(phases, phaseIndex) {
    const keys = phases[phaseIndex]?.prevPhasesResponse;
    if (!Array.isArray(keys)) {
        return [];
    }
    const wanted = new Set(keys);
    return phases.slice(0, phaseIndex)
        .map((phase, index) => (wanted.has(phase?.key) ? index + 1 : null))
        .filter(number => number !== null);
}

/**
 * The `stages` columns of phase `phaseIndex` of a v2 design, as the dashboard
 * used to send them: the mode as the type, the numbers of the previous phases
 * whose answers are shown as JSON (previousPhaseNumbers), and
 * `size:algorithm` as the grouping of a team phase.
 *
 * `durationSeconds` is the phase's `durationMinutes` (#1107) in seconds when
 * the activity has a time mode (`soft` or `hard`), and null otherwise: for
 * `none`, for a phase without a duration, and for a duration that is not a
 * valid one, which saving a design refuses (helpers/design-validation.js): such
 * a phase runs untimed rather than failing to start.
 *
 * @param {Object[]} phases The design's phases.
 * @param {number} phaseIndex The phase's index in `phases`, from 0.
 * @param {string} [timeMode] The session's `time_mode`.
 */
export function phaseColumns(phases, phaseIndex, timeMode = "none") {
    const phase = phases[phaseIndex];
    const timed = TIMED_MODES.has(timeMode) && isValidPhaseDuration(phase.durationMinutes);
    const grouping = phase.mode === "team"
        ? `${phase.stdntAmount}:${phase.grouping_algorithm}`
        : null;
    return {
        type:            phase.mode,
        anon:            phase.anonymous || false,
        chat:            phase.chat || false,
        prevAns:         JSON.stringify(previousPhaseNumbers(phases, phaseIndex)),
        grouping,
        durationSeconds: timed ? phase.durationMinutes * 60 : null,
    };
}

/**
 * Why the design's phase cannot be started, or null when it can: a phase of
 * an `ethicapp-design/v2` document needs a mode and its items, each of a type
 * the item type registry makes available, and a team phase a known grouping.
 *
 * @param {Object} phase
 * @param {{ isAvailable: (type: unknown) => boolean }} [registry]
 * @returns {string|null}
 */
export function phaseDesignProblem(phase, registry = getItemTypeRegistry()) {
    if (!phase || typeof phase !== "object" || typeof phase.mode !== "string" || !phase.mode) {
        return "The design's phase has no mode.";
    }
    if (!Array.isArray(phase.items)) {
        return "The design's phase has no items.";
    }
    const unavailable = unavailableItemTypeProblem(phase, registry);
    if (unavailable) {
        return unavailable;
    }
    if (phase.mode !== "team") {
        return null;
    }
    if (!Object.hasOwn(groupingAlgorithms, phase.grouping_algorithm)) {
        return `Unsupported grouping algorithm: ${phase.grouping_algorithm}`;
    }
    const groupSize = Number(phase.stdntAmount);
    const validSize = Number.isSafeInteger(groupSize) && groupSize > 0;
    if (phase.grouping_algorithm === "random" && !validSize) {
        return "The design's team phase has no valid group size.";
    }
    return null;
}

/**
 * The case inputs that the services of the design's phase `phaseIndex`
 * require and the case's analyses do not provide (#1220), under the AI
 * service policy version the session is pinned to, as its hooks follow it.
 * A phase without services reads nothing.
 *
 * @param {{ design: Object, caseId: number|null, phaseIndex: number,
 *     sessionId: number }} request
 * @param {Object} [dependencies] - For tests: `registry` and `deps`
 *     (services/case-input-validation.service.js).
 * @returns {Promise<{ missing: Object[] }>} See
 *     services/case-input-validation.service.js.
 */
export async function checkPhaseCaseInputs(
    { design, caseId, phaseIndex, sessionId },
    { registry = externalServicesRegistry, deps = {} } = {}
) {
    const phase = Array.isArray(design?.phases) ? design.phases[phaseIndex] : null;
    if (phaseExternalServices(phase).enabledServiceIds.length === 0) {
        return { inputs: [], missing: [], unchecked: [] };
    }
    await registry.initialize();
    return checkCaseInputsWithRegistry({
        design,
        caseId,
        phaseIndexes:  [phaseIndex],
        registry,
        policyVersion: await registry.getSessionPolicyVersion(sessionId),
        deps,
    });
}

/**
 * Checks out a `pg` client of the application's pool, for a transaction.
 * The phase restart (helpers/phase-restart-helper.js) uses it too.
 *
 * @returns {Promise<{ query: Function, release: Function }>}
 */
export async function connectTransactionClient() {
    const db = await rpg2.getDBInstance(config.dbconnString);
    return db.connect();
}

/**
 * Dispatches one phase hook and logs its failure, which never reaches the
 * caller: the change the hook reports is already committed.
 *
 * @param {(hookName: string, context: Object) => Promise<unknown>} dispatchPhaseHook
 * @param {{ error: Function }} logger
 * @param {string} hookName
 * @param {Object} context
 * @returns {Promise<void>}
 */
export async function dispatchHookLoggingErrors(dispatchPhaseHook, logger, hookName, context) {
    try {
        await dispatchPhaseHook(hookName, context);
    } catch (error) {
        logger.error(`[external-services] Error dispatching ${hookName} hook.`, error);
    }
}

// Loaded on first use: the student state module opens a Redis connection
// when it is imported, which tests importing this module avoid.
async function defaultInvalidateStudentPhaseState(sessionId) {
    const studentState = await import("./student-activity-state-helper.js");
    await studentState.invalidateCachedStudentPhaseState(sessionId);
}

/**
 * Tells the students and the teacher that a phase started, or restarted
 * (helpers/phase-clock-notifier.js).
 *
 * @param {number} sessionId
 * @param {{ phaseId: number, phaseNumber: number,
 *     reason: "teacher" | "deadline" | "restart" }} transition
 */
export function notifyPhaseStartedToClients(sessionId, transition) {
    return defaultPhaseClockNotifier.phaseStarted(sessionId, transition);
}

/**
 * @param {Object} [dependencies]
 * @param {() => Promise<{ query: Function, release: Function }>} [dependencies.connect]
 *        Checks out a `pg` client for the transaction.
 * @param {(sessionId: number) => Promise<void>} [dependencies.invalidateStudentPhaseState]
 *        Drops the cached descriptor and phase list of the students
 *        (helpers/student-phase-state-cache.js, #1176).
 * @param {(sessionId: number, transition: { phaseId: number, phaseNumber: number,
 *         reason: "teacher" | "deadline" }) => Promise<void>} [dependencies.notifyPhaseStarted]
 *        Tells the students and the teacher (helpers/phase-clock-notifier.js).
 * @param {(hookName: string, context: Object) => Promise<unknown>} [dependencies.dispatchPhaseHook]
 * @param {(request: { design: Object, caseId: number|null, phaseIndex: number,
 *         sessionId: number }) => Promise<{ missing: Object[] }>} [dependencies.checkCaseInputs]
 *        The case inputs the phase's services require and the case does not
 *        provide (#1220); checkPhaseCaseInputs() by default.
 * @param {() => number} [dependencies.random] For the random grouping.
 * @param {{ warn: Function, error: Function }} [dependencies.logger]
 * @param {{ isAvailable: Function, materializeItem: Function }} [dependencies.itemTypes]
 *        The item type registry (services/item-types/); the default one,
 *        built on first use, when omitted.
 * @param {(sessionId: number, run: () => Promise<unknown>) => Promise<void>}
 *        [dependencies.enqueuePhaseHooks] Runs the session's hooks after its
 *        previous ones (helpers/phase-hook-queue.js); the process's queue,
 *        shared with phase restarts, by default.
 * @param {(sessionId: number, run: () => Promise<unknown>) => Promise<void>}
 *        [dependencies.enqueuePhaseNotices] Runs the session's cache
 *        invalidation and socket events after its previous ones
 *        (helpers/phase-hook-queue.js); the process's queue by default.
 */
export function createPhaseStarter({
    connect = connectTransactionClient,
    invalidateStudentPhaseState = defaultInvalidateStudentPhaseState,
    notifyPhaseStarted = notifyPhaseStartedToClients,
    dispatchPhaseHook = defaultDispatchPhaseHook,
    checkCaseInputs = checkPhaseCaseInputs,
    random = Math.random,
    logger = console,
    itemTypes = null,
    enqueuePhaseHooks = defaultEnqueuePhaseHooks,
    enqueuePhaseNotices = defaultEnqueuePhaseNotices,
} = {}) {
    const registry = () => itemTypes ?? getItemTypeRegistry();

    async function removeLeftoverPhases(client, sessionId, currentPhaseNumber) {
        const { rows } = await client.query(LEFTOVER_PHASES_SQL, [sessionId, currentPhaseNumber]);
        if (rows.length === 0) {
            return;
        }
        const ids = rows.map(row => Number(row.id));
        logger.warn(`[phase-start] Removing phases ${ids.join(", ")} of session ${sessionId}, `
            + "which were never started.");
        for (const sql of DELETE_LEFTOVER_PHASES_SQL) {
            await client.query(sql, [ids]);
        }
    }

    async function formGroups(client, { phase, phaseId, sessionId, currentPhaseNumber }) {
        const algorithm = groupingAlgorithms[phase.grouping_algorithm];
        const groups = await algorithm(client, {
            sessionId,
            groupSize: Number(phase.stdntAmount),
            currentPhaseNumber,
            random,
        });
        return insertGroups(client, { sessionId, phaseId, groups });
    }

    // The phase's item instances, or the reason they cannot be materialized.
    // Launch refused an incomplete design, so a refusal here means a snapshot
    // that no longer passes the registry.
    function materialize(phase) {
        return tryMaterializePhaseItems(phase, registry());
    }

    // Rolled back: nothing was written.
    const refuse = outcome => ({ outcome, commit: false });

    async function startInTransaction(client, {
        sessionId, teacherId, expectedPhaseNumber, trigger,
    }) {
        const teacher = await client.query(LOCK_TEACHER_SQL, [teacherId]);
        if (teacher.rows.length === 0) {
            return refuse({ status: "forbidden" });
        }

        const { rows: [session] } = await client.query(LOCK_SESSION_SQL, [sessionId]);
        if (!session) {
            return refuse({ status: "not_found" });
        }
        if (Number(session.creator) !== teacherId) {
            return refuse({ status: "forbidden" });
        }
        if (Number(session.status) === FINISHED) {
            return refuse({ status: "finished" });
        }

        const previousPhaseId = session.current_stage === null
            ? null
            : Number(session.current_stage);
        let currentPhaseNumber = 0;
        if (previousPhaseId !== null) {
            const { rows: [current] } = await client.query(PHASE_NUMBER_SQL, [previousPhaseId]);
            currentPhaseNumber = Number(current.number);
        }
        if (currentPhaseNumber !== expectedPhaseNumber) {
            return refuse({ status: "stale", currentPhaseNumber });
        }

        const byDeadline = trigger === "deadline";
        if (byDeadline) {
            if (session.time_mode !== "hard" || previousPhaseId === null) {
                return refuse({ status: "not_due", currentPhaseNumber });
            }
            const claim = await client.query(CLAIM_DUE_DEADLINE_SQL, [previousPhaseId]);
            if (claim.rows.length === 0) {
                return refuse({ status: "not_due", currentPhaseNumber });
            }
        }
        // Past this point a deadline runner's start has claimed the deadline,
        // which stays handled whatever comes next: a refusal below is final,
        // and only a thrown error undoes the claim, so the runner tries again.
        const settle = outcome => ({ outcome, commit: byDeadline });

        const { rows: [activity] } = await client.query(ACTIVITY_DESIGN_SQL, [sessionId]);
        if (!activity?.design) {
            return settle({ status: "not_launched" });
        }
        const design = activity.design;
        const phases = Array.isArray(design.phases) ? design.phases : [];
        if (currentPhaseNumber >= phases.length) {
            return settle({ status: "no_next_phase", currentPhaseNumber });
        }

        const phase = phases[currentPhaseNumber];
        const problem = phaseDesignProblem(phase, registry());
        if (problem) {
            return settle({ status: "invalid_design", problem });
        }
        const materialized = materialize(phase);
        if (materialized.problem) {
            return settle({ status: "invalid_design", problem: materialized.problem });
        }

        // A phase whose services cannot run without a case input the case's
        // analyses do not provide is not started (#1220).
        const { missing } = await checkCaseInputs({
            design,
            caseId:     activity.case_id ?? null,
            phaseIndex: currentPhaseNumber,
            sessionId,
        });
        if (missing.length > 0) {
            return settle({
                status:      "missing_case_inputs",
                phaseNumber: currentPhaseNumber + 1,
                missing,
            });
        }

        if (!byDeadline && previousPhaseId !== null) {
            await client.query(MARK_DEADLINE_HANDLED_SQL, [previousPhaseId]);
        }

        await removeLeftoverPhases(client, sessionId, currentPhaseNumber);

        const number = currentPhaseNumber + 1;
        const columns = phaseColumns(phases, currentPhaseNumber, session.time_mode);
        const { rows: [inserted] } = await client.query(INSERT_PHASE_SQL, [
            number,
            columns.type,
            columns.anon,
            columns.chat,
            sessionId,
            columns.prevAns,
            columns.grouping,
            trigger,
            columns.durationSeconds,
        ]);
        const phaseId = Number(inserted.id);

        await insertItemInstances(client, {
            sessionId,
            phaseId,
            instances: materialized.instances,
        });

        if (phase.mode === "team") {
            const groupIds = await formGroups(client, {
                phase, phaseId, sessionId, currentPhaseNumber,
            });
            await openChatRooms(client, { sessionId, phaseId, groupIds });
        }

        const moved = await client.query(TRANSITION_SESSION_SQL,
            [IN_PROGRESS, phaseId, sessionId, teacherId]);
        if (moved.rows.length !== 1) {
            throw new Error(`Session ${sessionId} could not be moved to phase ${phaseId}.`);
        }

        return {
            outcome: {
                status:         "started",
                phase:          { id: phaseId, number },
                trigger,
                previousPhaseId,
                previousStatus: session.status === null ? null : Number(session.status),
            },
            commit: true,
        };
    }

    function dispatchHook(hookName, context) {
        return dispatchHookLoggingErrors(dispatchPhaseHook, logger, hookName, context);
    }

    async function dispatchPhaseHooks(context, previousPhaseId, phaseId) {
        if (previousPhaseId && previousPhaseId !== phaseId) {
            await dispatchHook("phase-ended", { ...context, phaseId: previousPhaseId });
        }
        await dispatchHook("phase-started", { ...context, phaseId });
    }

    // What the old phase transition endpoint did after its update. The
    // descriptor and the phase list (#1176) are dropped before the students
    // are told to reload them; the teacher's dashboards are told too, and
    // both get the new clock (#1111).
    // Called right after the commit: both places in the session's queues are
    // taken before the first await (wave 4 contract 20, #1430), so the
    // events and the hooks follow those of a restart or a start that
    // committed before, and precede those of one that commits after.
    // The hooks are not awaited, as before: they call external services, and
    // the teacher's request does not wait for them. `hooks` settles once they
    // are dispatched, and never rejects.
    async function announce(sessionId, { phase, trigger, previousPhaseId, previousStatus }) {
        const told = enqueuePhaseNotices(sessionId, async () => {
            try {
                await invalidateStudentPhaseState(sessionId);
            } catch (error) {
                logger.error("[phase-start] Could not drop the cached student phase state of "
                    + `session ${sessionId}.`, error);
            }

            try {
                await notifyPhaseStarted(sessionId, {
                    phaseId:     phase.id,
                    phaseNumber: phase.number,
                    reason:      trigger,
                });
            } catch (error) {
                logger.error("[phase-start] Could not notify the students and the teacher of "
                    + `session ${sessionId}.`, error);
            }
        });

        // The hooks follow the start's own events, as before.
        const context = { sessionId, startedPhaseId: phase.id, endedPhaseId: previousPhaseId };
        const hooks = enqueuePhaseHooks(sessionId, async () => {
            await told;
            const dispatched = [dispatchPhaseHooks(context, previousPhaseId, phase.id)];
            // Only when the activity enters in_progress, with its first phase.
            if (shouldDispatchActivityStarted(previousStatus)) {
                dispatched.push(dispatchHook("activity-started",
                    { ...context, phaseId: phase.id }));
            }
            return Promise.all(dispatched);
        });

        await told;
        return { hooks };
    }

    /**
     * Resolves once the transaction ended and, for a started phase, the
     * students and the teacher were told; `hooks` settles when the phase hooks
     * are dispatched.
     *
     * `trigger` says who starts the phase, and is recorded as the new phase's
     * `start_trigger`:
     *
     * - `"teacher"` (the default, and always the route's): the teacher's
     *   request. Starting the next phase marks the current phase's deadline,
     *   if it has one, as handled.
     * - `"deadline"`: the deadline runner (#1113), on behalf of the session's
     *   creator (`teacherId`). The start goes on only when the activity's time
     *   mode is `hard` and the current phase's `ends_at` has passed, by the
     *   database's clock, with `deadline_handled_at` still null; otherwise the
     *   outcome is `not_due` and nothing is written. Once that holds, the
     *   current phase's deadline is marked handled and stays so whatever the
     *   outcome: `started`, and also `no_next_phase` (the last phase, which a
     *   deadline never finishes), `invalid_design` and `not_launched`, which
     *   no retry can change, and `missing_case_inputs`, which the teacher
     *   resolves and then starts the phase by hand. Only a thrown error rolls
     *   the mark back.
     *
     * Every other outcome writes nothing.
     *
     * @param {{ sessionId: number, teacherId: number, expectedPhaseNumber: number,
     *           trigger?: "teacher" | "deadline" }} request
     * @returns {Promise<
     *     { status: "started", phase: { id: number, number: number },
     *       trigger: "teacher" | "deadline", previousPhaseId: number|null,
     *       previousStatus: number|null, hooks: Promise<void> }
     *   | { status: "stale" | "no_next_phase" | "not_due", currentPhaseNumber: number }
     *   | { status: "invalid_design", problem: string }
     *   | { status: "missing_case_inputs", phaseNumber: number, missing: Object[] }
     *   | { status: "forbidden" | "not_found" | "finished" | "not_launched" }>}
     */
    async function startNextPhase({
        sessionId, teacherId, expectedPhaseNumber, trigger = "teacher",
    }) {
        if (!PHASE_START_TRIGGERS.includes(trigger)) {
            throw new TypeError(`Unknown phase start trigger: ${trigger}`);
        }
        const request = {
            sessionId:           Number(sessionId),
            teacherId:           Number(teacherId),
            expectedPhaseNumber: Number(expectedPhaseNumber),
            trigger,
        };

        const client = await connect();
        let result;
        try {
            await client.query("BEGIN");
            const { outcome, commit } = await startInTransaction(client, request);
            await client.query(commit ? "COMMIT" : "ROLLBACK");
            result = outcome;
        } catch (error) {
            await client.query("ROLLBACK").catch((rollbackError) => {
                logger.error("[phase-start] Error rolling back the start of a phase:",
                    rollbackError);
            });
            throw error;
        } finally {
            client.release();
        }

        if (result.status === "started") {
            const { hooks } = await announce(request.sessionId, result);
            return { ...result, hooks };
        }
        return result;
    }

    return { startNextPhase };
}

const defaultPhaseStarter = createPhaseStarter();

export default defaultPhaseStarter;
