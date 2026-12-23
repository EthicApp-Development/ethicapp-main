import { JOB_STATUS } from "./external-service-jobs.service.js";

/**
 * Callbacks that arrive after a phase restart replaced what they answer
 * (epic #1414, decision 6 of 2026-12-23; sub-issue #1419).
 *
 * A restart supersedes the phase's item instances, closes its chat rooms and
 * cancels their pending and dispatched hook jobs, in its own transaction. An
 * AI service may still answer the old run afterwards: the tutor's feedback on
 * an old response, a Polyadic message for an old room. Such a callback is
 * acknowledged as any accepted callback (`202`) and stored with its payload,
 * but no handler runs: nothing is published to the student, no chat message
 * is inserted and no mediation decision is stored.
 *
 * The stored result has the status `completed` (its handling is finished;
 * `external_service_results_status_check` allows no other fitting value)
 * and its `adapter_result` says why:
 *
 *     { "hook": "callback-received", "status": "discarded",
 *       "discarded": "job-cancelled" | "item-superseded" | "room-closed" }
 *
 * A handler already running when the restart cancelled its job cannot be
 * stopped. When its outcome then finds the job cancelled (the job update
 * changes no row), the result records the same discard, with the handler's
 * own result as `outcome`.
 *
 * Reports and research read `adapter_result.discarded`; the readers of
 * published results (student results, the tutor's report columns and modes,
 * Polyadic's transcript) leave discarded results out.
 */

/** Why a callback was discarded: `adapter_result.discarded`. */
export const CALLBACK_DISCARD_REASON = Object.freeze({
    // The callback's job was cancelled by a phase restart.
    JOB_CANCELLED:   "job-cancelled",
    // The job's item instance was superseded by a phase restart.
    ITEM_SUPERSEDED: "item-superseded",
    // The job's chat room was closed by a phase restart.
    ROOM_CLOSED:     "room-closed",
});

/** `adapter_result.status` of a discarded callback. */
export const DISCARDED_RESULT_STATUS = "discarded";

/**
 * Why a callback correlated with `job` is discarded, or null when its
 * handlers run. `job` is the job context createResult() returns
 * (`status`, `itemInstanceSuperseded`, `chatRoomClosed`); `target` is the
 * callback's target with its references read
 * (resolveCallbackTargetReferences()), whose `chatRoomClosed` is a fresh
 * read of the room the payload names.
 *
 * @param {Object|null} job
 * @param {Object|null} [target]
 * @returns {string|null} A CALLBACK_DISCARD_REASON value, or null.
 */
export function callbackDiscardReason(job, target = null) {
    if (!job) {
        return null;
    }
    if (job.status === JOB_STATUS.CANCELLED) {
        return CALLBACK_DISCARD_REASON.JOB_CANCELLED;
    }
    if (job.itemInstanceSuperseded === true) {
        return CALLBACK_DISCARD_REASON.ITEM_SUPERSEDED;
    }
    if (job.chatRoomClosed === true || target?.chatRoomClosed === true) {
        return CALLBACK_DISCARD_REASON.ROOM_CLOSED;
    }
    return null;
}

/**
 * What a discarded callback's result records as `adapter_result`.
 *
 * @param {string} hookName - The hook the callback was dispatched as.
 * @param {string} reason - A CALLBACK_DISCARD_REASON value.
 * @param {Object} [outcome] - What a handler that already ran recorded.
 * @returns {{ hook: string, status: string, discarded: string,
 *     outcome?: Object }}
 */
export function discardedAdapterResult(hookName, reason, outcome = undefined) {
    return {
        hook:      hookName,
        status:    DISCARDED_RESULT_STATUS,
        discarded: reason,
        ...(outcome === undefined ? {} : { outcome }),
    };
}

/**
 * Whether a stored result was discarded, from its `adapter_result` (a raw
 * row's `adapter_result` or a reader's `adapterResult`).
 *
 * @param {Object|null} adapterResult
 * @returns {boolean}
 */
export function isDiscardedAdapterResult(adapterResult) {
    return adapterResult?.status === DISCARDED_RESULT_STATUS
        && typeof adapterResult?.discarded === "string";
}
