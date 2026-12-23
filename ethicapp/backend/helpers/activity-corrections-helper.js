/**
 * Text corrections of a running activity (epic #1414, #1418): the activity's
 * teacher corrects the wording of an item or of a phase's instructions, at any
 * time, with or without responses, and participants are not asked to answer
 * again (epic decision 5).
 *
 * Three corrections, each in one transaction on a dedicated client:
 *
 * - an item instance (`correctItemInstance`): the instance's definition gets
 *   a new revision. Revision 1, the definition at materialization, is stored
 *   in `item_instance_revisions` (V59) on the instance's first correction,
 *   dated with the instance's `created_at`; then `item_instances.revision` is
 *   incremented, the definition written, and the new revision stored with its
 *   author and reason. The same item of the activity's design snapshot, by
 *   phase and item key, gets the new definition, so the snapshot and the
 *   instance agree. Responses keep the `item_revision` they answered
 *   (helpers/response-store.js stores the instance's revision at the time);
 * - the item of a phase not started yet (`correctSnapshotItem`), which has no
 *   instance: only the snapshot changes, and no revision is stored. The phase
 *   start materializes the corrected item at revision 1;
 * - a phase's instructions (`correctPhaseInstructions`), in the phase in
 *   progress or in one not started yet: only the snapshot changes.
 *
 * The rules:
 *
 * - each item correction must pass the item type registry's
 *   `validateCorrectedDefinition` (same type, schema and key, a valid,
 *   complete definition), and its change must be `text`
 *   (`classifyDefinitionChange`). A structural change is refused with its
 *   changed fields, so the client can offer a restart (sub-issue 06); a change
 *   of nothing writes nothing;
 * - an instructions correction must be a string, with a content type the
 *   design schema accepts or none (the phase keeps its own), and a text
 *   change of the phase (services/activity-corrections/phase-corrections.js,
 *   PHASE_TEXT_FIELDS);
 * - the corrected snapshot must pass design validation
 *   (helpers/design-validation.js, validateDesign) without an error the
 *   snapshot before it did not have, so that empty instructions, for
 *   example, are refused;
 * - nothing is corrected in a finished or archived activity, in a superseded
 *   instance, or in the instructions of a finished phase. An item instance of
 *   an earlier phase may be corrected: participants still see its text among
 *   the previous responses.
 *
 * Locks, in the order a phase start takes them
 * (helpers/phase-start-helper.js): the teacher's account row FOR SHARE while
 * it is not anonymized, then the session FOR UPDATE, then the item instance
 * and the activity's row. The instance is locked only once the session is,
 * and whether it is superseded is read under that lock, so a phase restart
 * (#1417), which locks the session first too, either commits before and the
 * correction is refused, or waits for it. Two corrections of the same activity, or a
 * correction and a phase start, run one after the other, so revisions are
 * consecutive and the snapshot is read and written whole under the lock
 * (helpers/activity-snapshot-writer.js).
 *
 * After the commit, and never undoing it: the students' cached phase content
 * is dropped, `onItemsCorrected` is sent to the students and the teacher
 * (helpers/activity-correction-notifier.js), and `afterCommit` gets the
 * correction with the definitions or instructions before and after it: the
 * extension point for carrying a correction to the library design
 * (sub-issue 06, epic decision 4), which this module does not do.
 */
import * as config from "../config/database.config.js";
import * as rpg2 from "../db/rest-pg-2.js";
import { getStatusCode } from "../../common/modules/session-status.js";
import { TEXT_CONTENT_TYPES } from "../../common/modules/text-content-types.js";
import { getItemTypeRegistry } from "../services/item-types/index.js";
import { classifyPhaseChange } from "../services/activity-corrections/phase-corrections.js";
import { validateDesign } from "./design-validation.js";
import defaultCorrectionNotifier from "./activity-correction-notifier.js";
import {
    readSnapshotForUpdate,
    snapshotItem,
    snapshotPhaseIndexByKey,
    withSnapshotItemDefinition,
    withSnapshotPhaseInstructions,
    writeSnapshot,
} from "./activity-snapshot-writer.js";

const FINISHED = getStatusCode("finished");

// A phase or item key of a v2 design: a lower-case UUID v4.
const DESIGN_KEY = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

// $1 teacher id. No row when the account is anonymized. The lock of
// helpers/phase-start-helper.js, so that forgetting the teacher (#877) and a
// correction cannot deadlock.
export const LOCK_CORRECTION_TEACHER_SQL = `
    SELECT id
    FROM users
    WHERE id = $1
      AND anonymized_at IS NULL
    FOR SHARE
`;

// $1 session id. The lock a phase start takes, with the archived flag.
export const LOCK_CORRECTION_SESSION_SQL = `
    SELECT id, creator, status, archived, current_stage
    FROM sessions
    WHERE id = $1
    FOR UPDATE
`;

// $1 session id. The session's phases (`stages`), which started ones only
// once the current phase's number is known.
export const SESSION_PHASES_SQL = `
    SELECT id, number
    FROM stages
    WHERE sesid = $1
    ORDER BY number, id
`;

// $1 item instance id, $2 session id. The instance with its phase's number,
// locked.
export const LOCK_ITEM_INSTANCE_SQL = `
    SELECT ii.id,
           ii.phase_id,
           ii.item_key,
           ii.item_type,
           ii.definition_schema,
           ii.definition,
           ii.revision,
           ii.superseded_at,
           st.number AS phase_number
    FROM item_instances AS ii
    INNER JOIN stages AS st
        ON st.id = ii.phase_id
    WHERE ii.id = $1
      AND ii.session_id = $2
    FOR UPDATE OF ii
`;

// $1 item instance id. Revision 1, the definition the instance was
// materialized with, dated when it was, while the instance is at revision 1
// and the row is missing.
export const INSERT_FIRST_REVISION_SQL = `
    INSERT INTO item_instance_revisions (
        item_instance_id, revision, definition, corrected_by, corrected_at, reason
    )
    SELECT id, 1, definition, NULL, created_at, NULL
    FROM item_instances
    WHERE id = $1
      AND revision = 1
    ON CONFLICT (item_instance_id, revision) DO NOTHING
`;

// $1 item instance id, $2 the corrected definition as JSON text.
export const CORRECT_ITEM_INSTANCE_SQL = `
    UPDATE item_instances
    SET revision = revision + 1,
        definition = $2::jsonb
    WHERE id = $1
      AND superseded_at IS NULL
    RETURNING revision
`;

// $1 item instance id, $2 revision, $3 definition as JSON text, $4 author,
// $5 reason or null. corrected_at is the transaction's now().
export const INSERT_REVISION_SQL = `
    INSERT INTO item_instance_revisions (
        item_instance_id, revision, definition, corrected_by, reason
    )
    VALUES ($1, $2, $3::jsonb, $4, $5)
`;

function parseJson(value) {
    if (typeof value === "string") {
        try {
            return JSON.parse(value);
        } catch {
            return null;
        }
    }
    return value ?? null;
}

/**
 * How a route names a phase: a `stages` id (a positive integer) for a phase
 * that started, or the snapshot phase's key (a v2 design key), which also
 * names a phase not started yet. Null for anything else.
 * @param {unknown} value
 * @returns {{ phaseId: number }|{ phaseKey: string }|null}
 */
export function phaseReferenceOf(value) {
    if (typeof value === "string" && DESIGN_KEY.test(value)) {
        return { phaseKey: value };
    }
    const number = Number(value);
    return typeof value !== "boolean" && Number.isSafeInteger(number) && number > 0
        ? { phaseId: number }
        : null;
}

/** Whether `value` is a v2 design key (a lower-case UUID v4). */
export function isDesignKey(value) {
    return typeof value === "string" && DESIGN_KEY.test(value);
}

/**
 * Where a phase of the snapshot stands. Pure.
 *
 * `phases` are the session's `stages` rows; only those numbered up to the
 * current phase's started (a phase start removes any other). The phase is
 * found by its stage id, which must be a started phase of the session, or by
 * its key in the snapshot.
 *
 * @param {{ design: Object, phases: Array<{id: number|string, number: number|string}>,
 *     currentPhaseId: number|string|null }} activity
 * @param {{ phaseId: number }|{ phaseKey: string }} reference
 * @returns {{ index: number, number: number, key: string|null, phaseId: number|null,
 *     state: "finished"|"current"|"pending" }|null} `phaseId` is the stage id
 *     of a started phase, null for a phase not started; null when there is no
 *     such phase.
 */
export function locateSnapshotPhase({ design, phases, currentPhaseId }, reference) {
    const stages = phases.map(phase => ({ id: Number(phase.id), number: Number(phase.number) }));
    const current = currentPhaseId === null || currentPhaseId === undefined
        ? null
        : stages.find(stage => stage.id === Number(currentPhaseId)) ?? null;
    const currentNumber = current ? current.number : 0;
    const started = stages.filter(stage => stage.number <= currentNumber);
    const designPhases = Array.isArray(design?.phases) ? design.phases : [];

    let index;
    if (reference?.phaseKey !== undefined) {
        index = snapshotPhaseIndexByKey(design, reference.phaseKey);
    } else {
        const stage = started.find(candidate => candidate.id === reference?.phaseId);
        index = stage ? stage.number - 1 : -1;
    }
    if (index < 0 || index >= designPhases.length) {
        return null;
    }

    const number = index + 1;
    const stage = started.find(candidate => candidate.number === number) ?? null;
    let state = "pending";
    if (number < currentNumber) {
        state = "finished";
    } else if (number === currentNumber) {
        state = "current";
    }
    return {
        index,
        number,
        key:     typeof designPhases[index]?.key === "string" ? designPhases[index].key : null,
        phaseId: stage ? stage.id : null,
        state,
    };
}

/**
 * Deletes the keys that match each glob pattern, with SCAN and UNLINK. The
 * client's key prefix (db/redis.js sets one) is added to the patterns, which
 * SCAN does not prefix, and taken off the keys it returns, which UNLINK
 * prefixes again.
 * @param {{ scan: Function, unlink: Function, options?: { keyPrefix?: string } }} redis
 * @param {string[]} patterns
 * @returns {Promise<number>} How many keys were unlinked.
 */
export async function unlinkMatchingKeysWith(redis, patterns) {
    const prefix = redis.options?.keyPrefix ?? "";
    let unlinked = 0;
    for (const pattern of patterns) {
        let cursor = "0";
        do {
            const [next, keys] = await redis.scan(cursor, "MATCH", `${prefix}${pattern}`,
                "COUNT", 200);
            cursor = String(next);
            const names = keys.map(key => (prefix && key.startsWith(prefix)
                ? key.slice(prefix.length)
                : key));
            if (names.length > 0) {
                unlinked += Number(await redis.unlink(...names)) || 0;
            }
        } while (cursor !== "0");
    }
    return unlinked;
}

/**
 * The students' cached content of a session that holds item and instruction
 * text: the descriptor and the phase list (the instructions, from the
 * snapshot), every `tasks:<sessionId>:phases:*` key (the items of the listed
 * phases) and every `phase:<phaseId>:*` key of the given phases (a phase's
 * tasks and its groups' previous responses, which carry the earlier phases'
 * items).
 *
 * Written here until sub-issue 03 (#1417) merges its
 * `invalidateCachedStudentPhaseContent` (wave 2 contract 3); this lane then
 * switches its default to that function. Loaded on first use: the student
 * state module opens a Redis connection when it is imported.
 * @param {number} sessionId
 * @param {{ phaseIds?: number[] }} [scope] The session's started phases.
 */
export async function invalidateStudentPhaseContentLocally(sessionId, { phaseIds = [] } = {}) {
    const [studentState, { default: redisClient }] = await Promise.all([
        import("./student-activity-state-helper.js"),
        import("../db/redis.js"),
    ]);
    const id = Number(sessionId);
    await studentState.invalidateCachedStudentPhaseState(id);
    await unlinkMatchingKeysWith(redisClient, [
        `tasks:${id}:phases:*`,
        ...phaseIds.map(phaseId => `phase:${Number(phaseId)}:*`),
    ]);
}

async function defaultConnect() {
    const db = await rpg2.getDBInstance(config.dbconnString);
    return db.connect();
}

function changeOf(change) {
    return { kind: change.kind, changedFields: [...change.changedFields] };
}

/**
 * @param {Object} [dependencies]
 * @param {() => Promise<{ query: Function, release: Function }>} [dependencies.connect]
 *        Checks out a `pg` client for the transaction.
 * @param {(sessionId: number, scope: { phaseIds: number[] }) => Promise<void>}
 *        [dependencies.invalidateStudentPhaseContent] Drops the students'
 *        cached phase content (wave 2 contract 3).
 * @param {(sessionId: number, correction: Object) => void}
 *        [dependencies.notifyItemsCorrected] Sends `onItemsCorrected`
 *        (helpers/activity-correction-notifier.js).
 * @param {(correction: Object) => Promise<void>|void} [dependencies.afterCommit]
 *        Gets each committed correction, as `correction` in the results below,
 *        with `before` and `after`; for sub-issue 06. Its failure is logged.
 * @param {{ validateCorrectedDefinition: Function, classifyDefinitionChange: Function }}
 *        [dependencies.itemTypes] The item type registry; the default one when
 *        omitted.
 * @param {{ error: Function }} [dependencies.logger]
 */
export function createActivityCorrector({
    connect = defaultConnect,
    invalidateStudentPhaseContent = invalidateStudentPhaseContentLocally,
    notifyItemsCorrected = (sessionId, correction) =>
        defaultCorrectionNotifier.itemsCorrected(sessionId, correction),
    afterCommit = async () => {},
    itemTypes = null,
    logger = console,
} = {}) {
    const registry = () => itemTypes ?? getItemTypeRegistry();

    // Locks the teacher and the session, and reads what every correction
    // checks. A refusal is `{ refusal }`.
    async function lockActivity(client, { sessionId, teacherId }) {
        const teacher = await client.query(LOCK_CORRECTION_TEACHER_SQL, [teacherId]);
        if (teacher.rows.length === 0) {
            return { refusal: { status: "not_found" } };
        }
        const { rows: [session] } = await client.query(LOCK_CORRECTION_SESSION_SQL, [sessionId]);
        if (!session || Number(session.creator) !== teacherId) {
            return { refusal: { status: "not_found" } };
        }
        if (Number(session.status) === FINISHED) {
            return { refusal: { status: "finished" } };
        }
        if (session.archived === true) {
            return { refusal: { status: "archived" } };
        }
        const snapshot = await readSnapshotForUpdate(client, sessionId);
        if (!snapshot) {
            return { refusal: { status: "not_launched" } };
        }
        const { rows: phases } = await client.query(SESSION_PHASES_SQL, [sessionId]);
        return {
            design:         snapshot.design,
            phases,
            currentPhaseId: session.current_stage,
        };
    }

    // The validation of a corrected item: a refusal, or the change.
    function checkItemCorrection(before, definition) {
        const checked = registry().validateCorrectedDefinition(before.type, before, { definition });
        if (!checked.ok) {
            return { refusal: { status: "invalid", errors: checked.errors } };
        }
        if (checked.change.kind === "structural") {
            return {
                refusal: {
                    status:        "structural",
                    changedFields: [...checked.change.changedFields],
                },
            };
        }
        return { change: changeOf(checked.change) };
    }

    // The errors of design validation (helpers/design-validation.js) that the
    // corrected snapshot has and the snapshot before it did not: a launched
    // snapshot was complete, and a correction may not make it less so, such
    // as instructions left empty. Errors it already had, from rules added
    // after its launch, do not block a correction.
    function newDesignErrors(before, after) {
        const options = { registry: registry() };
        const errorsOf = design => {
            const { shapeErrors, completenessErrors } = validateDesign(design, options);
            return [...shapeErrors, ...completenessErrors];
        };
        const signature = error => `${error.code}\u0000${error.path}`;
        const known = new Set(errorsOf(before).map(signature));
        return errorsOf(after).filter(error => !known.has(signature(error)));
    }

    // A refusal when the corrected snapshot does not validate, else null.
    function snapshotRefusal(before, after) {
        const errors = newDesignErrors(before, after);
        return errors.length > 0 ? { status: "invalid", errors } : null;
    }

    // Runs `work(client)` in a transaction. `work` resolves to
    // `{ outcome, commit }`; a refusal or an unchanged correction is rolled
    // back, so nothing is written.
    async function inTransaction(work) {
        const client = await connect();
        try {
            await client.query("BEGIN");
            const { outcome, commit } = await work(client);
            await client.query(commit ? "COMMIT" : "ROLLBACK");
            return outcome;
        } catch (error) {
            await client.query("ROLLBACK").catch(() => {});
            throw error;
        } finally {
            client.release();
        }
    }

    // After the commit: caches, event, hook. Failures are logged.
    async function announce(correction) {
        const { sessionId } = correction;
        try {
            await invalidateStudentPhaseContent(sessionId, {
                phaseIds: correction.startedPhaseIds,
            });
        } catch (error) {
            logger.error("[activity-corrections] Could not drop the cached student phase "
                + `content of session ${sessionId}.`, error);
        }
        try {
            await notifyItemsCorrected(sessionId, {
                phaseId:               correction.phaseId,
                phaseNumber:           correction.phaseNumber,
                items:                 correction.items,
                instructionsCorrected: correction.instructionsCorrected,
            });
        } catch (error) {
            logger.error("[activity-corrections] Could not notify the students and the "
                + `teacher of session ${sessionId}.`, error);
        }
        try {
            await afterCommit(correction);
        } catch (error) {
            logger.error("[activity-corrections] The after-commit hook failed for session "
                + `${sessionId}.`, error);
        }
    }

    const refuse = outcome => ({ outcome, commit: false });

    // The ids of the session's started phases, whose cached content holds
    // item text.
    function startedPhaseIds({ phases, currentPhaseId }) {
        const current = phases.find(phase => Number(phase.id) === Number(currentPhaseId));
        const currentNumber = current ? Number(current.number) : 0;
        return phases
            .filter(phase => Number(phase.number) <= currentNumber)
            .map(phase => Number(phase.id));
    }

    /**
     * Corrects the definition of an item instance.
     *
     * @param {{ sessionId: number, itemInstanceId: number, teacherId: number,
     *     definition: Object, reason?: string|null }} request
     * @returns {Promise<
     *     { status: "corrected"|"unchanged", sessionId: number, phaseId: number,
     *       phaseNumber: number, phaseKey: string|null,
     *       itemInstance: { id: number, itemKey: string, revision: number,
     *         definition: Object },
     *       change: { kind: "text"|"none", changedFields: string[] },
     *       before: Object|null }
     *   | { status: "invalid", errors: Object[] }
     *   | { status: "structural", changedFields: string[] }
     *   | { status: "not_found"|"item_not_found"|"not_launched"|"finished"|"archived"
     *       |"superseded" }>} `before` is the definition the correction
     *     replaced, null when unchanged.
     */
    async function correctItemInstance({
        sessionId, itemInstanceId, teacherId, definition, reason = null,
    }) {
        const request = {
            sessionId:      Number(sessionId),
            itemInstanceId: Number(itemInstanceId),
            teacherId:      Number(teacherId),
        };
        let correction = null;
        const outcome = await inTransaction(async (client) => {
            const activity = await lockActivity(client, request);
            if (activity.refusal) {
                return refuse(activity.refusal);
            }
            const { rows: [instance] } = await client.query(LOCK_ITEM_INSTANCE_SQL,
                [request.itemInstanceId, request.sessionId]);
            if (!instance) {
                return refuse({ status: "item_not_found" });
            }
            if (instance.superseded_at !== null && instance.superseded_at !== undefined) {
                return refuse({ status: "superseded" });
            }

            const before = {
                key:              instance.item_key,
                type:             instance.item_type,
                definitionSchema: instance.definition_schema,
                definition:       parseJson(instance.definition),
            };
            const checked = checkItemCorrection(before, definition);
            if (checked.refusal) {
                return refuse(checked.refusal);
            }

            const phaseId = Number(instance.phase_id);
            const phaseNumber = Number(instance.phase_number);
            const phaseIndex = phaseNumber - 1;
            const phaseKey = activity.design.phases?.[phaseIndex]?.key ?? null;
            const result = {
                sessionId:    request.sessionId,
                phaseId,
                phaseNumber,
                phaseKey,
                change:       checked.change,
                itemInstance: {
                    id:         request.itemInstanceId,
                    itemKey:    instance.item_key,
                    revision:   Number(instance.revision),
                    definition: before.definition,
                },
            };
            if (checked.change.kind === "none") {
                return refuse({ status: "unchanged", ...result, before: null });
            }
            const design = withSnapshotItemDefinition(activity.design,
                { phaseIndex, itemKey: instance.item_key, definition });
            const invalidSnapshot = snapshotRefusal(activity.design, design);
            if (invalidSnapshot) {
                return refuse(invalidSnapshot);
            }

            await client.query(INSERT_FIRST_REVISION_SQL, [request.itemInstanceId]);
            const { rows: [updated] } = await client.query(CORRECT_ITEM_INSTANCE_SQL,
                [request.itemInstanceId, JSON.stringify(definition)]);
            const revision = Number(updated.revision);
            await client.query(INSERT_REVISION_SQL, [
                request.itemInstanceId,
                revision,
                JSON.stringify(definition),
                request.teacherId,
                reason,
            ]);
            await writeSnapshot(client, request.sessionId, design);

            correction = {
                kind:                  "item-instance",
                sessionId:             request.sessionId,
                teacherId:             request.teacherId,
                phaseId,
                phaseNumber,
                phaseKey,
                itemKey:               instance.item_key,
                items:                 [{ itemInstanceId: request.itemInstanceId, revision }],
                instructionsCorrected: false,
                before:                before.definition,
                after:                 definition,
                reason,
                startedPhaseIds:       startedPhaseIds(activity),
            };
            return {
                outcome: {
                    status:       "corrected",
                    ...result,
                    itemInstance: { ...result.itemInstance, revision, definition },
                    before:       before.definition,
                },
                commit: true,
            };
        });
        if (correction) {
            await announce(correction);
        }
        return outcome;
    }

    /**
     * Corrects the definition of an item of a phase not started yet, in the
     * snapshot only. `reason` is not stored: there is no revision.
     *
     * @param {{ sessionId: number, phase: { phaseId: number }|{ phaseKey: string },
     *     itemKey: string, teacherId: number, definition: Object }} request
     * @returns {Promise<
     *     { status: "corrected"|"unchanged", sessionId: number, phaseId: null,
     *       phaseNumber: number, phaseKey: string|null,
     *       item: { key: string, type: string, definitionSchema: string,
     *         definition: Object },
     *       change: { kind: "text"|"none", changedFields: string[] },
     *       before: Object|null }
     *   | { status: "invalid", errors: Object[] }
     *   | { status: "structural", changedFields: string[] }
     *   | { status: "not_found"|"phase_not_found"|"item_not_found"|"not_launched"
     *       |"finished"|"archived"|"phase_started" }>}
     */
    async function correctSnapshotItem({ sessionId, phase, itemKey, teacherId, definition }) {
        const request = { sessionId: Number(sessionId), teacherId: Number(teacherId) };
        let correction = null;
        const outcome = await inTransaction(async (client) => {
            const activity = await lockActivity(client, request);
            if (activity.refusal) {
                return refuse(activity.refusal);
            }
            const located = locateSnapshotPhase(activity, phase);
            if (!located) {
                return refuse({ status: "phase_not_found" });
            }
            if (located.state !== "pending") {
                return refuse({ status: "phase_started", phaseId: located.phaseId });
            }
            const item = snapshotItem(activity.design, located.index, itemKey);
            if (!item) {
                return refuse({ status: "item_not_found" });
            }
            const checked = checkItemCorrection(item, definition);
            if (checked.refusal) {
                return refuse(checked.refusal);
            }

            const result = {
                sessionId:   request.sessionId,
                phaseId:     null,
                phaseNumber: located.number,
                phaseKey:    located.key,
                change:      checked.change,
            };
            const itemOf = itemDefinition => ({
                key:              item.key,
                type:             item.type,
                definitionSchema: item.definitionSchema,
                definition:       itemDefinition,
            });
            if (checked.change.kind === "none") {
                return refuse({
                    status: "unchanged", ...result, item: itemOf(item.definition), before: null,
                });
            }

            const design = withSnapshotItemDefinition(activity.design,
                { phaseIndex: located.index, itemKey, definition });
            const invalidSnapshot = snapshotRefusal(activity.design, design);
            if (invalidSnapshot) {
                return refuse(invalidSnapshot);
            }
            await writeSnapshot(client, request.sessionId, design);
            correction = {
                kind:                  "snapshot-item",
                sessionId:             request.sessionId,
                teacherId:             request.teacherId,
                phaseId:               null,
                phaseNumber:           located.number,
                phaseKey:              located.key,
                itemKey,
                items:                 [],
                instructionsCorrected: false,
                before:                item.definition,
                after:                 definition,
                reason:                null,
                startedPhaseIds:       startedPhaseIds(activity),
            };
            return {
                outcome: {
                    status: "corrected",
                    ...result,
                    item:   itemOf(definition),
                    before: item.definition,
                },
                commit: true,
            };
        });
        if (correction) {
            await announce(correction);
        }
        return outcome;
    }

    /**
     * Corrects the instructions of the phase in progress or of a phase not
     * started yet, in the snapshot. An `instructionsContentType` of undefined
     * keeps the phase's; the caller checks that a given one is a content type
     * the design schema accepts.
     *
     * @param {{ sessionId: number, phase: { phaseId: number }|{ phaseKey: string },
     *     teacherId: number, instructions: string,
     *     instructionsContentType?: string }} request
     * @returns {Promise<
     *     { status: "corrected"|"unchanged", sessionId: number, phaseId: number|null,
     *       phaseNumber: number, phaseKey: string|null, instructions: string,
     *       instructionsContentType: string,
     *       change: { kind: "text"|"none", changedFields: string[] },
     *       before: { instructions: string, instructionsContentType: string }|null }
     *   | { status: "invalid", errors: Object[] }
     *   | { status: "not_found"|"phase_not_found"|"not_launched"|"finished"|"archived"
     *       |"phase_finished" }>}
     */
    async function correctPhaseInstructions({
        sessionId, phase, teacherId, instructions, instructionsContentType,
    }) {
        if (typeof instructions !== "string" || (instructionsContentType !== undefined
            && !TEXT_CONTENT_TYPES.includes(instructionsContentType))) {
            return {
                status: "invalid",
                errors: [{
                    code: "invalid-instructions",
                    path: typeof instructions === "string"
                        ? "instructionsContentType"
                        : "instructions",
                }],
            };
        }
        const request = { sessionId: Number(sessionId), teacherId: Number(teacherId) };
        let correction = null;
        const outcome = await inTransaction(async (client) => {
            const activity = await lockActivity(client, request);
            if (activity.refusal) {
                return refuse(activity.refusal);
            }
            const located = locateSnapshotPhase(activity, phase);
            if (!located) {
                return refuse({ status: "phase_not_found" });
            }
            if (located.state === "finished") {
                return refuse({ status: "phase_finished" });
            }

            const beforePhase = activity.design.phases[located.index];
            const design = withSnapshotPhaseInstructions(activity.design, located.index,
                { instructions, instructionsContentType });
            const afterPhase = design.phases[located.index];
            const change = classifyPhaseChange(beforePhase, afterPhase, { registry: registry() });
            if (change.kind !== "text" && change.kind !== "none") {
                return refuse({ status: "invalid", errors: change.refusals });
            }

            const textOf = source => ({
                instructions: typeof source.instructions === "string"
                    ? source.instructions
                    : "",
                instructionsContentType: source.instructionsContentType ?? "text/plain",
            });
            const result = {
                sessionId:   request.sessionId,
                phaseId:     located.phaseId,
                phaseNumber: located.number,
                phaseKey:    located.key,
                change:      { kind: change.kind, changedFields: [...change.changedFields] },
            };
            if (change.kind === "none") {
                return refuse({
                    status: "unchanged", ...result, ...textOf(beforePhase), before: null,
                });
            }

            const invalidSnapshot = snapshotRefusal(activity.design, design);
            if (invalidSnapshot) {
                return refuse(invalidSnapshot);
            }
            await writeSnapshot(client, request.sessionId, design);
            correction = {
                kind:                  "phase-instructions",
                sessionId:             request.sessionId,
                teacherId:             request.teacherId,
                phaseId:               located.phaseId,
                phaseNumber:           located.number,
                phaseKey:              located.key,
                items:                 [],
                instructionsCorrected: true,
                before:                textOf(beforePhase),
                after:                 textOf(afterPhase),
                reason:                null,
                startedPhaseIds:       startedPhaseIds(activity),
            };
            return {
                outcome: {
                    status: "corrected",
                    ...result,
                    ...textOf(afterPhase),
                    before: textOf(beforePhase),
                },
                commit: true,
            };
        });
        if (correction) {
            await announce(correction);
        }
        return outcome;
    }

    return { correctItemInstance, correctSnapshotItem, correctPhaseInstructions };
}

const defaultActivityCorrector = createActivityCorrector();

export default defaultActivityCorrector;
