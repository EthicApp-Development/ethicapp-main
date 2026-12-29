// The dashboard's "Design" tab (#1444, epic #1414): every phase of the design
// the activity runs (its snapshot, the descriptor's `design`), where it
// stands, its parameters, its instructions and its items, each element with
// what the teacher may change on it while the activity runs.
//
// The capabilities are data, worked out here with the rules of
// helpers/item-corrections.js, so the templates only show what an element
// carries:
//
// - a phase's `instructions` and `questions` (add, remove, reorder): the
//   phase in progress or a later one;
// - an item's `text`: an item of a type the dashboard can change, in a
//   started phase, finished or in progress (through its instance), or a
//   later one (in the snapshot): texts take changes at any time (epic
//   #1414);
// - an item's `structure`: "restart" in the phase in progress (the change
//   restarts it), "deferred" in a phase not started (it applies when the
//   phase starts), "refused" in a finished phase.
//
// A finished phase takes only its items' text changes; a finished or
// archived activity and an item type the dashboard cannot change carry no
// capability (#1444). The server classifies each change again and refuses a
// mismatch.
//
// A started phase's items are its item instances (the descriptor's
// `phases[].items`, with their current revision); a phase not started yet has
// no instances, so its items are the snapshot's, which the phase will start
// with. Each phase also keeps the fields the change dialogs take as their
// context (`number`, `key`, `status`, `stageId`, `instructions`,
// `instructionsContentType`, `snapshotItems`, and per item `number`, `key`,
// `type`, `definition`, `itemInstanceId`, `revision`).
//
// Plain ES module with no AngularJS.

import { itemView } from "../itemViews/dashboardItemViews.js";
import { toPlainText } from "@ethicapp/teacher-helpers/rich-text.js";
import {
    CORRECTION_ACTIONS,
    PHASE_STATUS,
    activityTakesCorrections,
    correctionPlan,
    isCorrectableType,
    phaseCorrectionStatus,
    structureEditable,
} from "@ethicapp/teacher-helpers/item-corrections.js";
import { groupingAlgorithmLabelKey, phaseModeLabelKey } from "@ethicapp/teacher-helpers/phase-labels.js";
import { previousPhaseNumbers } from "@ethicapp/teacher-helpers/phase-description-view.js";

/** What a structural change of an item does, by where its phase stands. */
export const STRUCTURE_CHANGE = Object.freeze({
    RESTART:  "restart",
    DEFERRED: "deferred",
    REFUSED:  "refused",
});

function plainLine(text, contentType) {
    return toPlainText(typeof text === "string" ? text : "", contentType ?? null)
        .replace(/\s+/gu, " ")
        .trim();
}

// What a structural change of an item of a phase with this status does.
function structureChange(status) {
    const plan = correctionPlan({ phaseStatus: status, kind: "structural" });
    if (plan.action === CORRECTION_ACTIONS.REFUSED) {
        return STRUCTURE_CHANGE.REFUSED;
    }
    return plan.restart ? STRUCTURE_CHANGE.RESTART : STRUCTURE_CHANGE.DEFERRED;
}

// Whether the phase's structure, instructions and questions take changes.
function phaseTakesChanges(takesChanges, status, key) {
    return takesChanges && structureEditable(status) && Boolean(key);
}

function itemCapabilities({ takesChanges, status, phaseKey }, item) {
    const editable = takesChanges
        && Boolean(phaseKey)
        && isCorrectableType(item.type)
        && Boolean(item.key)
        // A started phase's item is changed through its instance.
        && (status === PHASE_STATUS.PENDING || Number.isInteger(item.itemInstanceId));
    return {
        text:      editable,
        structure: editable ? structureChange(status) : STRUCTURE_CHANGE.REFUSED,
    };
}

function definitionLength(definition) {
    const length = Number(definition?.min_just_length);
    return definition?.just_required === true
        && definition?.justification_minimum_length_required === true
        && Number.isInteger(length) && length > 0
        ? length
        : 0;
}

function describedItem(item, number, extra, phase) {
    const described = itemView(item.type).describe(item.definition);
    const view = {
        number,
        key:                    item.key ?? null,
        type:                   item.type ?? null,
        definitionSchema:       item.definitionSchema ?? null,
        definition:             item.definition ?? null,
        available:              isCorrectableType(item.type),
        text:                   described.text,
        contentType:            described.contentType,
        plainText:              plainLine(described.text, described.contentType),
        leftPole:               described.leftPole,
        rightPole:              described.rightPole,
        range:                  described.range,
        justify:                described.justify,
        minJustificationLength: definitionLength(item.definition),
        itemInstanceId:         null,
        revision:               1,
        ...extra,
    };
    view.edited = view.revision > 1;
    view.capabilities = itemCapabilities(phase, view);
    return view;
}

// A started phase's instances in the snapshot item form, by position.
function instanceItems(descriptorPhase) {
    const items = Array.isArray(descriptorPhase?.items) ? descriptorPhase.items : [];
    return items
        .filter(item => item && typeof item === "object")
        .map((item, index) => ({ item, index }))
        .sort((left, right) => (Number(left.item.position) - Number(right.item.position))
            || left.index - right.index)
        .map(({ item }) => ({
            key:              item.itemKey,
            type:             item.itemType,
            definitionSchema: item.definitionSchema,
            definition:       item.definition,
            itemInstanceId:   Number(item.itemInstanceId),
            revision:         Number(item.revision) || 1,
        }));
}

function descriptorPhaseByNumber(descriptor, number) {
    return (Array.isArray(descriptor?.phases) ? descriptor.phases : [])
        .find(phase => Number(phase?.number) === number) ?? null;
}

function positiveNumber(value) {
    const number = Number(value);
    return Number.isFinite(number) && number > 0 ? number : null;
}

// The phase's parameters as the phase description shows them: read-only
// while the activity runs.
function phaseParameters(design, phase, mode) {
    const team = mode === "team";
    return {
        modeLabelKey:         phaseModeLabelKey(phase?.mode),
        durationMinutes:      positiveNumber(phase?.durationMinutes),
        team,
        anonymous:            team ? phase?.anonymous === true : null,
        chat:                 team ? phase?.chat === true : null,
        groupingLabelKey:     team ? groupingAlgorithmLabelKey(phase?.grouping_algorithm) : null,
        groupSize:            team ? positiveNumber(phase?.stdntAmount) : null,
        previousPhaseNumbers: previousPhaseNumbers(design, phase),
    };
}

function phaseView(design, descriptor, takesChanges, phase, index) {
    const number = index + 1;
    const key = typeof phase?.key === "string" ? phase.key : null;
    const mode = phase?.mode === "team" ? "team" : "individual";
    const status = phaseCorrectionStatus(number, descriptor);
    const started = descriptorPhaseByNumber(descriptor, number);
    const snapshotItems = Array.isArray(phase?.items) ? phase.items : [];
    const context = { takesChanges, status, phaseKey: key };
    const sourceItems = started
        ? instanceItems(started)
        : snapshotItems.filter(item => item && typeof item === "object");
    const items = sourceItems.map((item, itemIndex) => {
        const { itemInstanceId = null, revision = 1, ...snapshot } = item;
        return describedItem(snapshot, itemIndex + 1, { itemInstanceId, revision }, context);
    });
    const editable = phaseTakesChanges(takesChanges, status, key);
    return {
        number,
        key,
        mode,
        status,
        statusKey:               `corrections_phase_status_${status}`,
        // What the phase takes, said once; nothing once the activity is
        // finished or archived, which the tab says.
        helpKey:                 takesChanges ? `corrections_phase_help_${status}` : null,
        stageId:                 started ? Number(started.id) : null,
        designPhase:             phase ?? null,
        parameters:              phaseParameters(design, phase, mode),
        instructions:            typeof phase?.instructions === "string" ? phase.instructions : "",
        instructionsContentType: phase?.instructionsContentType ?? null,
        snapshotItems,
        items,
        unavailableItemCount:    items.filter(item => !item.available).length,
        capabilities:            { instructions: editable, questions: editable },
    };
}

/**
 * The Design tab's view of the activity:
 *
 *     { takesChanges, phases: [{ number, key, mode, status, statusKey,
 *       helpKey, stageId, designPhase, parameters, instructions,
 *       instructionsContentType, snapshotItems, items, unavailableItemCount,
 *       capabilities: { instructions, questions } }] }
 *
 * `status` is "finished", "current" or "pending"; `stageId` the started
 * phase's id, or null; `parameters` is
 *
 *     { modeLabelKey, durationMinutes, team, anonymous, chat,
 *       groupingLabelKey, groupSize, previousPhaseNumbers }
 *
 * with the team fields null in an individual phase; each of `items` is
 *
 *     { number, key, type, definitionSchema, definition, available, text,
 *       contentType, plainText, leftPole, rightPole, range, justify,
 *       minJustificationLength, itemInstanceId, revision, edited,
 *       capabilities: { text, structure } }
 *
 * where `itemInstanceId` is null and `revision` 1 in a phase not started.
 *
 * @param {Object|null} design The activity's design snapshot.
 * @param {Object|null} descriptor The activity's descriptor.
 * @returns {{ takesChanges: boolean, phases: Array<Object> }}
 */
export function activityDesignView(design, descriptor) {
    const takesChanges = activityTakesCorrections(descriptor);
    const phases = Array.isArray(design?.phases) ? design.phases : [];
    return {
        takesChanges,
        phases: phases.map((phase, index) =>
            phaseView(design, descriptor, takesChanges, phase, index)),
    };
}
