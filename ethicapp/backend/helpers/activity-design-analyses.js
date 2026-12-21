import * as rpg2 from "../db/rest-pg-2.js";
import { queryOne, queryRows } from "./analyses-store-helper.js";
import {
    buildDesignAnalysisInput,
    loadDesignCase,
    parseDesignDocument,
} from "./design-analysis-input-helper.js";

/**
 * The design analyses of an activity (#1369, epic #1364, roadmap #1294
 * decision "Design analyses of a snapshot"): a running activity reads the
 * analyses of the design it was launched with, never the live design's.
 * `activity_design_analyses` (V56) holds one row per activity and service.
 *
 * Two paths write it:
 *
 * - At launch, copyDesignAnalysesAtLaunch() copies, inside the launch
 *   transaction, every analysis of the design that is ready for the
 *   activity's snapshot (`source = 'launch'`).
 * - Later, when a design analysis generation completes, adoptDesignAnalysis()
 *   gives it to the activities of that design that have no copy of that
 *   service yet, when it is ready for their snapshot (`source = 'adopted'`).
 *
 * An analysis is ready for a snapshot when
 *
 * - its latest generation succeeded for its input hash: status `ready`, no
 *   `error_code`, and a document. A ready row with an error keeps the
 *   document of an earlier input (design-analyses-helper.js), so it is left
 *   out. A document the teacher reviewed counts: it answers the same input;
 * - and its `input_hash` equals the hash the service's adapter computes for
 *   the snapshot with designAnalysisInput() (design-analysis-input-helper.js)
 *   under the current AI service policy, the case the design has now and its
 *   current evidence inventory, which is how the stored hash was computed
 *   when the generation was reserved. An analysis without an input hash, an
 *   adapter that computes none, and an adapter that does not apply to the
 *   snapshot never match: nothing shows that the document answers the
 *   snapshot.
 *
 * A copy never changes afterwards: a later save or regeneration of the design
 * changes `design_analyses` only, and an activity with a copy adopts nothing.
 * A text correction of the activity (roadmap step 10) will make its copy
 * stale; that operation does not exist yet.
 */

export const ACTIVITY_ANALYSIS_SOURCES = Object.freeze({
    LAUNCH:  "launch",
    ADOPTED: "adopted",
});

// The rows of design_analyses whose latest generation succeeded for their
// input hash (`da`).
const READY_FOR_INPUT_HASH = `da.status = 'ready'
              AND da.error_code IS NULL
              AND da.document IS NOT NULL
              AND da.input_hash IS NOT NULL`;

// The registry imports the adapters, so it is imported when first needed.
async function defaultRegistry() {
    const { default: registry } = await import("../services/external-services.service.js");
    return registry;
}

function positiveId(value) {
    const id = Number(value);
    return Number.isSafeInteger(id) && id > 0 ? id : null;
}

/**
 * The input hash a service's adapter computes for a design document: what
 * `design_analyses.input_hash` would be if the document were saved now. Null
 * when the adapter exports no designAnalysisInput() or does not apply.
 *
 * @param {Object} args
 * @param {string} args.serviceId
 * @param {Object} args.design - The activity's snapshot.
 * @param {Object|null} args.designCase - From loadDesignCase().
 * @param {Object} dependencies
 * @param {Object} dependencies.registry - Provides initialize() and
 *     getDesignAnalysisInputBuilder().
 * @returns {Promise<string|null>}
 */
export async function snapshotInputHash({ serviceId, design, designCase }, { registry }) {
    await registry.initialize();
    const buildInput = registry.getDesignAnalysisInputBuilder(serviceId);
    if (!buildInput) {
        return null;
    }

    const built = await buildDesignAnalysisInput(buildInput, { design, designCase });
    return built?.hash ?? null;
}

// The hash for one service and snapshot, or null when it cannot be computed:
// a failure (the policy or the case could not be read) never fails the
// launch or the callback, and the analysis is then not copied.
async function safeSnapshotInputHash(args, dependencies, details) {
    try {
        return await snapshotInputHash(args, dependencies);
    } catch (error) {
        console.warn("[activity-design-analyses] Could not compute the input hash of an "
            + "activity's design; its analysis is not copied.", {
            ...details,
            serviceId: args.serviceId,
            error:     error?.message || "Unknown error",
        });
        return null;
    }
}

/**
 * Copies the design analyses that are ready for the activity's snapshot into
 * `activity_design_analyses`, with `source = 'launch'`. Runs inside the
 * launch transaction, on its client, right after the activity row is
 * inserted.
 *
 * The design's analyses rows are read FOR SHARE, in flight or not: a
 * generation whose result is being stored (completeDesignAnalysis() updates
 * the row) is waited for and seen, and one that completes after this read
 * waits for the launch to commit, then finds the activity and offers it the
 * result (adoptDesignAnalysis()). So a result is either copied here or
 * offered for adoption.
 *
 * Statements run on `client` and their errors roll the launch back; failing
 * to compute a hash only leaves that analysis out (logged).
 *
 * @param {{query: Function}} client - The launch transaction's `pg` client.
 * @param {Object} args
 * @param {number} args.activityId - The activity just inserted.
 * @param {number} args.designId
 * @param {Object|string|null} args.snapshot - The design document the
 *     activity was launched with (`activity.design_snapshot`).
 * @param {Object} [dependencies] - Overrides for tests: `registry` and
 *     `loadCase` (loadDesignCase()).
 * @returns {Promise<string[]>} The service ids copied.
 */
export async function copyDesignAnalysesAtLaunch(
    client,
    { activityId, designId, snapshot },
    { registry, loadCase = loadDesignCase } = {}
) {
    const validActivityId = positiveId(activityId);
    const design = parseDesignDocument(snapshot);
    if (!validActivityId || !positiveId(designId) || !design) {
        return [];
    }

    // Every row is locked, ready or not: a generation still in flight is the
    // one whose completion must wait for this transaction.
    const { rows: analysisRows = [] } = await client.query(`
        SELECT da.service_id, da.input_hash, d.case_id,
               (${READY_FOR_INPUT_HASH}) AS ready
        FROM design_analyses AS da
        INNER JOIN designs AS d
            ON d.id = da.design_id
        WHERE da.design_id = $1
        ORDER BY da.service_id
        FOR SHARE OF da;
    `, [designId]);
    const rows = analysisRows.filter(row => row.ready === true);
    if (rows.length === 0) {
        return [];
    }

    const services = registry ?? await defaultRegistry();
    let designCase;
    try {
        designCase = await loadCase(rows[0].case_id ?? null);
    } catch (error) {
        console.warn("[activity-design-analyses] Could not read the design's case; "
            + "no analysis is copied at launch.", {
            activityId: validActivityId,
            designId,
            error:      error?.message || "Unknown error",
        });
        return [];
    }

    const copied = [];
    for (const row of rows) {
        const hash = await safeSnapshotInputHash(
            { serviceId: row.service_id, design, designCase },
            { registry: services },
            { activityId: validActivityId, designId }
        );
        if (hash === null || hash !== row.input_hash) {
            continue;
        }

        const { rows: inserted = [] } = await client.query(`
            INSERT INTO activity_design_analyses
                (activity_id, service_id, document_schema, document, input_hash, source)
            SELECT $1, da.service_id, da.document_schema, da.document, da.input_hash, $4
            FROM design_analyses AS da
            WHERE da.design_id = $2
              AND da.service_id = $3
              AND ${READY_FOR_INPUT_HASH}
            ON CONFLICT (activity_id, service_id) DO NOTHING
            RETURNING service_id;
        `, [validActivityId, designId, row.service_id, ACTIVITY_ANALYSIS_SOURCES.LAUNCH]);
        if (inserted.length > 0) {
            copied.push(row.service_id);
        }
    }

    return copied;
}

// One activity's adoption, conditional on the stored analysis still holding
// `inputHash`. A failure (the activity was deleted meanwhile) is logged and
// does not stop the other activities.
async function adoptForActivity({ activityId, designId, serviceId, inputHash }, query) {
    try {
        return await queryOne(`
            INSERT INTO activity_design_analyses
                (activity_id, service_id, document_schema, document, input_hash, source)
            SELECT $1, da.service_id, da.document_schema, da.document, da.input_hash, $5
            FROM design_analyses AS da
            WHERE da.design_id = $2
              AND da.service_id = $3
              AND da.input_hash = $4
              AND ${READY_FOR_INPUT_HASH}
            ON CONFLICT (activity_id, service_id) DO NOTHING
            RETURNING activity_id;
        `, [activityId, designId, serviceId, inputHash, ACTIVITY_ANALYSIS_SOURCES.ADOPTED], query)
            !== null;
    } catch (error) {
        console.warn("[activity-design-analyses] An activity could not adopt a design analysis.", {
            activityId,
            designId,
            serviceId,
            error: error?.message || "Unknown error",
        });
        return false;
    }
}

/**
 * Offers a design analysis that was just stored to the activities of its
 * design that have a snapshot and no copy of that service (an analysis not
 * ready at launch, roadmap #1294): each adopts it, with
 * `source = 'adopted'`, when its input hash equals the hash of the
 * activity's snapshot. Activities without a snapshot (launched before #1368)
 * read the live analysis and adopt nothing.
 *
 * The activity snapshots its design only: the case (language, PDF hash) and
 * the case's evidence inventory, which the hash also covers, are read as
 * they are now, as the generation read them when it was reserved. A case or
 * inventory that changed since launch gives another hash, so the analysis is
 * refused; that is acceptable, since such a change makes the analysis stale
 * for the design too.
 *
 * It runs after the result is stored, outside any transaction: the hash needs
 * the case, the evidence inventory and the policy, which are read
 * asynchronously and should not hold the analysis row locked. Each insert is
 * conditional on the stored analysis still holding that input hash and being
 * ready, and does nothing when the activity already has a copy, so running
 * it twice, or concurrently with a launch, adopts at most once. Errors are
 * logged and never thrown, so the callback that stored the result succeeds.
 *
 * @param {Object} analysis - The design_analyses row completeDesignAnalysis()
 *     returned: `design_id`, `service_id`, `status`, `input_hash`.
 * @param {Object} [dependencies] - Overrides for tests: `registry`,
 *     `loadCase` and `query` (rpg2.execSQL's signature).
 * @returns {Promise<number[]>} The ids of the activities that adopted it.
 */
export async function adoptDesignAnalysis(
    analysis,
    { registry, loadCase = loadDesignCase, query = rpg2.execSQL } = {}
) {
    const designId = positiveId(analysis?.design_id);
    const serviceId = analysis?.service_id;
    const inputHash = analysis?.input_hash;
    if (!designId || typeof serviceId !== "string" || analysis?.status !== "ready"
        || typeof inputHash !== "string" || inputHash === "") {
        return [];
    }

    const details = { designId, serviceId };
    try {
        const candidates = await queryRows(`
            SELECT a.id AS activity_id,
                   a.design_snapshot,
                   md5(a.design_snapshot::text) AS snapshot_fingerprint,
                   d.case_id
            FROM activity AS a
            INNER JOIN designs AS d
                ON d.id = a.design
            WHERE a.design = $1
              AND a.design_snapshot IS NOT NULL
              AND NOT EXISTS (
                  SELECT 1
                  FROM activity_design_analyses AS ada
                  WHERE ada.activity_id = a.id
                    AND ada.service_id = $2
              )
            ORDER BY a.id;
        `, [designId, serviceId], query);
        if (candidates.length === 0) {
            return [];
        }

        const services = registry ?? await defaultRegistry();
        // Every candidate has the same design, so the same case.
        const designCase = await loadCase(candidates[0].case_id ?? null);
        // Activities launched from the same document share its hash.
        const hashes = new Map();
        const adopted = [];
        for (const candidate of candidates) {
            const activityId = positiveId(candidate.activity_id);
            if (!hashes.has(candidate.snapshot_fingerprint)) {
                hashes.set(candidate.snapshot_fingerprint, await safeSnapshotInputHash(
                    {
                        serviceId,
                        design: parseDesignDocument(candidate.design_snapshot),
                        designCase,
                    },
                    { registry: services },
                    { ...details, activityId }
                ));
            }
            if (hashes.get(candidate.snapshot_fingerprint) !== inputHash) {
                continue;
            }

            if (await adoptForActivity({ activityId, designId, serviceId, inputHash }, query)) {
                adopted.push(activityId);
            }
        }
        return adopted;
    } catch (error) {
        console.warn("[activity-design-analyses] Could not offer a design analysis to the "
            + "activities of its design.", {
            ...details,
            error: error?.message || "Unknown error",
        });
        return [];
    }
}

/**
 * The activity's copy of a service's design analysis, or null when it has
 * none.
 *
 * @returns {Promise<{activity_id: number, service_id: string,
 *     document_schema: string, document: Object, input_hash: string|null,
 *     source: string, copied_at: Date}|null>}
 */
export async function getActivityDesignAnalysis({ activityId, serviceId }, query = rpg2.execSQL) {
    return queryOne(`
        SELECT activity_id, service_id, document_schema, document, input_hash,
               source, copied_at
        FROM activity_design_analyses
        WHERE activity_id = $1
          AND service_id = $2;
    `, [activityId, serviceId], query);
}
