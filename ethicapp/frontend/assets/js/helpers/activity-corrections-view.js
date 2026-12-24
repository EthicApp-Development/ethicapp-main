// The dashboard's "Corrections" tab (epic #1414, #1423): every phase of the
// design the activity runs (its snapshot), where it stands, its instructions
// and its items, each with what a correction dialog needs; and the history of
// corrections (GET /activities/:session_id/corrections, wave 4 contract 25).
//
// A started phase's items are its item instances (the descriptor's
// `phases[].items`, with their current revision); a phase not started yet has
// no instances, so its items are the snapshot's, which the phase will start
// with.
//
// Plain ES module with no AngularJS.

import { itemView } from "./dashboard-item-views.js";
import { toPlainText } from "./rich-text.js";
import { isCorrectableType, phaseCorrectionStatus } from "./item-corrections.js";

function plainLine(text, contentType) {
    return toPlainText(typeof text === "string" ? text : "", contentType ?? null)
        .replace(/\s+/gu, " ")
        .trim();
}

function describedItem(item, number, extra) {
    const described = itemView(item.type).describe(item.definition);
    return {
        number,
        key:              item.key ?? null,
        type:             item.type ?? null,
        definitionSchema: item.definitionSchema ?? null,
        definition:       item.definition ?? null,
        correctable:      isCorrectableType(item.type),
        text:             described.text,
        contentType:      described.contentType,
        plainText:        plainLine(described.text, described.contentType),
        leftPole:         described.leftPole,
        rightPole:        described.rightPole,
        range:            described.range,
        justify:          described.justify,
        itemInstanceId:   null,
        revision:         1,
        ...extra,
    };
}

// A started phase's instances in the snapshot item form, by position.
function instanceItems(descriptorPhase) {
    const items = Array.isArray(descriptorPhase?.items) ? descriptorPhase.items : [];
    return items
        .filter(item => item && typeof item === "object")
        .map((item, index) => ({ item, index }))
        .sort((left, right) => (Number(left.item.position) - Number(right.item.position))
            || left.index - right.index)
        .map(({ item }) => item);
}

function descriptorPhaseByNumber(descriptor, number) {
    return (Array.isArray(descriptor?.phases) ? descriptor.phases : [])
        .find(phase => Number(phase?.number) === number) ?? null;
}

/**
 * The tab's rows, one per design phase in order:
 *
 *     { number, key, mode, status, stageId, instructions,
 *       instructionsContentType, snapshotItems, items }
 *
 * `status` is "finished", "current" or "pending"; `stageId` is the started
 * phase's id, or null; `snapshotItems` are the snapshot phase's items (the
 * structural correction's form); each of `items` is
 *
 *     { number, key, type, definitionSchema, definition, correctable, text,
 *       contentType, plainText, leftPole, rightPole, range, justify,
 *       itemInstanceId, revision }
 *
 * where `itemInstanceId` is null and `revision` 1 in a phase not started.
 *
 * @param {Object|null} design The activity's design snapshot.
 * @param {Object|null} descriptor The activity's descriptor.
 * @returns {Array<Object>}
 */
export function correctionPhaseRows(design, descriptor) {
    const phases = Array.isArray(design?.phases) ? design.phases : [];
    return phases.map((phase, index) => {
        const number = index + 1;
        const status = phaseCorrectionStatus(number, descriptor);
        const started = descriptorPhaseByNumber(descriptor, number);
        const snapshotItems = Array.isArray(phase?.items) ? phase.items : [];
        const items = started
            ? instanceItems(started).map((instance, itemIndex) => describedItem({
                key:              instance.itemKey,
                type:             instance.itemType,
                definitionSchema: instance.definitionSchema,
                definition:       instance.definition,
            }, itemIndex + 1, {
                itemInstanceId: Number(instance.itemInstanceId),
                revision:       Number(instance.revision) || 1,
            }))
            : snapshotItems
                .filter(item => item && typeof item === "object")
                .map((item, itemIndex) => describedItem(item, itemIndex + 1, {}));
        return {
            number,
            key:          typeof phase?.key === "string" ? phase.key : null,
            mode:         phase?.mode === "team" ? "team" : "individual",
            status,
            stageId:      started ? Number(started.id) : null,
            instructions: typeof phase?.instructions === "string"
                ? phase.instructions
                : "",
            instructionsContentType: phase?.instructionsContentType ?? null,
            snapshotItems,
            items,
        };
    });
}

/**
 * The row of the phase the dashboard has selected (a started phase's id),
 * else the current phase's, else the first.
 * @param {Array<Object>} rows correctionPhaseRows()
 * @param {number|null} selectedPhaseId
 * @returns {number|null} The row's phase number.
 */
export function defaultCorrectionPhaseNumber(rows, selectedPhaseId) {
    const list = Array.isArray(rows) ? rows : [];
    const selected = list.find(row => row.stageId !== null
        && selectedPhaseId !== null && selectedPhaseId !== undefined
        && Number(row.stageId) === Number(selectedPhaseId));
    const current = list.find(row => row.status === "current");
    return (selected ?? current ?? list[0])?.number ?? null;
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
 * The history of corrections as the tab lists it, newest first: item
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
