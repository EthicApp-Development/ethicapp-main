"use strict";

import express from "express";
import * as config from "../../config/database.config.js";
import * as rpg2 from "../../db/rest-pg-2.js";
import * as DesignTypes from "../../../common/modules/design-types.js";
import * as StatusCodes from "../../../common/modules/session-status.js";
import { requireRole } from "../../helpers/auth-helper.js";
import { requireSessionOwnerOrParticipant } from "../../helpers/activity-owner-helper.js";
import { sessionAiServicesEnabled } from "../../helpers/session-ai-services.js";
import { sessionTimeMode } from "../../helpers/session-time-mode.js";
import { designTitleOf } from "../../helpers/teacher-activity-list.js";
import { activityDesignDocumentSql } from "../../helpers/activity-design.js";
import {
    legacyDescriptorQuestions,
    genericPhaseView,
    readSessionPhaseModel,
} from "../../helpers/teacher-activity-items.js";

// The design the activity runs (its snapshot, #1368).
const ACTIVITY_DESIGN = activityDesignDocumentSql("activity", "designs");

const router = express.Router();

// The activity's descriptor. `design` is the activity's design snapshot;
// `phases` (and `currentPhase`, the last one) come from getDescriptorPhases.
router.get("/activities/:session_id/descriptor", async (req, res) => {
    if (!requireRole(req, res, ["P", "A"])) {
        return;
    }
    const { session_id } = req.params;

    if (!session_id || isNaN(Number(session_id))) {
        return res.status(400).json({ error: "Invalid or missing required parameter: session_id." });
    }

    try {
        // Only the activity's teacher and the students enrolled in its
        // session read its join code and design (#925).
        if (!await requireSessionOwnerOrParticipant(req, res, session_id)) {
            return;
        }

        const pool = await rpg2.getDBInstance(config.dbconnString);

        if (!pool || typeof pool.query !== "function") {
            throw new Error("Database pool not properly initialized or invalid.");
        }

        const queryText = `
            SELECT
                activity.id AS id,
                activity.session AS sessionId,
                sessions.creator,
                sessions.name,
                sessions.descr AS description,
                sessions.time,
                sessions.code,
                sessions.archived,
                sessions.status,
                sessions.type,
                sessions.ai_services_enabled,
                sessions.time_mode,
                designs.id AS designId,
                ${ACTIVITY_DESIGN} ->> 'title' AS "designTitle",
                ${ACTIVITY_DESIGN} AS design
            FROM activity
            INNER JOIN sessions
                ON activity.session = sessions.id
            INNER JOIN designs
                ON activity.design = designs.id
            WHERE activity.session = $1
            ORDER BY activity.id DESC
            LIMIT 1;
        `;

        const result = await pool.query(queryText, [Number(session_id)]);

        if (!result.rows || result.rows.length === 0) {
            console.warn(`No activity found for session_id: ${session_id}`);
            return res.status(404).json({ error: "No activity found for the given session." });
        }

        const activityResult = result.rows[0];
        const phases = await getDescriptorPhases(session_id, activityResult.design);
        // The design's title, as GET /activities gives it, for the
        // dashboard's activity card (#1055).
        const designTitle = designTitleOf(activityResult);

        const descriptor = {
            id:           activityResult.id,
            sessionId:    activityResult.sessionid,
            creator:      activityResult.creator,
            name:         activityResult.name,
            description:  activityResult.description,
            time:         activityResult.time,
            code:         activityResult.code,
            archived:     activityResult.archived,
            status:       StatusCodes.getNameByCode(activityResult.status),
            type:         activityResult.type,
            designId:     activityResult.designid,
            designTitle,
            design:       activityResult.design,
            phases:       phases || [],
            currentPhase: phases && phases.length > 0 ? phases[phases.length - 1] : null,

            // False when the activity was launched with its AI services
            // turned off (#970).
            aiServicesEnabled: sessionAiServicesEnabled(activityResult),

            // "soft", "hard" or "none", chosen at launch (#1109).
            timeMode: sessionTimeMode(activityResult),
        };

        console.info(`Successfully retrieved activity descriptor for session_id: ${session_id}.`);
        return res.status(200).json({ descriptor });
    } catch (err) {
        console.error(`Error fetching activity descriptor for session_id: ${session_id}`, err);
        return res.status(500).json({ error: "Internal server error" });
    }
});

// The v1 design type of the session's design. Only the reports still read it,
// until #1375 builds them per item type; #1380 removes it.
export async function getDesignTypeBySessionId(sessionId) {
    const result = await rpg2.execSQL({
        sql: `
            SELECT ${activityDesignDocumentSql("a", "d")}->>'type' AS design_type
            FROM activity AS a
            INNER JOIN designs AS d
                ON a.design = d.id
            WHERE a.session = $1
        `,
        dbcon:     config.dbconnString,
        sqlParams: [rpg2.param("plain", sessionId)],
    });

    if (result.length === 0) {
        throw new Error(`No design found for session ID: ${sessionId}`);
    }

    const designType = result[0].design_type;

    if (!DesignTypes.isValidDesignType(designType)) {
        throw new Error(`Unsupported design type: ${designType}`);
    }

    return designType;
}

// $1 session id. The session's phases, in the order they started.
export const DESCRIPTOR_PHASES_SQL = `
    SELECT id, type, number
    FROM stages
    WHERE sesid = $1
    ORDER BY id ASC
`;

/**
 * The descriptor's phases (#1374): each phase's id, number and mode, with its
 * key in the design snapshot, its items and its groups' chat rooms
 * (helpers/teacher-activity-items.js).
 * @param {number|string} sessionId
 * @param {Object|null} design The activity's design snapshot.
 */
async function getDescriptorPhases(sessionId, design) {
    const [stages, model] = await Promise.all([
        rpg2.execSQL({
            dbcon:     config.dbconnString,
            sql:       DESCRIPTOR_PHASES_SQL,
            sqlParams: [rpg2.param("plain", Number(sessionId))],
        }),
        readSessionPhaseModel(sessionId),
    ]);

    return stages.map((stage) => {
        const view = genericPhaseView(stage, design, model);
        return {
            id:        Number(stage.id),
            number:    Number(stage.number),
            mode:      stage.type,
            ...view,
            // The v1 questions the AngularJS dashboard reads (#1378 stops
            // reading them, #1380 removes them).
            questions: legacyDescriptorQuestions(view.items),
        };
    });
}

export default router;
