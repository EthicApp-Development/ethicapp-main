import * as config from "../config/database.config.js";
import * as rpg2 from "../db/rest-pg-2.js";
import { copyDesignAnalysesAtLaunch } from "./activity-design-analyses.js";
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

// The schema versions a design snapshot can carry, as V56's
// activity_design_snapshot_check accepts them.
const DESIGN_SCHEMA_VERSION_PATTERN = /^ethicapp-design\/v[1-9][0-9]*$/u;

/**
 * The snapshot an activity launched from `document` stores (#1368): the
 * design's document as the launch read it, and its `schemaVersion`. A
 * document without a design schema version gets no snapshot (both null), and
 * its activity reads the live design through the fallback of
 * helpers/activity-design.js. A save stores only v2 documents and the v2
 * cutover leaves no complete v1 design, so only integration fixtures launch
 * such a document; #1380 removes the case with the fallback.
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

/**
 * Launches an activity in one transaction: pins the session to the current AI
 * service policy version, assigns the session code (only if it has none yet),
 * stores the AI services switch (#970) and the time mode (#1109), creates the
 * `activity` row with the design's snapshot (#1368), copies the design
 * analyses ready for it (#1369, helpers/activity-design-analyses.js) and locks
 * the design. Any failure rolls back all of it.
 *
 * The pin runs first because it only moves while the session has no activity.
 * The switch and the time mode follow the same rule: a relaunch keeps the
 * stored ones.
 *
 * The design's row is read FOR UPDATE, and the launch goes on only while its
 * stored completeness (`designs.complete`, #1325) is true; otherwise it rolls
 * back and throws DesignIncompleteAtLaunchError (#1355, epic #1321, decision
 * B). The row lock orders the launch with a save of the same design: a save
 * that commits first is seen here, in the completeness and in the snapshot,
 * and one that waits changes the design after the launch commits, never the
 * activity's snapshot (epic #1364, decision D). A design id with no row is not
 * refused here: the activity insert fails on its foreign key, as before.
 *
 * The snapshot is the document of that same row (designSnapshotOf), written
 * by the activity insert. The launch still sets `designs.locked`, which no
 * save reads any more; the design analyses still do until #1369, and #1380
 * drops the column.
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
 * @param {Function} [dependencies.copyDesignAnalyses] - Copies the design
 *        analyses ready for the activity's design (#1369,
 *        copyDesignAnalysesAtLaunch()).
 * @returns {Promise<{ policyVersionId: number|null, activityId: number|null }>} The
 *          version the session is pinned to, and the new activity's id.
 * @throws {DesignIncompleteAtLaunchError} when the design is not complete.
 */
export async function launchActivity(
    { sessionId, designId, sessionCode, aiServicesEnabled = true, timeMode = TIME_MODES.NONE },
    {
        connect = defaultConnect,
        pinSessionPolicy = defaultPinSessionPolicy,
        copyDesignAnalyses = copyDesignAnalysesAtLaunch,
    } = {}
) {
    const client = await connect();

    try {
        await client.query("BEGIN");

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
            SELECT design, complete
            FROM designs
            WHERE id = $1
            FOR UPDATE;
        `, [designId]);
        if (designRows.length > 0 && designRows[0].complete !== true) {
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

        const { snapshot, schemaVersion } = designSnapshotOf(designRows[0]?.design);
        const { rows: [activity] = [] } = await client.query(`
            INSERT INTO activity (design, session, design_snapshot, design_schema_version)
            VALUES ($1, $2, $3::jsonb, $4)
            RETURNING id;
        `, [
            designId,
            sessionId,
            snapshot === null ? null : JSON.stringify(snapshot),
            schemaVersion,
        ]);
        const activityId = activity ? Number(activity.id) : null;
        await copyDesignAnalyses(client, {
            activityId,
            designId,
            snapshot,
        });

        await client.query(`
            UPDATE designs
            SET locked = TRUE
            WHERE id = $1;
        `, [designId]);

        await client.query("COMMIT");
        return { policyVersionId, activityId };
    } catch (error) {
        await client.query("ROLLBACK").catch((rollbackError) => {
            console.error("Error rolling back activity launch:", rollbackError);
        });
        throw error;
    } finally {
        client.release();
    }
}
