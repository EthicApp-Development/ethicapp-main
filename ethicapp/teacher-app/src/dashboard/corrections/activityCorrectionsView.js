// The history of the changes made to a running activity (epic #1414,
// #1423, #1444): GET /activities/:session_id/corrections (wave 4 contract
// 25) as the "Changes during the activity" section of the dashboard's Design
// tab lists it. The tab's phases are helpers/activity-design-view.js.
//
// Plain ES module with no AngularJS.

import { toPlainText } from "@ethicapp/teacher-helpers/rich-text.js";

function plainLine(text, contentType) {
    return toPlainText(typeof text === "string" ? text : "", contentType ?? null)
        .replace(/\s+/gu, " ")
        .trim();
}

// A question of design phase `phaseNumber` by its key: its number in the
// phase and its text on one line, or null once it left the phase.
function itemLabel(design, phaseNumber, itemKey) {
    const phase = (Array.isArray(design?.phases) ? design.phases : [])[phaseNumber - 1];
    const items = Array.isArray(phase?.items) ? phase.items : [];
    const index = items.findIndex(item => item?.key === itemKey);
    if (index < 0) {
        return null;
    }
    const definition = items[index].definition;
    return {
        number: index + 1,
        text:   plainLine(definition?.q_text, definition?.q_text_content_type),
    };
}

function timeOf(value) {
    const time = Date.parse(value);
    return Number.isNaN(time) ? 0 : time;
}

/**
 * The history of changes as the section lists it, newest first: item
 * revisions (`kind` "revision") and phase restarts (`kind` "restart").
 *
 *     { kind: "revision", id, time, phaseNumber, item: { number, text }|null,
 *       revision, reason, superseded }
 *     { kind: "restart", id, time, phaseNumber, reason, structuralCorrection,
 *       supersededInstances, closedRooms, cancelledJobs }
 *
 * `item` is null for a question no longer in the phase.
 *
 * @param {{ items?: Array<Object>, restarts?: Array<Object> }|null} history
 * @param {Object|null} design The activity's design snapshot.
 * @returns {Array<Object>}
 */
export function correctionHistoryEntries(history, design) {
    const revisions = (Array.isArray(history?.items) ? history.items : []).map(entry => ({
        kind:        "revision",
        id:          `revision-${entry.itemInstanceId}-${entry.revision}`,
        time:        entry.correctedAt ?? null,
        phaseNumber: Number(entry.phaseNumber),
        item:        itemLabel(design, Number(entry.phaseNumber), entry.itemKey),
        revision:    Number(entry.revision),
        reason:      entry.reason ?? null,
        superseded:  entry.superseded === true,
    }));
    const restarts = (Array.isArray(history?.restarts) ? history.restarts : []).map(entry => ({
        kind:                 "restart",
        id:                   `restart-${entry.id}`,
        time:                 entry.restartedAt ?? null,
        phaseNumber:          Number(entry.phaseNumber),
        reason:               entry.reason ?? null,
        structuralCorrection: entry.structuralCorrection === true,
        supersededInstances:  Number(entry.supersededInstances) || 0,
        closedRooms:          Number(entry.closedRooms) || 0,
        cancelledJobs:        Number(entry.cancelledJobs) || 0,
    }));
    return [...revisions, ...restarts]
        .map((entry, index) => ({ entry, index }))
        .sort((left, right) => (timeOf(right.entry.time) - timeOf(left.entry.time))
            || right.index - left.index)
        .map(({ entry }) => entry);
}
