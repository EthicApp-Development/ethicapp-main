"use strict";

import express from "express";
import * as config from "../config/database.config.js";
import * as rpg2 from "../db/rest-pg-2.js";
import { requirePhaseOwner } from "../helpers/activity-owner-helper.js";
import {
    PHASE_EXPECTED_RESPONSES_SQL,
    PHASE_LATEST_RESPONSE_BODIES_SQL,
    phaseStatistics,
} from "../helpers/phase-statistics.js";
import { PHASE_ITEM_INSTANCES_SQL } from "../helpers/student-item-state.js";

const router = express.Router();

// The statistics of a phase's items (#1374): helpers/phase-statistics.js
// documents the answer. A phase without item instances has no items.
router.get("/phases/:id/stats", async (req, res) => {
    try {
        // Only the activity's teacher reads its statistics (#910).
        const owner = await requirePhaseOwner(req, res, req.params.id);
        if (!owner) {
            return;
        }

        const { phaseId } = owner;
        const read = sql => rpg2.execSQL({
            dbcon:     config.dbconnString,
            sql,
            sqlParams: [rpg2.param("plain", phaseId)],
        });

        const [students, itemRows, responseRows] = await Promise.all([
            read(PHASE_EXPECTED_RESPONSES_SQL),
            read(PHASE_ITEM_INSTANCES_SQL),
            read(PHASE_LATEST_RESPONSE_BODIES_SQL),
        ]);

        return res.status(200).json(phaseStatistics({
            phaseId,
            expectedResponses: Number(students[0]?.student_count ?? 0),
            itemRows,
            responseRows,
        }));
    } catch (error) {
        console.error("Error retrieving phase statistics:", error);
        return res.status(500).json({
            error: "An error occurred while retrieving phase statistics.",
        });
    }
});

export default router;
