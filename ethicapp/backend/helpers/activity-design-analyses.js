import * as rpg2 from "../db/rest-pg-2.js";
import { getStatusCode } from "../../common/modules/session-status.js";
import { hashAnalysisInput } from "./analysis-input-hash.js";
import { queryOne, queryRows } from "./analyses-store-helper.js";
import {
    EVIDENCE_INVENTORY_SCHEMA,
    EVIDENCE_INVENTORY_SERVICE_ID,
    isEvidenceInventory,
} from "./tutor-claim-typology.js";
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
 *   activity's snapshot (`source = 'launch'`), with the input hashes
 *   prepareDesignAnalysesCopy() computed before the transaction began. What
 *   it cannot copy with them, offerDesignAnalysesAfterLaunch() offers for
 *   adoption once the launch commits.
 * - Later, when a design analysis generation completes, adoptDesignAnalysis()
 *   gives it to the activities of that design that have no copy of that
 *   service yet, or whose copy is stale, when it is ready for their snapshot
 *   (`source = 'adopted'`).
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
 * A copy that still answers the activity's snapshot never changes: a later
 * save or regeneration of the design changes `design_analyses` only. A
 * correction of the activity (helpers/activity-corrections-helper.js, #1418,
 * and helpers/activity-structural-corrections.js, #1420) changes the
 * snapshot, so the copy's `input_hash` no longer equals the hash of the
 * snapshot and the tutor treats its typology as out of date: the copy is
 * stale. When the correction is carried to the design
 * (helpers/design-correction-carry.js) and the design's analysis is
 * regenerated, a generation whose input hash equals the hash of the
 * corrected snapshot replaces the stale copy in place, with
 * `source = 'adopted'` and a new `copied_at` (epic #1414, wave 3 contract
 * 14), and the tutor finds the corrected question's typology in it again.
 *
 * A correction can also bring the snapshot in line with an analysis that is
 * already ready: a second activity of the design makes the correction a
 * first one carried, after the design's regeneration completed. No
 * generation runs then, so every committed correction offers the design's
 * analyses to its own activity (offerDesignAnalysesAfterCorrection(), wave 3
 * review M1), which re-adopts one whose input hash equals the corrected
 * snapshot's.
 *
 * When a stale copy is replaced, the inventory the new generation's hash was
 * computed with replaces the activity's inventory too, when it differs: the
 * new typology names that inventory's facts.
 *
 * The case's evidence inventory goes with an analysis whose input carried it
 * (the claim typology's, #1376): when such an analysis is copied, the
 * inventory its hash was computed with is copied too, as the activity's row
 * of `case-analyst-evidence-inventory` with the same `source` and the
 * inventory's content hash as `input_hash`. The typology names inventory
 * facts by id, and a regenerated inventory numbers its facts again (E1, E2,
 * ...), which an edit does not (helpers/evidence-inventory-document.js), so
 * the activity reads the facts its typology was generated against
 * (helpers/tutor-mode.js). The copied document is the one the hash was
 * computed from, so it is the inventory the stored analysis answers.
 */

// A finished session's status (common/modules/session-status.js).
const FINISHED = getStatusCode("finished");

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
    return (await snapshotInput({ serviceId, design, designCase }, { registry }))?.hash ?? null;
}

/**
 * The input hash a service's adapter computes for a design document, as
 * snapshotInputHash(), with the evidence inventory document its input
 * carried, if any (the claim typology's input does, #1376).
 *
 * @returns {Promise<{ hash: string, evidenceInventory: Object|null }|null>}
 *     Null when the adapter computes no hash.
 */
export async function snapshotInput({ serviceId, design, designCase }, { registry }) {
    await registry.initialize();
    const buildInput = registry.getDesignAnalysisInputBuilder(serviceId);
    if (!buildInput) {
        return null;
    }

    const built = await buildDesignAnalysisInput(buildInput, { design, designCase });
    if (!built?.hash) {
        return null;
    }
    const inventory = built.input?.evidenceInventory;
    return {
        hash:              built.hash,
        evidenceInventory: isEvidenceInventory(inventory) ? inventory : null,
    };
}

// The input for one service and snapshot, or null when it cannot be
// computed: a failure (the policy or the case could not be read) never fails
// the launch or the callback, and the analysis is then not copied.
async function safeSnapshotInput(args, dependencies, details) {
    try {
        return await snapshotInput(args, dependencies);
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

// The design, its case and the service ids of its analyses, read without
// locks before the launch transaction (`d`, `da`).
const PREPARE_SQL = `
    SELECT d.design,
           d.case_id,
           md5(d.design::text) AS design_fingerprint,
           array_agg(da.service_id ORDER BY da.service_id) AS service_ids
    FROM designs AS d
    INNER JOIN design_analyses AS da
        ON da.design_id = d.id
    WHERE d.id = $1
    GROUP BY d.id;
`;

function sameCaseId(left, right) {
    return (left ?? null) === null
        ? (right ?? null) === null
        : Number(left) === Number(right);
}

/**
 * What the launch needs to copy the design's analyses, computed before its
 * transaction starts (epic #1364, review of wave 2): the input hash each
 * service's adapter computes for the design document as it is now, and the
 * document's fingerprint and case, so that the copy can tell whether the
 * design it then locks is the one hashed.
 *
 * The hashes need the case, the AI service policy and the evidence inventory,
 * which are read through the shared pool (rpg2.execSQL). Reading them here,
 * before the launch checks out its own client and locks the design, keeps a
 * launch from holding a pooled client and the design's row while it waits
 * for another pooled client.
 *
 * Every analysis row of the design is hashed, ready or not: one still in
 * flight may be ready by the time the launch locks it. A design without
 * analyses reads no case and computes no hash.
 *
 * It never throws: a failure is logged and gives null, and the copy then
 * leaves every analysis to be offered after the launch commits
 * (offerDesignAnalysesAfterLaunch()).
 *
 * @param {{ designId: number|string }} args
 * @param {Object} [dependencies] - Overrides for tests: `registry`,
 *     `loadCase` (loadDesignCase()) and `query` (rpg2.execSQL's signature).
 * @returns {Promise<{ designFingerprint: string, caseId: number|null,
 *     hashes: Object<string, string>, inventories: Object<string, Object> }|null>}
 *     `hashes` maps a service id to the hash its adapter computes; services
 *     without one are left out. `inventories` maps a service id to the
 *     evidence inventory its input carried, for those whose input carried
 *     one. Null when the design has no analyses or the hashes could not be
 *     computed.
 */
export async function prepareDesignAnalysesCopy(
    { designId },
    { registry, loadCase = loadDesignCase, query = rpg2.execSQL } = {}
) {
    const validDesignId = positiveId(designId);
    if (!validDesignId) {
        return null;
    }

    try {
        const row = await queryOne(PREPARE_SQL, [validDesignId], query);
        const design = parseDesignDocument(row?.design);
        const serviceIds = Array.isArray(row?.service_ids) ? row.service_ids : [];
        if (!design || serviceIds.length === 0) {
            return null;
        }

        const services = registry ?? await defaultRegistry();
        const caseId = row.case_id ?? null;
        const designCase = await loadCase(caseId);
        const hashes = {};
        const inventories = {};
        for (const serviceId of serviceIds) {
            const input = await safeSnapshotInput(
                { serviceId, design, designCase },
                { registry: services },
                { designId: validDesignId }
            );
            if (input !== null) {
                hashes[serviceId] = input.hash;
                if (input.evidenceInventory) {
                    inventories[serviceId] = input.evidenceInventory;
                }
            }
        }
        return {
            designFingerprint: row.design_fingerprint,
            caseId:            caseId === null ? null : Number(caseId),
            hashes,
            inventories,
        };
    } catch (error) {
        console.warn("[activity-design-analyses] Could not prepare the copy of the design "
            + "analyses at launch; they are offered once the launch commits.", {
            designId: validDesignId,
            error:    error?.message || "Unknown error",
        });
        return null;
    }
}

/**
 * Copies the design analyses that are ready for the activity's snapshot into
 * `activity_design_analyses`, with `source = 'launch'`. Runs inside the
 * launch transaction, on its client, right after the activity row is
 * inserted, and runs no query outside it: the hashes come from
 * prepareDesignAnalysesCopy(), computed before the transaction began.
 *
 * The design's analyses rows are read FOR SHARE, in flight or not: a
 * generation whose result is being stored (completeDesignAnalysis() updates
 * the row) is waited for and seen, and one that completes after this read
 * waits for the launch to commit, then finds the activity and offers it the
 * result (adoptDesignAnalysis()).
 *
 * An analysis is copied when it is ready, its stored `input_hash` equals the
 * prepared hash, and the design the launch locked (its document, by
 * fingerprint, and its case) is the one the hashes were computed for. When
 * the prepared hashes cannot be trusted (none were prepared, the design or
 * its case changed in between, or a service was not hashed), each ready
 * analysis is returned as `deferred`: the launch offers it after it commits
 * (offerDesignAnalysesAfterLaunch()), which computes the hash outside the
 * transaction. So a result is either copied here or offered for adoption.
 *
 * Statements run on `client`; the launch isolates them in a savepoint, so a
 * failure here rolls back the copy only.
 *
 * @param {{query: Function}} client - The launch transaction's `pg` client.
 * @param {Object} args
 * @param {number} args.activityId - The activity just inserted.
 * @param {number} args.designId
 * @param {Object|string|null} args.snapshot - The design document the
 *     activity was launched with (`activity.design_snapshot`).
 * @param {Object|null} [args.prepared] - From prepareDesignAnalysesCopy().
 * @returns {Promise<{ copied: string[], deferred: string[] }>} The service
 *     ids copied, and those left to be offered after the launch commits.
 */
export async function copyDesignAnalysesAtLaunch(
    client,
    { activityId, designId, snapshot, prepared = null }
) {
    const validActivityId = positiveId(activityId);
    const design = parseDesignDocument(snapshot);
    if (!validActivityId || !positiveId(designId) || !design) {
        return { copied: [], deferred: [] };
    }

    // Every row is locked, ready or not: a generation still in flight is the
    // one whose completion must wait for this transaction. The design's row
    // is already locked by the launch, so its document and case are the ones
    // the activity is launched with.
    const { rows: analysisRows = [] } = await client.query(`
        SELECT da.service_id, da.input_hash, d.case_id,
               md5(d.design::text) AS design_fingerprint,
               (${READY_FOR_INPUT_HASH}) AS ready
        FROM design_analyses AS da
        INNER JOIN designs AS d
            ON d.id = da.design_id
        WHERE da.design_id = $1
        ORDER BY da.service_id
        FOR SHARE OF da;
    `, [designId]);
    const rows = analysisRows.filter(row => row.ready === true);

    const copied = [];
    const deferred = [];
    for (const row of rows) {
        const trusted = prepared !== null
            && row.design_fingerprint === prepared.designFingerprint
            && sameCaseId(row.case_id, prepared.caseId)
            && Object.hasOwn(prepared.hashes, row.service_id);
        if (!trusted) {
            deferred.push(row.service_id);
            continue;
        }
        const hash = prepared.hashes[row.service_id];
        if (hash !== row.input_hash) {
            continue;
        }

        const { rows: inserted = [] } = await client.query(`
            INSERT INTO activity_design_analyses
                (activity_id, service_id, document_schema, document, input_hash, source)
            SELECT $1, da.service_id, da.document_schema, da.document, da.input_hash, $5
            FROM design_analyses AS da
            WHERE da.design_id = $2
              AND da.service_id = $3
              AND da.input_hash = $4
              AND ${READY_FOR_INPUT_HASH}
            ON CONFLICT (activity_id, service_id) DO NOTHING
            RETURNING service_id;
        `, [validActivityId, designId, row.service_id, hash, ACTIVITY_ANALYSIS_SOURCES.LAUNCH]);
        if (inserted.length > 0) {
            copied.push(row.service_id);
            await copyEvidenceInventory(sql => client.query(sql.text, sql.values), {
                activityId: validActivityId,
                inventory:  prepared.inventories?.[row.service_id] ?? null,
                source:     ACTIVITY_ANALYSIS_SOURCES.LAUNCH,
            });
        }
    }

    return { copied, deferred };
}

// $1 activity id, $2 service id, $3 schema, $4 document, $5 input hash,
// $6 source. Each activity keeps the first inventory copied.
const COPY_EVIDENCE_INVENTORY_SQL = `
    INSERT INTO activity_design_analyses
        (activity_id, service_id, document_schema, document, input_hash, source)
    VALUES ($1, $2, $3, $4::jsonb, $5, $6)
    ON CONFLICT (activity_id, service_id) DO NOTHING;
`;

/**
 * Copies the evidence inventory an analysis' input carried (snapshotInput())
 * to the activity that copied the analysis, with the same source. Nothing
 * when the input carried none.
 *
 * @param {(sql: { text: string, values: Array }) => Promise<unknown>} run
 *     Runs one statement: on the launch's client, or through the pool.
 * @param {{ activityId: number, inventory: Object|null, source: string }} args
 */
export async function copyEvidenceInventory(run, { activityId, inventory, source }) {
    if (!isEvidenceInventory(inventory)) {
        return;
    }
    await run({
        text:   COPY_EVIDENCE_INVENTORY_SQL,
        values: [
            activityId,
            EVIDENCE_INVENTORY_SERVICE_ID,
            EVIDENCE_INVENTORY_SCHEMA,
            JSON.stringify(inventory),
            hashAnalysisInput(inventory),
            source,
        ],
    });
}

// The design's analyses rows as adoptDesignAnalysis() takes them; `serviceIds`
// null means all of them.
const DEFERRED_ANALYSES_SQL = `
    SELECT design_id, service_id, status, input_hash
    FROM design_analyses
    WHERE design_id = $1
      AND ($2::text[] IS NULL OR service_id = ANY($2::text[]))
    ORDER BY service_id;
`;

/**
 * Offers the design's analyses that the launch could not copy to the
 * activities of the design (adoptDesignAnalysis()): the ones
 * copyDesignAnalysesAtLaunch() deferred, or all of them when the copy
 * failed. Runs after the launch commits and releases its client, outside any
 * transaction. Errors are logged and never thrown: the activity is launched.
 *
 * @param {{ designId: number|string, serviceIds: string[]|null }} args
 * @param {Object} [dependencies] - Overrides for tests: `registry`,
 *     `loadCase` and `query` (rpg2.execSQL's signature).
 * @returns {Promise<number[]>} The ids of the activities that adopted one.
 */
export async function offerDesignAnalysesAfterLaunch(
    { designId, serviceIds },
    { registry, loadCase = loadDesignCase, query = rpg2.execSQL } = {}
) {
    const validDesignId = positiveId(designId);
    if (!validDesignId || (Array.isArray(serviceIds) && serviceIds.length === 0)) {
        return [];
    }

    try {
        const analyses = await queryRows(DEFERRED_ANALYSES_SQL, [
            validDesignId,
            Array.isArray(serviceIds) ? serviceIds : null,
        ], query);
        const adopted = [];
        for (const analysis of analyses) {
            adopted.push(...await adoptDesignAnalysis(analysis, { registry, loadCase, query }));
        }
        return adopted;
    } catch (error) {
        console.warn("[activity-design-analyses] Could not offer the design analyses that "
            + "a launch did not copy.", {
            designId: validDesignId,
            error:    error?.message || "Unknown error",
        });
        return [];
    }
}

// $1 session id. The session's activity and its design (V57: at most one).
const SESSION_ACTIVITY_SQL = `
    SELECT id, design
    FROM activity
    WHERE session = $1;
`;

/**
 * Offers the design's analyses to the activity of a session after a
 * committed correction (epic #1414, wave 3 review M1): the correction may
 * have made the snapshot match an analysis that is already ready, which no
 * generation will offer again. Only the session's activity is a candidate
 * (adoptDesignAnalysis()'s `activityId`). Runs after the correction commits,
 * outside any transaction. Errors are logged and never thrown: the
 * correction is committed.
 *
 * @param {{ sessionId: number|string }} args
 * @param {Object} [dependencies] - As offerDesignAnalysesAfterLaunch()'s.
 * @returns {Promise<number[]>} The activity's id when it adopted one.
 */
export async function offerDesignAnalysesAfterCorrection(
    { sessionId },
    { registry, loadCase = loadDesignCase, query = rpg2.execSQL } = {}
) {
    const validSessionId = positiveId(sessionId);
    if (!validSessionId) {
        return [];
    }

    try {
        const activity = await queryOne(SESSION_ACTIVITY_SQL, [validSessionId], query);
        const activityId = positiveId(activity?.id);
        const designId = positiveId(activity?.design);
        if (!activityId || !designId) {
            return [];
        }
        const analyses = await queryRows(DEFERRED_ANALYSES_SQL, [designId, null], query);
        const adopted = new Set();
        for (const analysis of analyses) {
            for (const id of await adoptDesignAnalysis(analysis,
                { registry, loadCase, query, activityId })) {
                adopted.add(id);
            }
        }
        return [...adopted];
    } catch (error) {
        console.warn("[activity-design-analyses] Could not offer the design analyses to a "
            + "corrected activity.", {
            sessionId: validSessionId,
            error:     error?.message || "Unknown error",
        });
        return [];
    }
}

// The snapshot guard of an adoption (wave 3 review L1): the input hash is
// computed outside any transaction, from the snapshot whose md5 fingerprint
// is $6, so the write happens only while the activity's snapshot is still
// that one. A correction committed in between changes the snapshot, and its
// own offer (offerDesignAnalysesAfterCorrection()) decides again.
const SNAPSHOT_UNCHANGED = "md5(a.design_snapshot::text) = $6";

// $1 activity id, $2 design id, $3 service id, $4 input hash, $5 source, $6
// the snapshot's fingerprint. Replaces the activity's copy in place with the
// stored analysis, when that analysis is still ready for $4, the copy is
// stale (its input hash is another) and the snapshot is still the one $4 was
// computed from. A copy that already holds $4 is never replaced.
export const READOPT_ACTIVITY_ANALYSIS_SQL = `
            UPDATE activity_design_analyses AS ada
            SET document_schema = da.document_schema,
                document = da.document,
                input_hash = da.input_hash,
                source = $5,
                copied_at = now()
            FROM design_analyses AS da, activity AS a
            WHERE ada.activity_id = $1
              AND ada.service_id = $3
              AND ada.input_hash IS DISTINCT FROM $4
              AND a.id = ada.activity_id
              AND ${SNAPSHOT_UNCHANGED}
              AND da.design_id = $2
              AND da.service_id = $3
              AND da.input_hash = $4
              AND ${READY_FOR_INPUT_HASH}
            RETURNING ada.activity_id;
        `;

// $1 activity id, $2 service id, $3 schema, $4 document, $5 input hash, $6
// source. The inventory a re-adopted analysis was computed with, replacing
// the activity's when it differs.
const REPLACE_EVIDENCE_INVENTORY_SQL = `
    INSERT INTO activity_design_analyses
        (activity_id, service_id, document_schema, document, input_hash, source)
    VALUES ($1, $2, $3, $4::jsonb, $5, $6)
    ON CONFLICT (activity_id, service_id) DO UPDATE
    SET document_schema = EXCLUDED.document_schema,
        document = EXCLUDED.document,
        input_hash = EXCLUDED.input_hash,
        source = EXCLUDED.source,
        copied_at = now()
    WHERE activity_design_analyses.input_hash IS DISTINCT FROM EXCLUDED.input_hash;
`;

// One activity's re-adoption: its stale copy replaced in place, with the
// evidence inventory its input carried. A failure is logged and does not stop
// the other activities.
async function readoptForActivity({
    activityId, designId, serviceId, inputHash, snapshotFingerprint, evidenceInventory = null,
}, query) {
    try {
        const readopted = await queryOne(READOPT_ACTIVITY_ANALYSIS_SQL, [
            activityId, designId, serviceId, inputHash, ACTIVITY_ANALYSIS_SOURCES.ADOPTED,
            snapshotFingerprint,
        ], query) !== null;
        if (readopted && isEvidenceInventory(evidenceInventory)) {
            await queryOne(REPLACE_EVIDENCE_INVENTORY_SQL, [
                activityId,
                EVIDENCE_INVENTORY_SERVICE_ID,
                EVIDENCE_INVENTORY_SCHEMA,
                JSON.stringify(evidenceInventory),
                hashAnalysisInput(evidenceInventory),
                ACTIVITY_ANALYSIS_SOURCES.ADOPTED,
            ], query);
        }
        return readopted;
    } catch (error) {
        console.warn("[activity-design-analyses] An activity could not replace its stale copy "
            + "of a design analysis.", {
            activityId,
            designId,
            serviceId,
            error: error?.message || "Unknown error",
        });
        return false;
    }
}

// $1 activity id, $2 design id, $3 service id, $4 input hash, $5 source, $6
// the snapshot's fingerprint. The first copy of an activity without one, on
// the conditions of READOPT_ACTIVITY_ANALYSIS_SQL.
export const ADOPT_ACTIVITY_ANALYSIS_SQL = `
            INSERT INTO activity_design_analyses
                (activity_id, service_id, document_schema, document, input_hash, source)
            SELECT a.id, da.service_id, da.document_schema, da.document, da.input_hash, $5
            FROM design_analyses AS da
            INNER JOIN activity AS a
                ON a.id = $1
            WHERE da.design_id = $2
              AND da.service_id = $3
              AND da.input_hash = $4
              AND ${READY_FOR_INPUT_HASH}
              AND ${SNAPSHOT_UNCHANGED}
            ON CONFLICT (activity_id, service_id) DO NOTHING
            RETURNING activity_id;
        `;

// One activity's adoption, conditional on the stored analysis still holding
// `inputHash` and the activity's snapshot still being the one it was computed
// from, with the evidence inventory its input carried. A failure (the
// activity was deleted meanwhile) is logged and does not stop the other
// activities.
async function adoptForActivity({
    activityId, designId, serviceId, inputHash, snapshotFingerprint, evidenceInventory = null,
}, query) {
    try {
        const adopted = await queryOne(ADOPT_ACTIVITY_ANALYSIS_SQL, [
            activityId, designId, serviceId, inputHash, ACTIVITY_ANALYSIS_SOURCES.ADOPTED,
            snapshotFingerprint,
        ], query) !== null;
        if (adopted) {
            await copyEvidenceInventory(sql => queryOne(sql.text, sql.values, query), {
                activityId,
                inventory: evidenceInventory,
                source:    ACTIVITY_ANALYSIS_SOURCES.ADOPTED,
            });
        }
        return adopted;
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
 * ready at launch, roadmap #1294), or a stale copy (a correction changed the
 * snapshot, epic #1414): each adopts it, with `source = 'adopted'`, when its
 * input hash equals the hash of the activity's snapshot. A stale copy is
 * replaced in place, with a new `copied_at`; a copy whose input hash still
 * equals the snapshot's is never replaced. Activities without a snapshot (launched before #1368)
 * read the live analysis and adopt nothing, and neither do finished ones
 * (review of wave 2, #1376): nothing reads their analyses any more, and
 * offering to them would recompute a hash for every old snapshot on every
 * callback.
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
 * @param {Object} [options] - `activityId` limits the candidates to that
 *     activity (offerDesignAnalysesAfterCorrection()); overrides for tests:
 *     `registry`, `loadCase` and `query` (rpg2.execSQL's signature).
 * @returns {Promise<number[]>} The ids of the activities that adopted it.
 */
export async function adoptDesignAnalysis(
    analysis,
    { registry, loadCase = loadDesignCase, query = rpg2.execSQL, activityId = null } = {}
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
        // An activity whose copy already holds the generation's hash adopts
        // nothing: it is not read.
        const candidates = await queryRows(`
            SELECT a.id AS activity_id,
                   a.design_snapshot,
                   md5(a.design_snapshot::text) AS snapshot_fingerprint,
                   d.case_id,
                   (ada.activity_id IS NOT NULL) AS has_copy
            FROM activity AS a
            INNER JOIN designs AS d
                ON d.id = a.design
            INNER JOIN sessions AS s
                ON s.id = a.session
            LEFT JOIN activity_design_analyses AS ada
                ON ada.activity_id = a.id
               AND ada.service_id = $2
            WHERE a.design = $1
              AND a.design_snapshot IS NOT NULL
              AND s.status IS DISTINCT FROM $3
              AND ada.input_hash IS DISTINCT FROM $4
              AND ($5::integer IS NULL OR a.id = $5::integer)
            ORDER BY a.id;
        `, [designId, serviceId, FINISHED, inputHash, positiveId(activityId)], query);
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
                hashes.set(candidate.snapshot_fingerprint, await safeSnapshotInput(
                    {
                        serviceId,
                        design: parseDesignDocument(candidate.design_snapshot),
                        designCase,
                    },
                    { registry: services },
                    { ...details, activityId }
                ));
            }
            const input = hashes.get(candidate.snapshot_fingerprint);
            if (input?.hash !== inputHash) {
                continue;
            }

            // A copy whose hash differs from the generation's, which equals
            // the snapshot's, is stale (contract 14).
            const adopt = candidate.has_copy === true ? readoptForActivity : adoptForActivity;
            if (await adopt({
                activityId, designId, serviceId, inputHash,
                snapshotFingerprint: candidate.snapshot_fingerprint,
                evidenceInventory:   input.evidenceInventory,
            }, query)) {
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
