/**
 * Writes an activity's design snapshot (`activity.design_snapshot`, #1368)
 * after launch (epic #1414). Launch is the only other writer
 * (helpers/activity-launch-helper.js); every reader goes through
 * helpers/activity-design.js, which reads the snapshot as stored.
 *
 * The caller runs these functions inside its own transaction, on its own
 * client, with the session already locked FOR UPDATE, the lock a phase start
 * takes (helpers/phase-start-helper.js). Reading the snapshot again under that
 * lock, changing it and writing it back is then safe from a concurrent
 * correction or phase start, which wait for the session.
 *
 * The pure functions return a new document and never change the one they
 * receive. They change only what they are asked to: an item's definition by
 * phase and item key, a phase's instructions, or a whole phase. Whether the
 * change is allowed is for the caller: the item type registry and
 * services/activity-corrections/phase-corrections.js classify it.
 *
 * Its users:
 *
 * - text corrections of item instances, of items of a phase not started and
 *   of a phase's instructions (helpers/activity-corrections-helper.js,
 *   #1418), through withSnapshotItemDefinition() and
 *   withSnapshotPhaseInstructions();
 * - structural corrections of a phase's items
 *   (helpers/activity-structural-corrections.js, #1420), through
 *   withSnapshotPhase(), which for the phase in progress write the snapshot
 *   in the transaction that restarts the phase
 *   (helpers/phase-restart-helper.js).
 */
import { withPhaseHasInstructions } from "../../common/modules/phase-instructions.js";

// $1 session id. The snapshot of the session's activity, its row locked. A
// session has at most one activity (V57). Run after the session's lock, in
// the order a phase start locks them.
export const LOCK_ACTIVITY_SNAPSHOT_SQL = `
    SELECT id, design_snapshot
    FROM activity
    WHERE session = $1
    FOR UPDATE
`;

// $1 session id, $2 the new snapshot as JSON text. The schema version is not
// written: a correction keeps the document's `schemaVersion`, which V56's
// activity_design_snapshot_check ties to `design_schema_version`.
export const WRITE_ACTIVITY_SNAPSHOT_SQL = `
    UPDATE activity
    SET design_snapshot = $2::jsonb
    WHERE session = $1
    RETURNING id
`;

/** The snapshot cannot take the change: it has no such phase or item. */
export class SnapshotTargetError extends Error {
    /**
     * @param {string} message
     * @param {{ phaseIndex?: number, itemKey?: string }} [target]
     */
    constructor(message, target = {}) {
        super(message);
        this.name = "SnapshotTargetError";
        this.target = target;
    }
}

function parseDocument(value) {
    if (typeof value === "string") {
        try {
            return JSON.parse(value);
        } catch {
            return null;
        }
    }
    return value && typeof value === "object" && !Array.isArray(value) ? value : null;
}

function phasesOf(design) {
    return Array.isArray(design?.phases) ? design.phases : [];
}

function phaseAt(design, phaseIndex) {
    const phase = Number.isSafeInteger(phaseIndex) ? phasesOf(design)[phaseIndex] : undefined;
    if (!phase || typeof phase !== "object") {
        throw new SnapshotTargetError(`The snapshot has no phase at index ${phaseIndex}.`,
            { phaseIndex });
    }
    return phase;
}

/**
 * The index (from 0) of the snapshot's phase with key `phaseKey`, or -1.
 * @param {Object|null} design
 * @param {string} phaseKey
 * @returns {number}
 */
export function snapshotPhaseIndexByKey(design, phaseKey) {
    return phasesOf(design).findIndex(phase => phase?.key === phaseKey);
}

/**
 * The item with key `itemKey` of the snapshot's phase at `phaseIndex`, or
 * null.
 * @param {Object|null} design
 * @param {number} phaseIndex
 * @param {string} itemKey
 * @returns {Object|null}
 */
export function snapshotItem(design, phaseIndex, itemKey) {
    const phase = phasesOf(design)[phaseIndex];
    const items = Array.isArray(phase?.items) ? phase.items : [];
    return items.find(item => item?.key === itemKey) ?? null;
}

/**
 * The document with the phase at `phaseIndex` replaced by `phase`, as given.
 * For sub-issue 06, whose corrected phase was classified and validated first.
 * @param {Object} design
 * @param {number} phaseIndex
 * @param {Object} phase
 * @returns {Object} A new document.
 * @throws {SnapshotTargetError} when the snapshot has no such phase.
 */
export function withSnapshotPhase(design, phaseIndex, phase) {
    phaseAt(design, phaseIndex);
    const next = structuredClone(design);
    next.phases[phaseIndex] = structuredClone(phase);
    return next;
}

/**
 * The document with the definition of the item with key `itemKey`, in the
 * phase at `phaseIndex`, replaced by `definition`. The item's key, type and
 * definition schema stay.
 * @param {Object} design
 * @param {{ phaseIndex: number, itemKey: string, definition: Object }} change
 * @returns {Object} A new document.
 * @throws {SnapshotTargetError} when the snapshot has no such phase or item.
 */
export function withSnapshotItemDefinition(design, { phaseIndex, itemKey, definition }) {
    phaseAt(design, phaseIndex);
    if (!snapshotItem(design, phaseIndex, itemKey)) {
        throw new SnapshotTargetError(
            `The snapshot's phase at index ${phaseIndex} has no item ${itemKey}.`,
            { phaseIndex, itemKey },
        );
    }
    const next = structuredClone(design);
    const item = next.phases[phaseIndex].items.find(candidate => candidate?.key === itemKey);
    item.definition = structuredClone(definition);
    return next;
}

/**
 * The document with the instructions of the phase at `phaseIndex` replaced.
 * An `instructionsContentType` of undefined keeps the phase's, and so does a
 * `hasInstructions` of undefined; a boolean one turns the phase's
 * instructions on or off (#1491), written as
 * common/modules/phase-instructions.js writes it.
 * @param {Object} design
 * @param {number} phaseIndex
 * @param {{ instructions: string, instructionsContentType?: string,
 *     hasInstructions?: boolean }} text
 * @returns {Object} A new document.
 * @throws {SnapshotTargetError} when the snapshot has no such phase.
 */
export function withSnapshotPhaseInstructions(design, phaseIndex, {
    instructions,
    instructionsContentType,
    hasInstructions,
}) {
    let phase = { ...phaseAt(design, phaseIndex), instructions };
    if (instructionsContentType !== undefined) {
        phase.instructionsContentType = instructionsContentType;
    }
    if (hasInstructions !== undefined) {
        phase = withPhaseHasInstructions(phase, hasInstructions);
    }
    return withSnapshotPhase(design, phaseIndex, phase);
}

/**
 * Reads the snapshot of the session's activity, its row locked FOR UPDATE.
 * Run inside the caller's transaction, after the session's lock.
 * @param {{ query: Function }} client
 * @param {number} sessionId
 * @returns {Promise<{ activityId: number, design: Object }|null>} null when
 *          the session has no activity or its snapshot is not a document.
 */
export async function readSnapshotForUpdate(client, sessionId) {
    const { rows: [row] } = await client.query(LOCK_ACTIVITY_SNAPSHOT_SQL, [sessionId]);
    const design = parseDocument(row?.design_snapshot);
    return row && design ? { activityId: Number(row.id), design } : null;
}

/**
 * Writes the snapshot of the session's activity. Run inside the caller's
 * transaction, after readSnapshotForUpdate().
 * @param {{ query: Function }} client
 * @param {number} sessionId
 * @param {Object} design
 * @returns {Promise<void>}
 * @throws {Error} when the session has no activity.
 */
export async function writeSnapshot(client, sessionId, design) {
    const { rows } = await client.query(WRITE_ACTIVITY_SNAPSHOT_SQL,
        [sessionId, JSON.stringify(design)]);
    if (rows.length !== 1) {
        throw new Error(`Session ${sessionId} has no activity whose snapshot can be written.`);
    }
}

/**
 * Reads the locked snapshot, applies `change` to it and writes the result,
 * in the caller's transaction with the session locked.
 * @param {{ query: Function }} client
 * @param {number} sessionId
 * @param {(design: Object) => Object} change Returns the new document; it may
 *        throw SnapshotTargetError.
 * @returns {Promise<{ before: Object, after: Object }>}
 * @throws {Error} when the session has no activity with a snapshot.
 */
export async function updateSnapshot(client, sessionId, change) {
    const current = await readSnapshotForUpdate(client, sessionId);
    if (!current) {
        throw new Error(`Session ${sessionId} has no activity with a design snapshot.`);
    }
    const after = change(current.design);
    await writeSnapshot(client, sessionId, after);
    return { before: current.design, after };
}
