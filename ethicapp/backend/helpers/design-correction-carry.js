/**
 * Carrying a correction of a running activity to the library design it was
 * launched from (epic #1414 decision 4, #1420, wave 3 contract 13), so that
 * the next launch does not repeat the error.
 *
 * It runs after the correction's commit, as a separate save of the design,
 * and only when the teacher asked for it (`applyToDesign`). Its failure never
 * undoes the correction.
 *
 * The design is the activity's design row (`activity.design`). It changes only
 * when the activity's teacher may update it (designUpdateRefusal(), its
 * creator); otherwise the carry answers `design-not-editable`. Case and
 * language never change.
 *
 * The design must not have changed since the activity was launched, apart
 * from earlier carries from the same activity (epic #1414 decision 9,
 * #1434): the activity's `design_revision`, copied from the design's
 * `content_revision` at launch (V60), must still be the design's. Otherwise,
 * or when the activity has no revision (launched before V60), nothing is
 * carried and the carry answers `design-changed`: the teacher edits the
 * design by hand. No judgement is made about whether a manual edit is
 * compatible with the correction. The revision is read with the design, and
 * checked again in the transaction that saves it, which locks the design's
 * row and then the activity's (saveDesignContent()'s `carry`): a manual save
 * or another carry that commits in between makes the save answer
 * `design-changed`, with nothing written. A carry that saves stores the
 * design's new revision in the activity, so the activity's later
 * corrections can still be carried, and another activity launched from the
 * same design no longer carries.
 *
 * Within an unchanged design, the correction is applied by phase key and item
 * key, only where the design still holds what the activity held before the
 * correction. These item checks stay as a second layer: an earlier
 * correction of the activity that was not carried (`applyToDesign` false)
 * leaves the design different from the activity while the revisions match.
 *
 * - a text correction of an item: when the design item's corrected fields
 *   equal the activity's values before the correction, and then only those
 *   fields change;
 * - a structural correction of a phase's items: a changed item when the whole
 *   design item equals the activity's item before the correction; a removed
 *   item likewise, and its key leaves the phase's
 *   `externalServices.contextItemKeys` with it, as in the activity; an added
 *   item, and the new order, only when the design phase's item keys are the
 *   snapshot phase's keys before the correction, in the same order. Nothing
 *   of it applies (`phase-changed`) when the removals would empty the design
 *   phase's `contextItemKeys`, since an empty list means every item; the
 *   activity's correction is refused then too (#1420);
 * - instructions: when the design phase's instructions, content type and
 *   `hasInstructions` (a missing one is true, #1491) equal the activity's
 *   before the correction; then all three take the activity's values, so
 *   turning instructions on or off is carried with the text.
 *
 * What is not applied is reported with its reason: `item-missing`,
 * `item-changed`, `phase-missing` or `phase-changed`. Values are compared as
 * JSON (`sameValue`), whatever the key order.
 *
 * The design is saved through helpers/design-save.js, the path of
 * `PATCH /designs/:id`, so it is validated, stored with its completeness, and
 * its analyses are regenerated as on any save. A carry that applies nothing
 * saves nothing, and leaves both revisions as they are.
 */
import * as config from "../config/database.config.js";
import * as rpg2 from "../db/rest-pg-2.js";
import { sameValue } from "../services/item-types/correction-values.js";
import { phaseInstructionsOf } from "../services/activity-corrections/phase-corrections.js";
import { withPhaseHasInstructions } from "../../common/modules/phase-instructions.js";
import { carryRevisionMatches, designUpdateRefusal } from "./design-update.js";
import { updateDesign as defaultUpdateDesign, validateDesignForSave } from "./design-save.js";
import { offerDesignAnalysesAfterCorrection } from "./activity-design-analyses.js";

/** Why part of a correction was not carried. */
export const CARRY_SKIP_REASONS = Object.freeze({
    ITEM_MISSING:  "item-missing",
    ITEM_CHANGED:  "item-changed",
    PHASE_MISSING: "phase-missing",
    PHASE_CHANGED: "phase-changed",
});

/** Why nothing was carried. */
export const CARRY_ERRORS = Object.freeze({
    DESIGN_NOT_FOUND:    "design-not-found",
    DESIGN_NOT_EDITABLE: "design-not-editable",
    DESIGN_CHANGED:      "design-changed",
    DESIGN_SAVE_FAILED:  "design-save-failed",
});

const REASONS = CARRY_SKIP_REASONS;

// $1 session id. The design the session's activity was launched from, with
// its content revision and the activity's (V60).
export const ACTIVITY_LIBRARY_DESIGN_SQL = `
    SELECT d.id, d.creator, d.design, d.content_revision, a.design_revision
    FROM activity AS a
    INNER JOIN designs AS d
        ON d.id = a.design
    WHERE a.session = $1
`;

function parseDocument(value) {
    if (typeof value === "string") {
        try {
            return JSON.parse(value);
        } catch {
            return null;
        }
    }
    return value ?? null;
}

function phasesOf(document) {
    return Array.isArray(document?.phases) ? document.phases : [];
}

function itemsOf(phase) {
    return Array.isArray(phase?.items) ? phase.items : [];
}

function itemKeysOf(phase) {
    return itemsOf(phase).map(item => item?.key);
}

// The phase with `key` removed from its services' context items.
function withoutContextItemKey(phase, key) {
    const services = phase.externalServices;
    if (!services || !Array.isArray(services.contextItemKeys)) {
        return phase;
    }
    return {
        ...phase,
        externalServices: {
            ...services,
            contextItemKeys: services.contextItemKeys.filter(candidate => candidate !== key),
        },
    };
}

// Whether the corrected phase's services' context items are empty while the
// phase's were not: an empty list means every item.
function emptiesContextItems(phase, corrected) {
    const before = phase.externalServices?.contextItemKeys;
    const after = corrected.externalServices?.contextItemKeys;
    return Array.isArray(before) && before.length > 0
        && Array.isArray(after) && after.length === 0;
}

// A text correction of one item: only the corrected fields.
function carryItemText(phase, correction, outcome) {
    const { phaseKey, itemKey } = correction;
    const items = itemsOf(phase);
    const index = items.findIndex(item => item?.key === itemKey);
    if (index < 0) {
        outcome.skip(itemKey, REASONS.ITEM_MISSING);
        return phase;
    }
    const definition = items[index].definition ?? {};
    const fields = correction.changedFields ?? [];
    const matches = fields.every(field => sameValue(definition[field], correction.before?.[field]));
    if (!matches) {
        outcome.skip(itemKey, REASONS.ITEM_CHANGED);
        return phase;
    }
    const next = { ...definition };
    for (const field of fields) {
        if (correction.after?.[field] === undefined) {
            delete next[field];
        } else {
            next[field] = structuredClone(correction.after[field]);
        }
    }
    outcome.apply({ phaseKey, itemKey });
    return {
        ...phase,
        items: items.map((item, position) => (position === index
            ? { ...item, definition: next }
            : item)),
    };
}

function carryInstructions(phase, correction, outcome) {
    if (!sameValue(phaseInstructionsOf(phase), correction.before)) {
        outcome.skipInstructions(REASONS.PHASE_CHANGED);
        return phase;
    }
    outcome.applyInstructions();
    return withPhaseHasInstructions({
        ...phase,
        instructions:            correction.after.instructions,
        instructionsContentType: correction.after.instructionsContentType,
    }, correction.after.hasInstructions);
}

// Puts each kept item that the correction removed and the design still holds
// back after the item it followed in the snapshot phase before the
// correction, or first.
function withKeptRemovals(items, kept, beforeKeys) {
    const result = [...items];
    for (const item of kept) {
        const beforeIndex = beforeKeys.indexOf(item.key);
        let at = 0;
        for (let index = beforeIndex - 1; index >= 0; index -= 1) {
            const previous = result.findIndex(candidate => candidate.key === beforeKeys[index]);
            if (previous >= 0) {
                at = previous + 1;
                break;
            }
        }
        result.splice(at, 0, item);
    }
    return result;
}

// A structural correction of a phase's items.
function carryPhaseItems(phase, correction, outcome) {
    const { beforePhase, afterPhase, itemChanges } = correction;
    const beforeItems = new Map(itemsOf(beforePhase).map(item => [item.key, item]));
    const afterItems = new Map(itemsOf(afterPhase).map(item => [item.key, item]));
    const beforeKeys = itemKeysOf(beforePhase);
    const designItems = new Map(itemsOf(phase).map(item => [item?.key, item]));
    const sameKeys = sameValue(itemKeysOf(phase), beforeKeys);

    // The design's items after the changes and removals, by key.
    const current = new Map(designItems);
    let next = phase;
    for (const { key } of itemChanges.changed) {
        const designItem = designItems.get(key);
        if (!designItem) {
            outcome.skip(key, REASONS.ITEM_MISSING);
        } else if (!sameValue(designItem, beforeItems.get(key))) {
            outcome.skip(key, REASONS.ITEM_CHANGED);
        } else {
            current.set(key, structuredClone(afterItems.get(key)));
            outcome.apply({ phaseKey: correction.phaseKey, itemKey: key });
        }
    }
    const keptRemovals = [];
    for (const key of itemChanges.removed) {
        const designItem = designItems.get(key);
        if (!designItem) {
            outcome.skip(key, REASONS.ITEM_MISSING);
        } else if (!sameValue(designItem, beforeItems.get(key))) {
            outcome.skip(key, REASONS.ITEM_CHANGED);
            keptRemovals.push(designItem);
            current.delete(key);
        } else {
            current.delete(key);
            next = withoutContextItemKey(next, key);
            outcome.apply({ phaseKey: correction.phaseKey, itemKey: key });
        }
    }

    let items;
    if (sameKeys) {
        // The design phase is the snapshot phase's shape: the corrected
        // order, with the added items, applies.
        items = itemsOf(afterPhase).map(item => (beforeItems.has(item.key)
            ? current.get(item.key)
            : structuredClone(item)));
        items = withKeptRemovals(items, keptRemovals, beforeKeys);
        for (const key of itemChanges.added) {
            outcome.apply({ phaseKey: correction.phaseKey, itemKey: key });
        }
        if (itemChanges.reordered) {
            outcome.applyOrder();
        }
    } else {
        items = itemsOf(phase)
            .filter(item => current.has(item?.key) || keptRemovals.includes(item))
            .map(item => (keptRemovals.includes(item) ? item : current.get(item.key)));
        for (const key of itemChanges.added) {
            outcome.skip(key, REASONS.PHASE_CHANGED);
        }
        if (itemChanges.reordered) {
            outcome.skipOrder(REASONS.PHASE_CHANGED);
        }
    }
    return { ...next, items };
}

// Every part of a correction, skipped for one reason.
function skipAll(correction, reason, outcome) {
    switch (correction.kind) {
    case "phase-instructions":
        outcome.skipInstructions(reason);
        return;
    case "phase-items": {
        const { added, removed, changed, reordered } = correction.itemChanges;
        for (const key of [...changed.map(item => item.key), ...removed, ...added]) {
            outcome.skip(key, reason);
        }
        if (reordered) {
            outcome.skipOrder(reason);
        }
        return;
    }
    default:
        outcome.skip(correction.itemKey, reason);
    }
}

/**
 * Applies a committed correction to a design document. Pure: the document is
 * not changed.
 *
 * @param {Object} document The library design (`ethicapp-design/v2`).
 * @param {Object} correction As helpers/activity-corrections-helper.js and
 *     helpers/activity-structural-corrections.js give it to `afterCommit`:
 *     `kind` "item-instance" or "snapshot-item" (`phaseKey`, `itemKey`,
 *     `before`, `after` definitions and `changedFields`),
 *     "phase-instructions" (`phaseKey`, `before`, `after`) or "phase-items"
 *     (`phaseKey`, `beforePhase`, `afterPhase`, `itemChanges` from
 *     classifyPhaseChange()).
 * @returns {{ document: Object, applied: Object[], skipped: Object[] }}
 *     `applied` holds `{ phaseKey, itemKey }`, `{ phaseKey, instructions: true }`
 *     or `{ phaseKey, order: true }`; `skipped` the same with a `reason`.
 */
export function applyCorrectionToDesign(document, correction) {
    const { phaseKey } = correction;
    const applied = [];
    const skipped = [];
    const outcome = {
        apply:             entry => applied.push(entry),
        applyInstructions: () => applied.push({ phaseKey, instructions: true }),
        applyOrder:        () => applied.push({ phaseKey, order: true }),
        skip:              (itemKey, reason) => skipped.push({ phaseKey, itemKey, reason }),
        skipInstructions:  reason => skipped.push({ phaseKey, instructions: true, reason }),
        skipOrder:         reason => skipped.push({ phaseKey, order: true, reason }),
    };

    const phases = phasesOf(document);
    const index = typeof phaseKey === "string"
        ? phases.findIndex(phase => phase?.key === phaseKey)
        : -1;
    if (index < 0) {
        skipAll(correction, REASONS.PHASE_MISSING, outcome);
        return { document, applied, skipped };
    }

    const phase = phases[index];
    let corrected;
    switch (correction.kind) {
    case "phase-instructions":
        corrected = carryInstructions(phase, correction, outcome);
        break;
    case "phase-items":
        corrected = carryPhaseItems(phase, correction, outcome);
        if (emptiesContextItems(phase, corrected)) {
            applied.length = 0;
            skipped.length = 0;
            skipAll(correction, REASONS.PHASE_CHANGED, outcome);
        }
        break;
    case "item-instance":
    case "snapshot-item":
        corrected = carryItemText(phase, correction, outcome);
        break;
    default:
        throw new Error(`Unknown correction kind: ${correction.kind}`);
    }
    if (applied.length === 0) {
        return { document, applied, skipped };
    }
    const next = structuredClone(document);
    next.phases[index] = structuredClone(corrected);
    return { document: next, applied, skipped };
}

async function defaultReadActivityDesign(sessionId) {
    const row = await rpg2.singleSQL({
        dbcon:     config.dbconnString,
        sql:       ACTIVITY_LIBRARY_DESIGN_SQL,
        sqlParams: [rpg2.param("plain", sessionId)],
    });
    return row?.id ? row : null;
}

/**
 * @param {Object} [dependencies]
 * @param {(sessionId: number) => Promise<{ id: number, creator: number,
 *     design: Object|string, content_revision: number,
 *     design_revision: number|null }|null>} [dependencies.readActivityDesign]
 * @param {Function} [dependencies.updateDesign] helpers/design-save.js
 * @param {{ warn: Function, error: Function }} [dependencies.logger]
 */
export function createDesignCorrectionCarrier({
    readActivityDesign = defaultReadActivityDesign,
    updateDesign = defaultUpdateDesign,
    logger = console,
} = {}) {
    /**
     * Carries a committed correction to the activity's library design.
     * Never throws: a failure is logged and answered as `design-save-failed`.
     *
     * @param {Object} correction As applyCorrectionToDesign() takes it, with
     *     `sessionId` and `teacherId`.
     * @returns {Promise<{ applied: Object[], skipped: Object[] }
     *     | { error: "design-not-found"|"design-not-editable"|"design-changed"
     *         |"design-save-failed" }>}
     */
    async function carryCorrection(correction) {
        const failed = { error: CARRY_ERRORS.DESIGN_SAVE_FAILED };
        try {
            const row = await readActivityDesign(correction.sessionId);
            if (!row) {
                return { error: CARRY_ERRORS.DESIGN_NOT_FOUND };
            }
            if (designUpdateRefusal(row, correction.teacherId)) {
                return { error: CARRY_ERRORS.DESIGN_NOT_EDITABLE };
            }
            // A first look; the save checks it again under the locks.
            const expectedRevision = Number(row.content_revision);
            if (!carryRevisionMatches(row, row, expectedRevision)) {
                return { error: CARRY_ERRORS.DESIGN_CHANGED };
            }

            const { document, applied, skipped } = applyCorrectionToDesign(
                parseDocument(row.design), correction);
            if (applied.length === 0) {
                return { applied, skipped };
            }

            const designId = Number(row.id);
            const { validation, refusal } = validateDesignForSave(document);
            const result = refusal
                ? { saved: false, refusal }
                : await updateDesign({
                    designId,
                    userId: correction.teacherId,
                    document,
                    validation,
                    carry:  { sessionId: correction.sessionId, expectedRevision },
                });
            if (result.reason === "design-changed") {
                return { error: CARRY_ERRORS.DESIGN_CHANGED };
            }
            if (!result.saved) {
                logger.warn("[design-correction-carry] The design refused the carried "
                    + "correction.", {
                    designId,
                    sessionId: correction.sessionId,
                    status:    result.refusal?.status,
                    code:      result.refusal?.body?.code ?? null,
                });
                return result.refusal?.status === 404
                    ? { error: CARRY_ERRORS.DESIGN_NOT_FOUND }
                    : failed;
            }
            return { applied, skipped };
        } catch (error) {
            logger.error("[design-correction-carry] Could not carry a correction of session "
                + `${correction.sessionId} to its design.`, error);
            return failed;
        }
    }

    return { carryCorrection };
}

const defaultDesignCorrectionCarrier = createDesignCorrectionCarrier();

/**
 * The after-commit hook of every committed correction (text, instructions or
 * structural; helpers/activity-corrections-helper.js and
 * helpers/activity-structural-corrections.js): it carries the correction to
 * the library design when the teacher asked for it (`applyToDesign`), and
 * always offers the design's analyses to the corrected activity, in the
 * background and not awaited (offerDesignAnalysesAfterCorrection(), wave 3
 * review M1), since the corrected snapshot may match an analysis that is
 * already ready. A failed offer is logged.
 *
 * @param {Object} [dependencies]
 * @param {{ carryCorrection: Function }} [dependencies.carrier]
 * @param {(args: { sessionId: number }) => Promise<unknown>} [dependencies.offerAnalyses]
 * @param {{ warn: Function }} [dependencies.logger]
 * @returns {(correction: Object) => Promise<Object|undefined>} The carry's
 *     answer, undefined when the correction is not carried.
 */
export function createAfterCorrectionCommit({
    carrier = defaultDesignCorrectionCarrier,
    offerAnalyses = offerDesignAnalysesAfterCorrection,
    logger = console,
} = {}) {
    function offer(sessionId) {
        Promise.resolve()
            .then(() => offerAnalyses({ sessionId }))
            .catch((error) => {
                logger.warn("[design-correction-carry] Could not offer the design analyses to "
                    + `the corrected activity of session ${sessionId}.`, error);
            });
    }

    return async function afterCorrectionCommit(correction) {
        const carried = correction.applyToDesign === true
            ? await carrier.carryCorrection(correction)
            : undefined;
        // After the carry, so that a carry's save is in place first.
        offer(correction.sessionId);
        return carried;
    };
}

/** createAfterCorrectionCommit() with the default carrier and offer. */
export const afterCorrectionCommit = createAfterCorrectionCommit();

export default defaultDesignCorrectionCarrier;
