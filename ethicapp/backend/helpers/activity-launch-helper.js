import * as config from "../config/database.config.js";
import * as rpg2 from "../db/rest-pg-2.js";
import {
    copyDesignAnalysesAtLaunch,
    offerDesignAnalysesAfterLaunch,
    prepareDesignAnalysesCopy,
} from "./activity-design-analyses.js";
import { DESIGN_INCOMPLETE_CODE } from "./activity-owner-helper.js";
import { pinSessionPolicy as defaultPinSessionPolicy } from "./ai-service-policy.js";
import { TIME_MODES, launchTimeMode } from "./session-time-mode.js";

async function defaultConnect() {
    const db = await rpg2.getDBInstance(config.dbconnString);
    return db.connect();
}

/**
 * Thrown by launchActivity when the design is no longer complete once the
 * launch transaction holds its row: a save committed an incomplete document
 * after the route's check (requireLaunchableDesign). Nothing is left behind.
 */
export class DesignIncompleteAtLaunchError extends Error {
    constructor(designId) {
        super(`Design ${designId} is not complete and cannot be launched.`);
        this.name = "DesignIncompleteAtLaunchError";
        this.code = DESIGN_INCOMPLETE_CODE;
    }
}

/**
 * The 409 answer of POST /activities for DesignIncompleteAtLaunchError: the
 * same as requireLaunchableDesign's for an incomplete design.
 * @returns {{ status: number, body: { error: string, code: string } }}
 */
export function designIncompleteAtLaunchRefusal() {
    return {
        status: 409,
        body:   {
            error: "This design is not complete and cannot be launched.",
            code:  DESIGN_INCOMPLETE_CODE,
        },
    };
}

export const SESSION_ALREADY_LAUNCHED_CODE = "SESSION_ALREADY_LAUNCHED";

/**
 * Thrown by launchActivity when the session already has an activity of
 * another design: a session is launched once (epic #1364, review of wave 2).
 * Nothing is changed.
 */
export class SessionAlreadyLaunchedError extends Error {
    constructor(sessionId) {
        super(`Session ${sessionId} already has an activity with another design.`);
        this.name = "SessionAlreadyLaunchedError";
        this.code = SESSION_ALREADY_LAUNCHED_CODE;
    }
}

/**
 * The 409 answer of POST /activities for SessionAlreadyLaunchedError.
 * @returns {{ status: number, body: { error: string, code: string } }}
 */
export function sessionAlreadyLaunchedRefusal() {
    return {
        status: 409,
        body:   {
            error: "This session already has an activity with another design.",
            code:  SESSION_ALREADY_LAUNCHED_CODE,
        },
    };
}

// The schema versions a design snapshot can carry, as V56's
// activity_design_snapshot_check accepts them.
const DESIGN_SCHEMA_VERSION_PATTERN = /^ethicapp-design\/v[1-9][0-9]*$/u;

/**
 * The snapshot an activity launched from `document` stores (#1368): the
 * design's document as the launch read it, and its `schemaVersion`. A
 * document without a design schema version has no snapshot (both null), and
 * the launch refuses it as incomplete, since every activity needs one (V57).
 * A save stores only v2 documents and the v2 cutover leaves no complete v1
 * design, so no stored design should be refused that way.
 * @param {unknown} document The stored `designs.design`.
 * @returns {{ snapshot: Object|null, schemaVersion: string|null }}
 */
export function designSnapshotOf(document) {
    const schemaVersion = document && typeof document === "object" && !Array.isArray(document)
        ? document.schemaVersion
        : undefined;
    if (typeof schemaVersion !== "string" || !DESIGN_SCHEMA_VERSION_PATTERN.test(schemaVersion)) {
        return { snapshot: null, schemaVersion: null };
    }
    return { snapshot: document, schemaVersion };
}

function positiveIdOrNull(value) {
    const id = Number(value);
    return Number.isSafeInteger(id) && id > 0 ? id : null;
}

// The savepoint that isolates the copy of the design analyses.
const ANALYSES_COPY_SAVEPOINT = "launch_design_analyses_copy";

/**
 * Copies the design analyses inside a savepoint: a failure rolls back the
 * copy only, and the launch goes on without copies. Returns the service ids
 * to offer once the launch commits: the ones the copy deferred, or null (all
 * of them) when it failed.
 */
async function copyAnalysesInSavepoint(client, copyDesignAnalyses, args) {
    await client.query(`SAVEPOINT ${ANALYSES_COPY_SAVEPOINT};`);
    try {
        const result = await copyDesignAnalyses(client, args);
        await client.query(`RELEASE SAVEPOINT ${ANALYSES_COPY_SAVEPOINT};`);
        return Array.isArray(result?.deferred) ? result.deferred : [];
    } catch (error) {
        console.error("[activity-launch] Could not copy the design analyses; the activity is "
            + "launched without them and they are offered once it commits.", {
            activityId: args.activityId,
            designId:   args.designId,
            error:      error?.message || "Unknown error",
        });
        // A failure here leaves the transaction unusable, and the launch
        // rolls back entirely.
        await client.query(`ROLLBACK TO SAVEPOINT ${ANALYSES_COPY_SAVEPOINT};`);
        return null;
    }
}

/**
 * Launches an activity in one transaction: pins the session to the current AI
 * service policy version, assigns the session code (only if it has none yet),
 * stores the AI services switch (#970) and the time mode (#1109), creates the
 * `activity` row with the design's snapshot (#1368), copies the design
 * analyses ready for it (#1369, helpers/activity-design-analyses.js). The
 * `activity` row is also what marks the design as in use (epic #1364,
 * decision D). Any failure rolls back all of it, except a failure of the
 * analyses copy, which rolls back the copy only.
 *
 * A session is launched once (epic #1364, review of wave 2). The transaction
 * first locks the session's row, then reads its activity in a statement of
 * its own, so a launch that waited for another one sees it:
 * - an activity of the same design makes the launch a retry: it changes and
 *   creates nothing, and returns the existing activity, with the pin, the AI
 *   services switch and the time mode of the first launch;
 * - an activity of another design refuses it with
 *   SessionAlreadyLaunchedError.
 * The unique index on `activity(session)` (V57) makes the rule hold in the
 * database too.
 *
 * The design's row is read FOR UPDATE, and the launch goes on only while its
 * stored completeness (`designs.complete`, #1325) is true and its document
 * has a design schema version (designSnapshotOf); otherwise it rolls back and
 * throws DesignIncompleteAtLaunchError (#1355, epic #1321, decision B). The
 * row lock orders the launch with a save of the same design: a save that
 * commits first is seen here, in the completeness and in the snapshot, and
 * one that waits changes the design after the launch commits, never the
 * activity's snapshot (epic #1364, decision D). A design id with no row is not
 * refused here: the activity insert fails, as before (on its missing
 * snapshot, then its foreign key).
 *
 * The snapshot is the document of that same row (designSnapshotOf), written
 * by the activity insert, and so is the activity's `design_revision`: the
 * row's `content_revision` (V60, epic #1414 decision 9, #1434), which a
 * correction's carry to the design compares with the design's later.
 *
 * The input hashes of the design analyses need queries on the shared pool
 * (the case, the AI service policy, the evidence inventory). They are
 * computed before the launch checks out its client (prepareDesignAnalyses),
 * and the copy inside the transaction only compares them with the stored
 * ones and with the design it locked. What it cannot copy that way is
 * offered for adoption after the commit, once the client is released
 * (offerDesignAnalyses). So no pool query runs while the transaction holds a
 * client and the design's row.
 *
 * @param {{ sessionId: number|string, designId: number|string, sessionCode: string,
 *          aiServicesEnabled?: boolean, timeMode?: string }} launch
 *        `aiServicesEnabled` false launches the activity with the design's AI
 *        services turned off; it defaults to true. `timeMode` is "soft",
 *        "hard" or "none" (the default); a design without any phase duration
 *        is stored with "none" whatever is asked.
 * @param {Object} [dependencies]
 * @param {() => Promise<{ query: Function, release: Function }>} [dependencies.connect]
 *        Checks out a `pg` client.
 * @param {(client: Object, sessionId: number|string) => Promise<number|null>}
 *        [dependencies.pinSessionPolicy]
 * @param {Function} [dependencies.prepareDesignAnalyses] - Computes the input
 *        hashes before the transaction (prepareDesignAnalysesCopy()).
 * @param {Function} [dependencies.copyDesignAnalyses] - Copies the design
 *        analyses ready for the activity's design (#1369,
 *        copyDesignAnalysesAtLaunch()).
 * @param {Function} [dependencies.offerDesignAnalyses] - Offers the analyses
 *        not copied, after the commit (offerDesignAnalysesAfterLaunch()).
 * @returns {Promise<{ policyVersionId: number|null, activityId: number|null,
 *          retried: boolean }>} The version the session is pinned to, the
 *          activity's id, and whether the launch was a retry that returned
 *          an existing activity.
 * @throws {DesignIncompleteAtLaunchError} when the design is not complete.
 * @throws {SessionAlreadyLaunchedError} when the session has an activity of
 *         another design.
 */
export async function launchActivity(
    { sessionId, designId, sessionCode, aiServicesEnabled = true, timeMode = TIME_MODES.NONE },
    {
        connect = defaultConnect,
        pinSessionPolicy = defaultPinSessionPolicy,
        prepareDesignAnalyses = prepareDesignAnalysesCopy,
        copyDesignAnalyses = copyDesignAnalysesAtLaunch,
        offerDesignAnalyses = offerDesignAnalysesAfterLaunch,
    } = {}
) {
    // Before a client is checked out: it reads through the shared pool, and
    // never throws.
    const prepared = await prepareDesignAnalyses({ designId });

    let launched;
    const client = await connect();
    try {
        await client.query("BEGIN");
        launched = await launchInTransaction(client, {
            sessionId, designId, sessionCode, aiServicesEnabled, timeMode, prepared,
        }, { pinSessionPolicy, copyDesignAnalyses });
        await client.query("COMMIT");
    } catch (error) {
        await client.query("ROLLBACK").catch((rollbackError) => {
            console.error("Error rolling back activity launch:", rollbackError);
        });
        throw error;
    } finally {
        client.release();
    }

    const { offer, ...result } = launched;
    if (offer === null || offer.length > 0) {
        // The activity is launched: a failure here is only logged.
        try {
            await offerDesignAnalyses({ designId, serviceIds: offer });
        } catch (error) {
            console.error("[activity-launch] Could not offer the design analyses not copied "
                + "at launch.", { designId, error: error?.message || "Unknown error" });
        }
    }
    return result;
}

async function launchInTransaction(
    client,
    { sessionId, designId, sessionCode, aiServicesEnabled, timeMode, prepared },
    { pinSessionPolicy, copyDesignAnalyses }
) {
    // A launch of the same session waits here for the one before it. The
    // activity is read in a statement of its own, after the lock, so it
    // includes that of a launch that committed meanwhile.
    const { rows: [session] = [] } = await client.query(`
        SELECT ai_service_policy_version_id
        FROM sessions
        WHERE id = $1
        FOR UPDATE;
    `, [sessionId]);
    const { rows: [existing] = [] } = await client.query(`
        SELECT id, design
        FROM activity
        WHERE session = $1;
    `, [sessionId]);
    if (existing) {
        if (Number(existing.design) !== Number(designId)) {
            throw new SessionAlreadyLaunchedError(sessionId);
        }
        return {
            policyVersionId: positiveIdOrNull(session?.ai_service_policy_version_id),
            activityId:      Number(existing.id),
            retried:         true,
            offer:           [],
        };
    }

    const policyVersionId = await pinSessionPolicy(client, sessionId);

    await client.query(`
        UPDATE sessions
        SET code = $1
        WHERE id = $2
          AND code IS NULL;
    `, [sessionCode, sessionId]);

    await client.query(`
        UPDATE sessions
        SET ai_services_enabled = $1
        WHERE id = $2
          AND NOT EXISTS (
              SELECT 1
              FROM activity
              WHERE activity.session = sessions.id
          );
    `, [aiServicesEnabled !== false, sessionId]);

    const { rows: designRows = [] } = await client.query(`
        SELECT design, complete, content_revision
        FROM designs
        WHERE id = $1
        FOR UPDATE;
    `, [designId]);
    const { snapshot, schemaVersion } = designSnapshotOf(designRows[0]?.design);
    if (designRows.length > 0 && (designRows[0].complete !== true || snapshot === null)) {
        throw new DesignIncompleteAtLaunchError(designId);
    }

    await client.query(`
        UPDATE sessions
        SET time_mode = $1
        WHERE id = $2
          AND NOT EXISTS (
              SELECT 1
              FROM activity
              WHERE activity.session = sessions.id
          );
    `, [launchTimeMode(timeMode, designRows[0]?.design), sessionId]);

    const { rows: [activity] = [] } = await client.query(`
        INSERT INTO activity (design, session, design_snapshot, design_schema_version,
                              design_revision)
        VALUES ($1, $2, $3::jsonb, $4, $5)
        RETURNING id;
    `, [
        designId,
        sessionId,
        snapshot === null ? null : JSON.stringify(snapshot),
        schemaVersion,
        designRows[0]?.content_revision ?? null,
    ]);
    const activityId = activity ? Number(activity.id) : null;
    const offer = await copyAnalysesInSavepoint(client, copyDesignAnalyses, {
        activityId,
        designId,
        snapshot,
        prepared,
    });

    return { policyVersionId, activityId, retried: false, offer };
}
