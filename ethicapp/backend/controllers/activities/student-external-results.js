import express from "express";
import { requireRole } from "../../helpers/auth-helper.js";
import { requireSessionOwnerOrParticipant } from "../../helpers/activity-owner-helper.js";
import * as config from "../../config/database.config.js";
import * as rpg2 from "../../db/rest-pg-2.js";
import defaultRegistry from "../../services/external-services.service.js";
import { errorClassification } from "../../services/external-service-handler-run.js";

const INCLUDE_SUPERSEDED_PARAMETER = "include_superseded";

// $1 session id. The phases a student of the session sees as tabs: full_state
// lists every stages row of the session, and a row exists once its phase has
// started (#906).
export const SESSION_PHASE_IDS_SQL = `
    SELECT st.id
    FROM stages AS st
    WHERE st.sesid = $1
`;

async function loadSessionPhaseIds(sessionId) {
    const rows = await rpg2.execSQL({
        dbcon:     config.dbconnString,
        sql:       SESSION_PHASE_IDS_SQL,
        sqlParams: [rpg2.param("plain", sessionId)],
    });
    return rows.map(row => Number(row.id));
}

// $1 the results' ids (uuid[]), $2 the item instance each result names to
// the student (integer[], null for none), in the same order. The ids of the
// results that a phase restart replaced (epic #1414): the stored result's
// item instance, or the one its entry names, is superseded, or the stored
// result's chat room is closed. These are the references a result copies
// from its job (V56), the same ones a restart checks to discard a late
// callback (services/external-service-jobs.service.js).
export const SUPERSEDED_RESULT_IDS_SQL = `
    SELECT entry.result_id::text AS result_id
    FROM unnest($1::uuid[], $2::integer[]) AS entry(result_id, item_instance_id)
    LEFT JOIN external_service_results AS esr
        ON esr.id = entry.result_id
    LEFT JOIN item_instances AS ii
        ON ii.id = COALESCE(entry.item_instance_id, esr.item_instance_id)
    LEFT JOIN chat_rooms AS cr
        ON cr.id = esr.chat_room_id
    WHERE ii.superseded_at IS NOT NULL
       OR cr.closed_at IS NOT NULL
`;

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

async function loadSupersededResultIds(results) {
    // A result id is a stored result's uuid; anything else names no row, and
    // only its item instance is checked.
    const resultIds = results.map(({ resultId }) => (
        typeof resultId === "string" && UUID_PATTERN.test(resultId) ? resultId : null
    ));
    const itemInstanceIds = results.map(({ itemInstanceId }) => itemInstanceId ?? null);
    const rows = await rpg2.execSQL({
        dbcon:     config.dbconnString,
        sql:       SUPERSEDED_RESULT_IDS_SQL,
        sqlParams: [resultIds, itemInstanceIds],
    });
    return rows.map(row => row.result_id);
}

/**
 * Leaves out, or marks, the results a phase restart replaced.
 *
 * @param {ReadonlyArray<{ resultId: string }>} results
 * @param {Iterable<string>} supersededResultIds
 * @param {{ includeSuperseded?: boolean }} [options] - With
 *     `includeSuperseded`, every result is kept and carries `superseded`;
 *     otherwise the superseded ones are left out and the others keep their
 *     shape.
 * @returns {Array<Object>}
 */
export function resultsWithoutSuperseded(results, supersededResultIds, {
    includeSuperseded = false,
} = {}) {
    const superseded = new Set(supersededResultIds);
    if (includeSuperseded) {
        return results.map(result => ({ ...result, superseded: superseded.has(result.resultId) }));
    }
    return results.filter(result => !superseded.has(result.resultId));
}

/**
 * The results whose phase is one of `phaseIds`, in their order. The hook
 * already drops an entry without a positive integer `phaseId`; this also
 * drops one whose phase is not a phase of the session, which an adapter can
 * name for a stored result that has no phase of its own, or which a phase
 * replaced by a failed start leaves behind.
 *
 * @param {ReadonlyArray<{ phaseId: number }>} results
 * @param {Iterable<number>} phaseIds
 * @returns {Array<Object>}
 */
export function resultsOfPhases(results, phaseIds) {
    const visible = new Set(phaseIds);
    return results.filter(result => visible.has(result.phaseId));
}

/**
 * @param {Object} [dependencies]
 * @param {{ collectStudentResults: Function }} [dependencies.registry] - The
 *     external services registry.
 * @param {(sessionId: number) => Promise<number[]>} [dependencies.loadPhaseIds]
 *     - The ids of the session's phases.
 * @param {(results: Object[]) => Promise<string[]>}
 *     [dependencies.loadSupersededIds] - The ids of the results a phase
 *     restart replaced.
 */
export function createStudentExternalResultsRouter({
    registry = defaultRegistry,
    loadPhaseIds = loadSessionPhaseIds,
    loadSupersededIds = loadSupersededResultIds,
} = {}) {
    const router = express.Router();

    /**
     * @route GET /activities/:id/users/:user_id/external_service_results
     * @description The results external services published to a student in
     *   an activity (epic #1123, #1127), rebuilt by their adapters from the
     *   stored callbacks through the `student-results-reading` hook, for
     *   every phase of the session the student sees. It is read on every
     *   request: results arrive while the student works, so nothing is
     *   cached, and the response says `Cache-Control: no-store`.
     *
     *   What a phase restart replaced is left out (#1443, epic #1414), as the
     *   reports and the student's state leave it out: a result whose item
     *   instance, stored or named by its entry, is superseded
     *   (`item_instances.superseded_at`), or whose stored chat room is
     *   closed (`chat_rooms.closed_at`). A result with neither reference
     *   stays. `include_superseded=true` keeps them, and then every result
     *   carries `superseded` (boolean); the option is on only when it is
     *   exactly `true`, as in the reports. The student app does not send it.
     *
     *   It refuses the requests that full_state refuses, in the same way: a
     *   role other than A with 403 before any lookup, and with the 404 of an
     *   unknown session another student's id, a session the student is not
     *   enrolled in, an anonymized account and an unknown session (#926).
     * @query include_superseded - `true` to keep the replaced results.
     * @returns 200 `{ results: [{ serviceId, resultId, phaseId, itemInstanceId,
     *   component, payload, message, status, publishedAt }] }`, oldest
     *   `publishedAt` first, each with `superseded` under
     *   `include_superseded=true`; 400 for ids that are not numbers; 401
     *   without a session; 403 for another role; 404 as above; 500 when the
     *   session's services, phases or replaced results cannot be read.
     */
    router.get("/activities/:id/users/:user_id/external_service_results", async (req, res) => {
        res.set("Cache-Control", "no-store");

        const sessionId = Number(req.params.id);
        const userId = Number(req.params.user_id);

        // Only students call this endpoint: a wrong role is refused before
        // any lookup.
        if (!requireRole(req, res, "A")) {
            return;
        }

        if (!sessionId || !userId) {
            return res.status(400).json({ error: "Invalid session ID or user ID." });
        }

        try {
            // As in full_state: only a student enrolled in the session, asking
            // for their own results, reads them (#926).
            const access = await requireSessionOwnerOrParticipant(req, res, sessionId, {
                subjectUserId: userId,
            });
            if (!access) {
                return;
            }

            const results = await registry.collectStudentResults({
                sessionId: access.sessionId,
                userId,
            });
            const visible = results.length > 0
                ? resultsOfPhases(results, await loadPhaseIds(access.sessionId))
                : [];

            if (visible.length < results.length) {
                console.warn(
                    "[external-services] Left out student results of phases outside the session.",
                    JSON.stringify({
                        sessionId: access.sessionId,
                        userId,
                        dropped:   results.length - visible.length,
                    })
                );
            }

            const supersededIds = visible.length > 0 ? await loadSupersededIds(visible) : [];
            return res.status(200).json({
                results: resultsWithoutSuperseded(visible, supersededIds, {
                    includeSuperseded: req.query[INCLUDE_SUPERSEDED_PARAMETER] === "true",
                }),
            });
        } catch (error) {
            // Ids and the error's classification only: an adapter's error or
            // a stored payload can quote the student.
            console.error(
                "[external-services] Could not read a student's results.",
                JSON.stringify({ sessionId, userId, ...errorClassification(error) })
            );
            return res.status(500).json({ error: "Internal server error." });
        }
    });

    return router;
}

export default createStudentExternalResultsRouter();
