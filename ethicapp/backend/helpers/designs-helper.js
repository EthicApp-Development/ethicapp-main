import * as config from "../config/database.config.js";
import * as rpg2 from "../db/rest-pg-2.js";
import { phaseExternalServices, unionEnabledServiceIds } from "./phase-external-services.js";
import { noPhaseExternalServices, sessionAiServicesEnabled } from "./session-ai-services.js";
import { activityLocale } from "./activity-locale.js";
import {
    designPhaseByNumber,
    getActivityDesign,
    getActivityDesignByPhaseId,
} from "./activity-design.js";

// The session's AI services switch (#970), with the id of its activity's
// design; no row for a session without an activity.
export const SESSION_ACTIVITY_DESIGN_SQL = `
    SELECT a.design, s.ai_services_enabled
    FROM activity AS a
    INNER JOIN sessions AS s
        ON s.id = a.session
    WHERE a.session = $1
`;

// The AI services switch of the session a phase belongs to (#970). An unknown
// phase answers no row, and the design read that follows reports it. The
// language is a column of the design's row, which the snapshot (the document
// only) does not hold.
export const PHASE_SESSION_AI_SERVICES_SQL = `
    SELECT s.ai_services_enabled, ds.language_code
    FROM stages AS st
    INNER JOIN sessions AS s
        ON s.id = st.sesid
    LEFT JOIN activity AS a
        ON a.session = s.id
    LEFT JOIN designs AS ds
        ON ds.id = a.design
    WHERE st.id = $1
    LIMIT 1
`;

/**
 * Fetches a design from the "designs" table by its ID.
 * @param {number} id - The ID of the design to fetch.
 * @returns {Promise<Object>} - A promise that resolves to the design object or null if not found.
 * @throws {Error} If there is an issue with the database query.
 */
export async function getDesignById(id) {
    try {
        // Execute the SQL query to fetch the design
        const result = await rpg2.execSQL({
            dbcon: config.dbconnString,
            sql: `
                SELECT id, design, creator, visibility, locked,
                       (visibility = 'public') AS public
                FROM designs
                WHERE id = $1
            `,
            sqlParams: [rpg2.param('plain', id)],
        });

        // If no design is found, return null
        if (result.length === 0) {
            return null;
        }

        // Return the design (first row) as an object
        return result[0];
    } catch (error) {
        // Log and rethrow the error for handling by the caller
        console.error("Error fetching design by ID:", error);
        throw new Error("Unable to fetch design.");
    }
}

/**
 * Fetches the design type for a given stage (phase) ID, from the design the
 * phase's activity runs (helpers/activity-design.js: its snapshot, #1368).
 *
 * The type is the v1 document's `type`, which a v2 document does not have, so
 * a v2 activity is refused as before; the callers (chat, group chat access,
 * group responses) dispatch on it until #1371, #1372 and #1373 rewrite them.
 *
 * @param {number} phaseId - The ID of the phase (stage).
 * @returns {Promise<string>} - The design type (e.g., "semantic_differential", "ranking").
 * @throws {Error} If there is an issue with the database query or the design is not found.
 */
export async function getDesignTypeByPhaseId(phaseId) {
    try {
        const located = await getActivityDesignByPhaseId(phaseId);
        if (!located) {
            throw new Error(`No session ID found for phase (stage) ID: ${phaseId}`);
        }
        if (!located.design) {
            throw new Error(`No activity found for session ID: ${located.sessionId}`);
        }
        if (!located.design.type) {
            throw new Error(`Invalid design structure for the activity of phase ID: ${phaseId}`);
        }

        return located.design.type;
    } catch (error) {
        console.error("Error fetching design type by stage ID:", error);
        throw new Error("Unable to fetch design type.", { cause: error });
    }
}

/**
 * Fetches the specific phase design from a given phase (stage) ID: the phase
 * of the design the phase's activity runs (helpers/activity-design.js: its
 * snapshot, #1368) at the phase's number, with its key.
 *
 * @param {number} phaseId - The ID of the phase (stage).
 * @returns {Promise<Object>} - The design object corresponding to the queried phase.
 * @throws {Error} If the phase, session, design, or phase index is invalid or cannot be found.
 */
export async function getPhaseDesignByPhaseId(phaseId) {
    try {
        const located = await getActivityDesignByPhaseId(phaseId);
        if (!located) {
            throw new Error(`No session ID or stage number found for phase (stage) ID: ${phaseId}`);
        }
        if (!located.design) {
            throw new Error(`No design found for session ID: ${located.sessionId}`);
        }

        const phaseDesign = designPhaseByNumber(located.design, located.number);
        if (!phaseDesign) {
            throw new Error(`Invalid phase index for stage number ${located.number} `
                + `in the activity of session ${located.sessionId}`);
        }

        return phaseDesign;
    } catch (error) {
        console.error("Error in getPhaseDesignByPhaseId:", error);
        throw new Error("Unable to fetch phase design.", { cause: error });
    }
}

/**
 * Fetches the union of enabled external-service ids across all phases of the
 * activity design bound to a session. Used to resolve the broadcast audience for
 * the `activity-finished` cleanup hook, so any service enabled in any phase is
 * notified when the activity ends — regardless of which phase it finishes on.
 *
 * The design is the one the activity runs (helpers/activity-design.js: its
 * snapshot, #1368), whose phases list
 * `phases[].externalServices.enabledServiceIds`.
 *
 * A session launched with its AI services turned off (#970) enables none.
 *
 * @param {number} sessionId - The session whose activity design is inspected.
 * @returns {Promise<string[]>} De-duplicated enabled service ids (empty if none).
 */
export async function getEnabledExternalServiceIdsBySessionId(sessionId) {
    const activityResult = await rpg2.singleSQL({
        dbcon:     config.dbconnString,
        sql:       SESSION_ACTIVITY_DESIGN_SQL,
        sqlParams: [rpg2.param("plain", sessionId)],
    });

    // Turned off at launch (#970): no service is in the audience, and
    // activity-finished only closes the session's room jobs.
    if (!activityResult || !sessionAiServicesEnabled(activityResult)) {
        return [];
    }

    const design = await getActivityDesign(sessionId);
    return unionEnabledServiceIds(design?.phases);
}


/**
 * The external services enabled for a phase and their stored configurations,
 * read from the design the activity runs (its snapshot, #1368) when the hook
 * is dispatched (#734). None when the phase's session was launched with its
 * AI services turned off (#970): this is the gate of every phase hook
 * dispatch and of the destination check of a callback without a job. With
 * services, `locale` is the activity's locale (helpers/activity-locale.js),
 * read by the same query, which phase hooks pass to handlers as
 * `context.locale` (#1124).
 * @param {number} phaseId
 * @returns {Promise<{ enabledServiceIds: string[], configurations: Object<string, object>,
 *     locale?: "es_CL"|"en_US" }>}
 */
export async function getPhaseExternalServices(phaseId) {
    const session = await rpg2.singleSQL({
        dbcon:     config.dbconnString,
        sql:       PHASE_SESSION_AI_SERVICES_SQL,
        sqlParams: [rpg2.param("plain", phaseId)],
    });
    if (!sessionAiServicesEnabled(session)) {
        return noPhaseExternalServices();
    }
    return {
        ...phaseExternalServices(await getPhaseDesignByPhaseId(phaseId)),
        locale: activityLocale(session.language_code),
    };
}
