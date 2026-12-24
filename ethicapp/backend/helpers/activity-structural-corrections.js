/**
 * Structural corrections of a running activity (epic #1414, #1420, wave 3
 * contract 12): the activity's teacher replaces the items of one phase (adds,
 * removes, reorders them, or changes a scale or the justification rules).
 *
 * - In a phase not started yet, only the activity's design snapshot changes
 *   (helpers/activity-snapshot-writer.js). Once committed, the students'
 *   cached phase content is dropped and `onItemsCorrected` is sent with
 *   `phaseId: null`, as a text correction of such a phase sends it
 *   (helpers/activity-corrections-helper.js). The phase starts with the
 *   corrected items.
 * - In the phase in progress, the correction goes with a restart, which the
 *   request must confirm (`restart: true`; otherwise `restart_required`). One
 *   transaction writes the snapshot and restarts the phase from the corrected
 *   phase (restartPhaseInTransaction(), helpers/phase-restart-helper.js, with
 *   `structuralCorrection: true`). Once committed, it is announced as the
 *   restart route announces a restart: the students' cached phase content is
 *   dropped, `onPhaseTransition` with `reason: "restart"` and `onPhaseClock`
 *   are sent, and `phase-ended` then `phase-started` are dispatched with
 *   `reason: "restart"` through the session's hook queue. No
 *   `onItemsCorrected` is sent.
 * - A finished phase is refused.
 *
 * Before anything is written, in both cases:
 *
 * - the corrected phase is the snapshot phase with the request's items, and
 *   its services' context items without the keys of the items it no longer
 *   has (the services' context changes only when the teacher edits it);
 * - classifyPhaseChange() must not refuse it
 *   (services/activity-corrections/phase-corrections.js); a change of
 *   nothing writes nothing;
 * - the corrected snapshot must pass design validation without new errors,
 *   the phase must be one a phase start can run (phaseDesignProblem()) and
 *   its items must materialize through the item type registry;
 * - the case inputs the phase's services require must be ready
 *   (checkPhaseCaseInputs(), #1220), as at a phase start: a restart does not
 *   check them again.
 *
 * Locks, as every correction takes them (wave 2 contract 7): the teacher's
 * account FOR SHARE, the session FOR UPDATE, then the activity's row; the
 * restart then writes the phase's rows.
 *
 * After the commit, the correction goes to `afterCommit`, which carries it to
 * the library design when the request asked for it (`applyToDesign`,
 * helpers/design-correction-carry.js, contract 13).
 */
import * as config from "../config/database.config.js";
import * as rpg2 from "../db/rest-pg-2.js";
import { getItemTypeRegistry } from "../services/item-types/index.js";
import { classifyPhaseChange } from "../services/activity-corrections/phase-corrections.js";
import { isPlainObject } from "../services/item-types/correction-values.js";
import defaultCorrectionNotifier from "./activity-correction-notifier.js";
import {
    createCorrectionAnnouncer,
    emptyDesignCarry,
    inCorrectionTransaction,
    locateSnapshotPhase,
    lockCorrectionActivity,
    newSnapshotErrors,
    startedPhaseIdsOf,
} from "./activity-corrections-helper.js";
import { withSnapshotPhase, writeSnapshot } from "./activity-snapshot-writer.js";
import {
    checkPhaseCaseInputs,
    dispatchHookLoggingErrors,
    notifyPhaseStartedToClients,
    phaseDesignProblem,
} from "./phase-start-helper.js";
import { tryMaterializePhaseItems } from "./phase-items-helper.js";
import {
    restartHookContext,
    restartPhaseInTransaction,
} from "./phase-restart-helper.js";
import { dispatchPhaseHook as defaultDispatchPhaseHook } from "./external-service-dispatch.js";
import { enqueuePhaseHooks as defaultEnqueuePhaseHooks } from "./phase-hook-queue.js";

// $1 session id. The case of the design the activity was launched from, which
// the case-input check reads (#1220).
export const ACTIVITY_CASE_SQL = `
    SELECT d.case_id
    FROM activity AS a
    INNER JOIN designs AS d
        ON d.id = a.design
    WHERE a.session = $1
`;

/** The error code of a corrected phase that a phase start could not run. */
export const PHASE_DESIGN_PROBLEM_CODE = "phase-design-problem";

/**
 * The corrected phase: the snapshot phase with `items`, and its services'
 * context items restricted to the keys of those items. Pure.
 *
 * @param {Object} phase The snapshot phase.
 * @param {Object[]} items The whole corrected item list.
 * @returns {Object}
 */
export function correctedPhaseOf(phase, items) {
    const corrected = { ...phase, items: structuredClone(items) };
    const services = phase.externalServices;
    if (isPlainObject(services) && Array.isArray(services.contextItemKeys)) {
        const keys = new Set(items.map(item => item?.key));
        corrected.externalServices = {
            ...services,
            contextItemKeys: services.contextItemKeys.filter(key => keys.has(key)),
        };
    }
    return corrected;
}

async function defaultConnect() {
    const db = await rpg2.getDBInstance(config.dbconnString);
    return db.connect();
}

// Loaded on first use: the student state module opens a Redis connection
// when it is imported, which tests importing this module avoid.
async function defaultInvalidateStudentPhaseContent(sessionId, options) {
    const studentState = await import("./student-activity-state-helper.js");
    await studentState.invalidateCachedStudentPhaseContent(sessionId, options);
}

async function defaultAfterCommit(correction) {
    if (correction.applyToDesign !== true) {
        return undefined;
    }
    const { default: carrier } = await import("./design-correction-carry.js");
    return carrier.carryCorrection(correction);
}

function changeOf(change) {
    return {
        kind:          change.kind,
        changedFields: [...change.changedFields],
        items:         {
            added:     [...change.items.added],
            removed:   [...change.items.removed],
            reordered: change.items.reordered,
            changed:   change.items.changed.map(item => ({
                key:           item.key,
                kind:          item.kind,
                changedFields: [...item.changedFields],
            })),
        },
    };
}

/**
 * @param {Object} [dependencies]
 * @param {() => Promise<{ query: Function, release: Function }>} [dependencies.connect]
 * @param {(sessionId: number, scope: { phaseIds: number[] }) => Promise<void>}
 *        [dependencies.invalidateStudentPhaseContent] As the text corrections
 *        and the restart drop the students' cached phase content.
 * @param {(sessionId: number, correction: Object) => void}
 *        [dependencies.notifyItemsCorrected] `onItemsCorrected`, for a phase
 *        not started.
 * @param {(sessionId: number, transition: Object) => Promise<void>}
 *        [dependencies.notifyPhaseStarted] `onPhaseTransition` and
 *        `onPhaseClock`, for a restart.
 * @param {(hookName: string, context: Object) => Promise<unknown>}
 *        [dependencies.dispatchPhaseHook]
 * @param {(sessionId: number, run: () => Promise<unknown>) => Promise<void>}
 *        [dependencies.enqueuePhaseHooks] The process's queue of phase hooks
 *        (helpers/phase-hook-queue.js), shared with phase start and restart.
 * @param {(correction: Object) => Promise<Object|undefined>} [dependencies.afterCommit]
 *        As createActivityCorrector() takes it: the carry to the design.
 * @param {(request: Object) => Promise<{ missing: Object[] }>} [dependencies.checkCaseInputs]
 *        checkPhaseCaseInputs() by default.
 * @param {Function} [dependencies.restartInTransaction] restartPhaseInTransaction().
 * @param {Object} [dependencies.itemTypes] The item type registry.
 * @param {{ error: Function }} [dependencies.logger]
 */
export function createStructuralCorrector({
    connect = defaultConnect,
    invalidateStudentPhaseContent = defaultInvalidateStudentPhaseContent,
    notifyItemsCorrected = (sessionId, correction) =>
        defaultCorrectionNotifier.itemsCorrected(sessionId, correction),
    notifyPhaseStarted = notifyPhaseStartedToClients,
    dispatchPhaseHook = defaultDispatchPhaseHook,
    enqueuePhaseHooks = defaultEnqueuePhaseHooks,
    afterCommit = defaultAfterCommit,
    checkCaseInputs = checkPhaseCaseInputs,
    restartInTransaction = restartPhaseInTransaction,
    itemTypes = null,
    logger = console,
} = {}) {
    const registry = () => itemTypes ?? getItemTypeRegistry();
    const announcer = createCorrectionAnnouncer({
        invalidateStudentPhaseContent,
        notifyItemsCorrected,
        afterCommit,
        logger,
    });
    const refuse = outcome => ({ outcome, commit: false });

    // The restart's announcement, as the restart route makes it
    // (helpers/phase-restart-helper.js): caches, then the transition and the
    // clock, then the hooks, `phase-ended` before `phase-started`, after the
    // session's earlier hooks. The hooks are not awaited: `hooks` settles
    // once both are dispatched, and never rejects.
    async function announceRestart({ sessionId, phase }) {
        try {
            await invalidateStudentPhaseContent(sessionId, { phaseIds: [phase.id] });
        } catch (error) {
            logger.error("[activity-corrections] Could not drop the cached student phase "
                + `content of session ${sessionId}.`, error);
        }
        try {
            await notifyPhaseStarted(sessionId, {
                phaseId:     phase.id,
                phaseNumber: phase.number,
                reason:      "restart",
            });
        } catch (error) {
            logger.error("[activity-corrections] Could not notify the students and the teacher "
                + `of session ${sessionId}.`, error);
        }
        const context = restartHookContext(sessionId, phase.id);
        const hooks = enqueuePhaseHooks(sessionId, async () => {
            await dispatchHookLoggingErrors(dispatchPhaseHook, logger, "phase-ended", context);
            await dispatchHookLoggingErrors(dispatchPhaseHook, logger, "phase-started", context);
        });
        return { hooks };
    }

    // The checks of the corrected phase that need no write: a refusal, or
    // the corrected snapshot.
    async function checkCorrection(client, activity, located, items, sessionId) {
        const beforePhase = activity.design.phases[located.index];
        const afterPhase = correctedPhaseOf(beforePhase, items);
        const change = classifyPhaseChange(beforePhase, afterPhase, { registry: registry() });
        if (change.kind === "refused") {
            return { refusal: { status: "invalid", errors: change.refusals } };
        }
        if (change.kind === "none") {
            return { unchanged: true, change };
        }

        const design = withSnapshotPhase(activity.design, located.index, afterPhase);
        const errors = newSnapshotErrors(activity.design, design, registry());
        if (errors.length > 0) {
            return { refusal: { status: "invalid", errors } };
        }
        const problem = phaseDesignProblem(afterPhase, registry())
            ?? tryMaterializePhaseItems(afterPhase, registry()).problem
            ?? null;
        if (problem) {
            return {
                refusal: {
                    status: "invalid",
                    errors: [{ code: PHASE_DESIGN_PROBLEM_CODE, path: "items", problem }],
                },
            };
        }

        const { rows: [row] } = await client.query(ACTIVITY_CASE_SQL, [sessionId]);
        const { missing } = await checkCaseInputs({
            design,
            caseId:     row?.case_id ?? null,
            phaseIndex: located.index,
            sessionId,
        });
        if (missing.length > 0) {
            return {
                refusal: {
                    status:      "missing_case_inputs",
                    phaseNumber: located.number,
                    missing,
                },
            };
        }
        return { change, design, beforePhase, afterPhase };
    }

    /**
     * Replaces the items of a phase of the activity's snapshot, and restarts
     * the phase when it is the one in progress. See the module's comment.
     *
     * @param {Object} request
     * @param {number} request.sessionId
     * @param {{ phaseId: number }|{ phaseKey: string }} request.phase
     * @param {number} request.teacherId
     * @param {Object[]} request.items The phase's whole corrected item list.
     * @param {boolean} [request.restart] Confirms the restart of the phase in
     *     progress.
     * @param {string|null} [request.reason] Stored with the restart.
     * @param {boolean} [request.applyToDesign]
     * @returns {Promise<
     *     { status: "corrected"|"unchanged", sessionId: number, phaseId: number|null,
     *       phaseNumber: number, phaseKey: string|null, restarted: boolean,
     *       change: Object, items: Object[], clock?: Object, restart?: Object,
     *       design?: Object }
     *   | { status: "invalid", errors: Object[] }
     *   | { status: "missing_case_inputs", phaseNumber: number, missing: Object[] }
     *   | { status: "restart_required", phaseId: number, phaseNumber: number,
     *       change: Object }
     *   | { status: "restart_refused", restart: Object }
     *   | { status: "not_found"|"not_launched"|"finished"|"archived"
     *       |"phase_not_found"|"phase_finished" }>}
     *     `phaseId` is null for a phase not started.
     */
    async function correctPhaseItems({
        sessionId, phase, teacherId, items, restart = false, reason = null,
        applyToDesign = false,
    }) {
        const request = { sessionId: Number(sessionId), teacherId: Number(teacherId) };
        let correction = null;
        let restarted = null;
        const outcome = await inCorrectionTransaction(connect, async (client) => {
            const activity = await lockCorrectionActivity(client, request);
            if (activity.refusal) {
                return refuse(activity.refusal);
            }
            const located = locateSnapshotPhase(activity, phase);
            if (!located) {
                return refuse({ status: "phase_not_found" });
            }
            if (located.state === "finished") {
                return refuse({ status: "phase_finished" });
            }

            const checked = await checkCorrection(client, activity, located, items,
                request.sessionId);
            if (checked.refusal) {
                return refuse(checked.refusal);
            }
            const result = {
                sessionId:   request.sessionId,
                phaseId:     located.phaseId,
                phaseNumber: located.number,
                phaseKey:    located.key,
            };
            if (checked.unchanged) {
                return refuse({
                    status:    "unchanged",
                    ...result,
                    restarted: false,
                    change:    changeOf(checked.change),
                    items:     activity.design.phases[located.index].items,
                });
            }
            const inProgress = located.state === "current";
            if (inProgress && restart !== true) {
                return refuse({
                    status:      "restart_required",
                    phaseId:     located.phaseId,
                    phaseNumber: located.number,
                    change:      changeOf(checked.change),
                });
            }

            await writeSnapshot(client, request.sessionId, checked.design);
            if (inProgress) {
                restarted = await restartInTransaction(client, {
                    sessionId:            request.sessionId,
                    phaseId:              located.phaseId,
                    userId:               request.teacherId,
                    reason,
                    correctedPhase:       checked.afterPhase,
                    structuralCorrection: true,
                }, { itemTypes: registry() });
                if (restarted.status !== "restarted") {
                    return refuse({ status: "restart_refused", restart: restarted });
                }
            }

            correction = {
                kind:                  "phase-items",
                sessionId:             request.sessionId,
                teacherId:             request.teacherId,
                phaseId:               inProgress ? located.phaseId : null,
                phaseNumber:           located.number,
                phaseKey:              located.key,
                items:                 [],
                instructionsCorrected: false,
                beforePhase:           checked.beforePhase,
                afterPhase:            checked.afterPhase,
                itemChanges:           checked.change.items,
                reason,
                restarted:             inProgress,
                applyToDesign:         applyToDesign === true,
                startedPhaseIds:       startedPhaseIdsOf(activity),
            };
            const corrected = {
                status:    "corrected",
                ...result,
                phaseId:   inProgress ? located.phaseId : null,
                restarted: inProgress,
                change:    changeOf(checked.change),
                items:     checked.afterPhase.items,
            };
            if (inProgress) {
                const { restart: log } = restarted;
                corrected.clock = restarted.clock;
                corrected.restart = {
                    id:                   log.id,
                    restartedAt:          log.restartedAt,
                    structuralCorrection: log.structuralCorrection,
                    supersededInstances:  log.supersededInstances,
                    createdInstances:     log.createdInstances,
                    closedRooms:          log.closedRooms,
                    openedRooms:          log.openedRooms,
                    cancelledJobs:        log.cancelledJobs,
                };
            }
            return { outcome: corrected, commit: true };
        });

        if (!correction) {
            return applyToDesign === true && outcome.status === "unchanged"
                ? { ...outcome, design: emptyDesignCarry() }
                : outcome;
        }
        let hooks;
        if (correction.restarted) {
            ({ hooks } = await announceRestart(restarted));
        } else {
            await announcer.invalidate(correction);
            await announcer.notify(correction);
        }
        const design = await announcer.carry(correction);
        const answered = design === undefined ? outcome : { ...outcome, design };
        return hooks ? { ...answered, hooks } : answered;
    }

    return { correctPhaseItems };
}

const defaultStructuralCorrector = createStructuralCorrector();

export default defaultStructuralCorrector;
