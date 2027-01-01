// Integration tests for the design analyses of an activity (#1369, epic
// #1364), against a real PostgreSQL database with migrations V1 to V57
// applied (`activity.design_snapshot` and `activity_design_analyses` are
// V56's): the copy at launch inside the launch transaction, the late adoption
// by input hash, the conditions both put on the stored analysis, and the lock
// that orders a launch with a result being stored cannot be checked with
// fakes.
//
// The hashes are the claim typology adapter's real ones, with the tutor as
// its usable consumer and no evidence inventory; the case is a fixed
// description. Activities with a snapshot are inserted by the fixtures, so
// these tests do not depend on the launch writing the snapshot (#1368).
//
// Run with `npm run test:integration`, setting ETHICAPP_INTEGRATION_DATABASE_URL
// to a disposable database.

import assert from "node:assert/strict";
import console from "node:console";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";
import pg from "pg";

import {
    adoptDesignAnalysis,
    getActivityDesignAnalysis,
    offerDesignAnalysesAfterCorrection,
    offerDesignAnalysesAfterLaunch,
    prepareDesignAnalysesCopy,
} from "../activity-design-analyses.js";
import { launchActivity } from "../activity-launch-helper.js";
import { completeDesignAnalysis } from "../design-analyses-helper.js";
import { selectQuestionUnits } from "../design-analysis-units.js";
import { findTutorQuestionUnit } from "../tutor-mode.js";
import { findQuestionTypology } from "../tutor-claim-typology.js";
import {
    designAnalysisInput as claimTypologyInput,
} from "../../external-services/adapters/case-analyst-claim-typology.adapter.js";
import { designV2, itemKey } from "./design-v2-analysis-fixtures.mjs";

const DATABASE_URL = process.env.ETHICAPP_INTEGRATION_DATABASE_URL;
const SKIP_REASON = DATABASE_URL
    ? false
    : "ETHICAPP_INTEGRATION_DATABASE_URL is not set; integration tests skipped.";

let pool = null;

function getPool() {
    pool ??= new pg.Pool({ connectionString: DATABASE_URL, max: 6 });
    return pool;
}

const dbQuery = async (sql, params = []) => (await getPool().query(sql, params)).rows;

// The helpers' query signature, over the integration pool.
const query = ({ sql, sqlParams }) => dbQuery(sql, sqlParams);

const connect = () => getPool().connect();

test.after(async () => {
    await pool?.end();
});

const TYPOLOGY_SERVICE = "case-analyst-claim-typology";
const TUTOR_SERVICE = "argumentation-tutor-system";
const DESIGN_CASE = Object.freeze({ id: 1, title: "A case", languageCode: "es", contentHash: "sha256:pdf" });
const TUTOR = { externalServices: { enabledServiceIds: [TUTOR_SERVICE] } };

// The claim typology's real input hash, under a policy where the tutor is
// usable, without an evidence inventory.
function typologyInputOf(args) {
    return claimTypologyInput(args, {
        registry: {
            getDesignAnalysisConsumerIds: producerId => (
                producerId === TYPOLOGY_SERVICE ? [TUTOR_SERVICE] : []
            ),
            usableServiceIds: async serviceIds => serviceIds,
        },
        getAnalysis: async () => null,
    });
}

const registry = {
    async initialize() {},
    getDesignAnalysisInputBuilder: serviceId => (
        serviceId === TYPOLOGY_SERVICE ? typologyInputOf : null
    ),
};

const dependencies = { registry, loadCase: async () => DESIGN_CASE };

// The launch's design analyses dependencies over this suite's pool, registry
// and case: the hashes are prepared before the transaction, and what the
// copy defers is offered after it.
const launchDependencies = {
    prepareDesignAnalyses: args => prepareDesignAnalysesCopy(args, { ...dependencies, query }),
    offerDesignAnalyses:   args => offerDesignAnalysesAfterLaunch(args, { ...dependencies, query }),
};

async function hashOf(design) {
    return (await typologyInputOf({ design, designCase: DESIGN_CASE })).hash;
}

function designWith(text, secondText = "Should she wait?") {
    return designV2([{ ...TUTOR, questions: [text, secondText] }]);
}

// One typology per question of `design`, by item key, with the hash of the
// text it answers.
function typologyDocumentFor(design, focalAction = "report it") {
    return {
        schemaVersion: "claim-typology/v1",
        kind:          "design_claim_typology",
        language:      "es_CL",
        typologies:    selectQuestionUnits(design, { serviceIds: [TUTOR_SERVICE] }).map(unit => ({
            questionId:       unit.id,
            phaseId:          unit.phaseKey,
            focalAction,
            types:            [{ id: "AF1", label: "Report", description: "Report it.", stance: "in_favor" }],
            questionTextHash: unit.textHash,
        })),
    };
}

async function createDesign(design) {
    const suffix = randomUUID();
    const [user] = await dbQuery(`
        INSERT INTO users (name, mail, role)
        VALUES ('Integration teacher', $1, 'P')
        RETURNING id;
    `, [`${suffix}@integration.test`]);
    const [row] = await dbQuery(`
        INSERT INTO designs (creator, design, complete, completeness_errors)
        VALUES ($1, $2::jsonb, TRUE, '[]'::jsonb)
        RETURNING id;
    `, [user.id, JSON.stringify(design)]);
    return { userId: user.id, designId: row.id };
}

async function createSession(userId) {
    const [session] = await dbQuery(`
        INSERT INTO sessions (name, descr, creator, time, status, type)
        VALUES ('Integration session', '', $1, now(), 1, 'R')
        RETURNING id;
    `, [userId]);
    return session.id;
}

// An activity launched with `snapshot` (as #1368 stores it), or without one
// (an activity launched before the snapshot existed).
async function insertActivity({ userId, designId, snapshot = null }) {
    const sessionId = await createSession(userId);
    const [activity] = await dbQuery(`
        INSERT INTO activity (design, session, design_snapshot, design_schema_version)
        VALUES ($1, $2, $3::jsonb, $4)
        RETURNING id;
    `, [
        designId,
        sessionId,
        snapshot === null ? null : JSON.stringify(snapshot),
        snapshot?.schemaVersion ?? null,
    ]);
    return activity.id;
}

// A design analysis row as a finished generation leaves it.
async function storeAnalysis({ designId, inputHash, document, status = "ready", errorCode = null }) {
    await dbQuery(`
        INSERT INTO design_analyses
            (design_id, service_id, status, document_schema, document, input_hash,
             error_code, generated_at)
        VALUES ($1, $2, $3, 'claim-typology/v1', $4::jsonb, $5, $6, now())
        ON CONFLICT (design_id, service_id) DO UPDATE
        SET status = EXCLUDED.status,
            document = EXCLUDED.document,
            input_hash = EXCLUDED.input_hash,
            error_code = EXCLUDED.error_code,
            job_id = NULL;
    `, [designId, TYPOLOGY_SERVICE, status, document === null ? null : JSON.stringify(document),
        inputHash, errorCode]);
}

// A generation in flight under a new job id, then its result stored as the
// callback stores it; returns the stored row.
async function generate({ designId, inputHash, document }) {
    const jobId = randomUUID();
    await dbQuery(`
        INSERT INTO design_analyses
            (design_id, service_id, status, job_id, input_hash)
        VALUES ($1, $2, 'processing', $3, $4)
        ON CONFLICT (design_id, service_id) DO UPDATE
        SET status = 'processing', job_id = EXCLUDED.job_id, input_hash = EXCLUDED.input_hash;
    `, [designId, TYPOLOGY_SERVICE, jobId, inputHash]);
    const stored = await completeDesignAnalysis({
        serviceId:      TYPOLOGY_SERVICE,
        jobId,
        documentSchema: "claim-typology/v1",
        document,
    }, query);
    assert.ok(stored, "the result is stored");
    return stored;
}

async function copyOf(activityId) {
    return getActivityDesignAnalysis({ activityId, serviceId: TYPOLOGY_SERVICE }, query);
}

async function launch({ userId, designId }) {
    const sessionId = await createSession(userId);
    await launchActivity({ sessionId, designId, sessionCode: "IT1369" }, {
        connect,
        ...launchDependencies,
    });
    const [activity] = await dbQuery("SELECT id FROM activity WHERE session = $1;", [sessionId]);
    return activity.id;
}

test("a launch copies the design's ready analysis for its design", { skip: SKIP_REASON }, async () => {
    const design = designWith("Should Ana report it?");
    const { userId, designId } = await createDesign(design);
    const document = typologyDocumentFor(design);
    const inputHash = await hashOf(design);
    await storeAnalysis({ designId, inputHash, document });

    const activityId = await launch({ userId, designId });

    const copy = await copyOf(activityId);
    assert.equal(copy.source, "launch");
    assert.equal(copy.input_hash, inputHash);
    assert.equal(copy.document_schema, "claim-typology/v1");
    assert.deepEqual(copy.document, document);
    assert.ok(copy.copied_at instanceof Date);

    // The tutor finds the question in the snapshot by item key, and its
    // typology in the copy.
    const unit = findTutorQuestionUnit(design, itemKey(1, 1));
    assert.equal(findQuestionTypology(copy.document, unit).reason, null);
});

test("a launch copies no stale, failed or in-flight analysis", { skip: SKIP_REASON }, async () => {
    // The analysis answers an earlier text of the first question.
    const earlier = designWith("Should Ana report it?");
    const design = designWith("Should Ana report it to her boss?");
    const stale = await createDesign(design);
    await storeAnalysis({
        designId:  stale.designId,
        inputHash: await hashOf(earlier),
        document:  typologyDocumentFor(earlier),
    });
    assert.equal(await copyOf(await launch(stale)), null, "a stale input hash");

    // The latest generation for the current input failed, keeping the
    // document of an earlier one.
    const failed = await createDesign(design);
    await storeAnalysis({
        designId:  failed.designId,
        inputHash: await hashOf(design),
        document:  typologyDocumentFor(earlier),
        errorCode: "service-timeout",
    });
    assert.equal(await copyOf(await launch(failed)), null, "a failed latest generation");

    const inFlight = await createDesign(design);
    await storeAnalysis({
        designId:  inFlight.designId,
        inputHash: await hashOf(design),
        document:  null,
        status:    "processing",
    });
    assert.equal(await copyOf(await launch(inFlight)), null, "a generation in flight");
});

test("a late analysis is adopted by the activities whose snapshot has its hash", { skip: SKIP_REASON }, async () => {
    const design = designWith("Should Ana report it?");
    const { userId, designId } = await createDesign(design);
    const first = await insertActivity({ userId, designId, snapshot: design });
    const second = await insertActivity({ userId, designId, snapshot: design });
    const document = typologyDocumentFor(design);

    const stored = await generate({ designId, inputHash: await hashOf(design), document });
    const adopted = await adoptDesignAnalysis(stored, { ...dependencies, query });

    assert.deepEqual(adopted.sort((a, b) => a - b), [first, second].sort((a, b) => a - b));
    for (const activityId of [first, second]) {
        const copy = await copyOf(activityId);
        assert.equal(copy.source, "adopted");
        assert.equal(copy.input_hash, stored.input_hash);
        assert.deepEqual(copy.document, document);
    }

    // Offering it again adopts nothing more.
    assert.deepEqual(await adoptDesignAnalysis(stored, { ...dependencies, query }), []);
});

test("a late analysis with another hash is refused", {
    skip: SKIP_REASON,
}, async () => {
    // The activity was launched before the first question was corrected.
    const launched = designWith("Should Ana report it?");
    const corrected = designWith("Should Ana report it to her boss?");
    const { userId, designId } = await createDesign(corrected);
    const older = await insertActivity({ userId, designId, snapshot: launched });
    const current = await insertActivity({ userId, designId, snapshot: corrected });

    const stored = await generate({
        designId,
        inputHash: await hashOf(corrected),
        document:  typologyDocumentFor(corrected),
    });
    assert.deepEqual(await adoptDesignAnalysis(stored, { ...dependencies, query }), [current]);

    assert.equal(await copyOf(older), null, "a different hash");
    assert.equal((await copyOf(current)).source, "adopted");
});

test("an analysis superseded before adoption is not adopted under the old hash", { skip: SKIP_REASON }, async () => {
    const design = designWith("Should Ana report it?");
    const { userId, designId } = await createDesign(design);
    const activityId = await insertActivity({ userId, designId, snapshot: design });

    const stored = await generate({
        designId,
        inputHash: await hashOf(design),
        document:  typologyDocumentFor(design),
    });
    // A new generation for another input is reserved before the adoption runs.
    await dbQuery(`
        UPDATE design_analyses
        SET status = 'requested', job_id = gen_random_uuid(), input_hash = 'sha256:newer'
        WHERE design_id = $1 AND service_id = $2;
    `, [designId, TYPOLOGY_SERVICE]);

    assert.deepEqual(await adoptDesignAnalysis(stored, { ...dependencies, query }), []);
    assert.equal(await copyOf(activityId), null);
});

test("editing and regenerating the design after launch leaves the activity's copy unchanged", {
    skip: SKIP_REASON,
}, async () => {
    const design = designWith("Should Ana report it?");
    const { userId, designId } = await createDesign(design);
    const document = typologyDocumentFor(design);
    await storeAnalysis({ designId, inputHash: await hashOf(design), document });
    const activityId = await launch({ userId, designId });
    // The snapshot #1368 stores at launch.
    await dbQuery(`
        UPDATE activity
        SET design_snapshot = $2::jsonb, design_schema_version = $3
        WHERE id = $1;
    `, [activityId, JSON.stringify(design), design.schemaVersion]);
    const before = await copyOf(activityId);

    // The teacher corrects the question, and the analysis is regenerated.
    const edited = designWith("Should Ana report it to her boss?");
    await dbQuery("UPDATE designs SET design = $2::jsonb WHERE id = $1;", [designId, JSON.stringify(edited)]);
    const regenerated = typologyDocumentFor(edited, "report it to her boss");
    const stored = await generate({ designId, inputHash: await hashOf(edited), document: regenerated });
    assert.deepEqual(await adoptDesignAnalysis(stored, { ...dependencies, query }), []);

    const after = await copyOf(activityId);
    assert.deepEqual(after, before);
    assert.equal(after.source, "launch");
    assert.deepEqual(after.document, document);

    // The tutor reads the snapshot's question against the copy, which still
    // answers it; the live design's question no longer would.
    assert.equal(findQuestionTypology(after.document, findTutorQuestionUnit(design, itemKey(1, 1))).reason, null);
    assert.equal(findQuestionTypology(after.document, findTutorQuestionUnit(edited, itemKey(1, 1))).reason,
        "out-of-date");
});

async function waitUntilBlockedOnLock(pid) {
    for (let attempt = 0; attempt < 100; attempt += 1) {
        const [row] = await dbQuery("SELECT wait_event_type FROM pg_stat_activity WHERE pid = $1;", [pid]);
        if (row?.wait_event_type === "Lock") {
            return;
        }
        await delay(50);
    }
    throw new Error(`Backend ${pid} never waited on a lock.`);
}

test("a launch waits for a result being stored, and copies it", { skip: SKIP_REASON }, async () => {
    const design = designWith("Should Ana report it?");
    const { userId, designId } = await createDesign(design);
    const inputHash = await hashOf(design);
    await storeAnalysis({ designId, inputHash, document: null, status: "processing" });
    const document = typologyDocumentFor(design);

    // The callback's update is in progress when the launch reads the analyses.
    const storing = await connect();
    let launching = null;
    try {
        await storing.query("BEGIN");
        await storing.query(`
            UPDATE design_analyses
            SET status = 'ready', document = $3::jsonb, generated_at = now()
            WHERE design_id = $1 AND service_id = $2;
        `, [designId, TYPOLOGY_SERVICE, JSON.stringify(document)]);

        launching = await connect();
        const [{ pid }] = (await launching.query("SELECT pg_backend_pid() AS pid;")).rows;
        const sessionId = await createSession(userId);
        const launched = launchActivity({ sessionId, designId, sessionCode: "IT1369" }, {
            connect: async () => launching,
            ...launchDependencies,
        });
        await waitUntilBlockedOnLock(pid);
        await storing.query("COMMIT");
        await launched;

        const [activity] = await dbQuery("SELECT id FROM activity WHERE session = $1;", [sessionId]);
        const copy = await copyOf(activity.id);
        assert.equal(copy?.source, "launch");
        assert.deepEqual(copy.document, document);
    } finally {
        await storing.query("ROLLBACK").catch(() => {});
        storing.release();
    }
});

// Review of wave 2 (epic #1364): the copy runs in a savepoint, so a failure
// of its SQL rolls back the copy only, and the activity is launched.
test("a failing copy does not abort the launch, and the analysis is offered once it commits", {
    skip: SKIP_REASON,
}, async () => {
    const design = designWith("Should Ana report it?");
    const { userId, designId } = await createDesign(design);
    const document = typologyDocumentFor(design);
    await storeAnalysis({ designId, inputHash: await hashOf(design), document });
    const sessionId = await createSession(userId);

    const errors = [];
    const originalError = console.error;
    console.error = (...args) => errors.push(args);
    let result;
    try {
        result = await launchActivity({ sessionId, designId, sessionCode: "IT1369" }, {
            connect,
            ...launchDependencies,
            // The copy's SQL fails inside the launch transaction.
            copyDesignAnalyses: async (client) => {
                await client.query("SELECT 1 / 0;");
            },
        });
    } finally {
        console.error = originalError;
    }

    assert.equal(result.retried, false);
    const [activity] = await dbQuery(`
        SELECT a.id, a.design_snapshot
        FROM activity AS a
        WHERE a.session = $1;
    `, [sessionId]);
    assert.equal(activity.id, result.activityId);
    assert.deepEqual(activity.design_snapshot, design);
    assert.equal(errors.length, 1, "the failure is logged");

    // The analysis it could not copy was offered after the commit.
    const copy = await copyOf(activity.id);
    assert.equal(copy?.source, "adopted");
    assert.deepEqual(copy.document, document);
});

test("a design saved between the hashes and the lock defers its analysis to the offer after commit", {
    skip: SKIP_REASON,
}, async () => {
    const before = designWith("Should Ana report it?");
    const { userId, designId } = await createDesign(before);
    const document = typologyDocumentFor(before);
    await storeAnalysis({ designId, inputHash: await hashOf(before), document });
    const sessionId = await createSession(userId);

    // A save that leaves the analysis input unchanged (another title)
    // commits after the hashes were computed and before the launch locks the
    // design.
    const saved = { ...before, title: "Retitled" };
    await launchActivity({ sessionId, designId, sessionCode: "IT1369" }, {
        connect,
        ...launchDependencies,
        prepareDesignAnalyses: async (args) => {
            const prepared = await launchDependencies.prepareDesignAnalyses(args);
            await dbQuery("UPDATE designs SET design = $2::jsonb WHERE id = $1;", [designId, JSON.stringify(saved)]);
            return prepared;
        },
    });

    const [activity] = await dbQuery("SELECT id, design_snapshot FROM activity WHERE session = $1;", [sessionId]);
    assert.deepEqual(activity.design_snapshot, saved);
    const copy = await copyOf(activity.id);
    assert.equal(copy?.source, "adopted", "not copied with the stale fingerprint, offered after commit");
    assert.deepEqual(copy.document, document);
});

// ─── Review of wave 2 (#1376) ───────────────────────────────────────────────

test("a finished activity adopts nothing", { skip: SKIP_REASON }, async () => {
    const design = designWith("Should Ana report it?");
    const { userId, designId } = await createDesign(design);
    const running = await insertActivity({ userId, designId, snapshot: design });
    const finished = await insertActivity({ userId, designId, snapshot: design });
    await dbQuery(`
        UPDATE sessions SET status = 3
        WHERE id = (SELECT session FROM activity WHERE id = $1);
    `, [finished]);

    const stored = await generate({
        designId, inputHash: await hashOf(design), document: typologyDocumentFor(design),
    });

    assert.deepEqual(await adoptDesignAnalysis(stored, { ...dependencies, query }), [running]);
    assert.equal(await copyOf(finished), null);
});

const INVENTORY_SERVICE = "case-analyst-evidence-inventory";
const INVENTORY = Object.freeze({
    schemaVersion: "evidence-inventory/v1",
    kind:          "case_evidence_inventory",
    language:      "es_CL",
    facts:         [{ id: "E1", statement: "Ana saw the report." }],
    exclusions:    [],
});

// The typology's input with the case's evidence inventory, as the adapter
// computes it when the case has one.
function typologyInputWithInventory(args) {
    return claimTypologyInput(args, {
        registry: {
            getDesignAnalysisConsumerIds: producerId => (
                producerId === TYPOLOGY_SERVICE ? [TUTOR_SERVICE] : []
            ),
            usableServiceIds: async serviceIds => serviceIds,
        },
        getAnalysis: async ({ serviceId }) => (serviceId === INVENTORY_SERVICE
            ? { document: INVENTORY }
            : null),
    });
}

const inventoryDependencies = {
    registry: {
        async initialize() {},
        getDesignAnalysisInputBuilder: serviceId => (
            serviceId === TYPOLOGY_SERVICE ? typologyInputWithInventory : null
        ),
    },
    loadCase: async () => DESIGN_CASE,
};

async function inventoryCopyOf(activityId) {
    return getActivityDesignAnalysis({ activityId, serviceId: INVENTORY_SERVICE }, query);
}

test("the typology copied at launch or adopted brings the inventory its hash was computed with", {
    skip: SKIP_REASON,
}, async () => {
    const design = designWith("Should Ana report it?");
    const { userId, designId } = await createDesign(design);
    const inputHash = (await typologyInputWithInventory({ design, designCase: DESIGN_CASE })).hash;
    assert.notEqual(inputHash, await hashOf(design), "the inventory is part of the hash");
    await storeAnalysis({ designId, inputHash, document: typologyDocumentFor(design) });

    const sessionId = await createSession(userId);
    await launchActivity({ sessionId, designId, sessionCode: "IT1376" }, {
        connect,
        prepareDesignAnalyses: args => prepareDesignAnalysesCopy(args, { ...inventoryDependencies, query }),
        offerDesignAnalyses:   args => offerDesignAnalysesAfterLaunch(args, { ...inventoryDependencies, query }),
    });
    const [{ id: launched }] = await dbQuery("SELECT id FROM activity WHERE session = $1;", [sessionId]);

    assert.equal((await copyOf(launched)).source, "launch");
    const launchInventory = await inventoryCopyOf(launched);
    assert.equal(launchInventory.source, "launch");
    assert.equal(launchInventory.document_schema, "evidence-inventory/v1");
    assert.deepEqual(launchInventory.document, INVENTORY);
    assert.match(launchInventory.input_hash, /^sha256:/u);

    // A later activity adopts a regenerated typology, with the inventory.
    const later = await insertActivity({ userId, designId, snapshot: design });
    const stored = await generate({ designId, inputHash, document: typologyDocumentFor(design, "tell") });
    assert.deepEqual(await adoptDesignAnalysis(stored, { ...inventoryDependencies, query }), [later]);
    const adoptedInventory = await inventoryCopyOf(later);
    assert.equal(adoptedInventory.source, "adopted");
    assert.deepEqual(adoptedInventory.document, INVENTORY);
    assert.equal(adoptedInventory.input_hash, launchInventory.input_hash);
});

// ─── Epic #1414, wave 3 contract 14 (#1420) ─────────────────────────────────

test("a stale copy is replaced by a regenerated analysis of the corrected snapshot, and a "
    + "fresh copy never is", { skip: SKIP_REASON }, async () => {
    const design = designWith("Should Ana report it?");
    const { userId, designId } = await createDesign(design);
    await storeAnalysis({ designId, inputHash: await hashOf(design), document: typologyDocumentFor(design) });
    const corrected = await launch({ userId, designId });
    const untouched = await launch({ userId, designId });
    for (const activityId of [corrected, untouched]) {
        await dbQuery(`
            UPDATE activity
            SET design_snapshot = $2::jsonb, design_schema_version = $3
            WHERE id = $1;
        `, [activityId, JSON.stringify(design), design.schemaVersion]);
    }
    const launchCopy = await copyOf(corrected);
    assert.equal(launchCopy.source, "launch");

    // A text correction of the first question changes the snapshot of one
    // activity: its copy is stale, and the tutor falls back to the basic mode.
    const correctedDesign = designWith("Should Ana report it to her boss?");
    await dbQuery("UPDATE activity SET design_snapshot = $2::jsonb WHERE id = $1;",
        [corrected, JSON.stringify(correctedDesign)]);
    const correctedUnit = findTutorQuestionUnit(correctedDesign, itemKey(1, 1));
    assert.equal(findQuestionTypology(launchCopy.document, correctedUnit).reason, "out-of-date");

    // The correction is carried to the design, which is regenerated.
    await dbQuery("UPDATE designs SET design = $2::jsonb WHERE id = $1;",
        [designId, JSON.stringify(correctedDesign)]);
    const regenerated = typologyDocumentFor(correctedDesign, "report it to her boss");
    const stored = await generate({
        designId, inputHash: await hashOf(correctedDesign), document: regenerated,
    });

    assert.deepEqual(await adoptDesignAnalysis(stored, { ...dependencies, query }), [corrected]);

    const replaced = await copyOf(corrected);
    assert.equal(replaced.source, "adopted");
    assert.equal(replaced.input_hash, stored.input_hash);
    assert.equal(replaced.input_hash, await hashOf(correctedDesign), "the snapshot's hash");
    assert.deepEqual(replaced.document, regenerated);
    assert.ok(replaced.copied_at > launchCopy.copied_at, "a new copied_at");
    // The tutor finds the corrected question's typology again: enhanced mode.
    assert.equal(findQuestionTypology(replaced.document, correctedUnit).reason, null);

    // The activity whose snapshot was not corrected keeps its copy, which
    // still answers its snapshot.
    const kept = await copyOf(untouched);
    assert.equal(kept.source, "launch");
    assert.equal(kept.input_hash, launchCopy.input_hash);

    // Offered again, the fresh copy is not replaced.
    assert.deepEqual(await adoptDesignAnalysis(stored, { ...dependencies, query }), []);
    assert.deepEqual(await copyOf(corrected), replaced);

    // A generation that answers neither snapshot replaces nothing.
    const unrelated = designWith("Should Ana wait?");
    const other = await generate({
        designId, inputHash: await hashOf(unrelated), document: typologyDocumentFor(unrelated),
    });
    assert.deepEqual(await adoptDesignAnalysis(other, { ...dependencies, query }), []);
    assert.deepEqual(await copyOf(corrected), replaced);
    assert.deepEqual(await copyOf(untouched), kept);
});

// Wave 3 review M1: a correction that makes the snapshot match an analysis
// that is already ready adopts it, with no generation.
test("a second activity corrected after the first carry's generation completed adopts it", {
    skip: SKIP_REASON,
}, async () => {
    const design = designWith("Should Ana report it?");
    const { userId, designId } = await createDesign(design);
    const h1 = await hashOf(design);
    await storeAnalysis({ designId, inputHash: h1, document: typologyDocumentFor(design) });
    const first = await launch({ userId, designId });
    const second = await launch({ userId, designId });
    const sessionOf = async activityId => (await dbQuery(
        "SELECT session FROM activity WHERE id = $1;", [activityId]))[0].session;

    // The first activity corrects the question and carries it: the design is
    // regenerated (H2), and the first activity re-adopts.
    const correctedDesign = designWith("Should Ana report it to her boss?");
    await dbQuery("UPDATE activity SET design_snapshot = $2::jsonb WHERE id = $1;",
        [first, JSON.stringify(correctedDesign)]);
    await dbQuery("UPDATE designs SET design = $2::jsonb WHERE id = $1;",
        [designId, JSON.stringify(correctedDesign)]);
    const h2 = await generate({
        designId,
        inputHash: await hashOf(correctedDesign),
        document:  typologyDocumentFor(correctedDesign, "report it to her boss"),
    });
    assert.deepEqual(await adoptDesignAnalysis(h2, { ...dependencies, query }), [first]);

    // The second activity makes the same correction later: no generation
    // runs, and its copy (H1) is stale until the correction's offer.
    await dbQuery("UPDATE activity SET design_snapshot = $2::jsonb WHERE id = $1;",
        [second, JSON.stringify(correctedDesign)]);
    assert.equal((await copyOf(second)).input_hash, h1);

    assert.deepEqual(await offerDesignAnalysesAfterCorrection(
        { sessionId: await sessionOf(second) }, { ...dependencies, query }), [second]);
    const adopted = await copyOf(second);
    assert.equal(adopted.source, "adopted");
    assert.equal(adopted.input_hash, h2.input_hash);
    // Offered again, nothing changes; an activity that answers nothing adopts
    // nothing.
    assert.deepEqual(await offerDesignAnalysesAfterCorrection(
        { sessionId: await sessionOf(second) }, { ...dependencies, query }), []);
    const third = await launch({ userId, designId });
    await dbQuery("UPDATE activity SET design_snapshot = $2::jsonb WHERE id = $1;",
        [third, JSON.stringify(designWith("Should Ana wait?"))]);
    assert.deepEqual(await offerDesignAnalysesAfterCorrection(
        { sessionId: await sessionOf(third) }, { ...dependencies, query }), []);
});

// Wave 3 review L1: the hash is computed outside a transaction, so a
// correction that lands between the candidates' read and the write keeps the
// copy that answers its snapshot.
test("an adoption writes nothing when the snapshot changed after its hash was computed", {
    skip: SKIP_REASON,
}, async () => {
    const design = designWith("Should Ana report it?");
    const correctedDesign = designWith("Should Ana report it to her boss?");
    const { userId, designId } = await createDesign(design);
    await storeAnalysis({ designId, inputHash: await hashOf(design), document: typologyDocumentFor(design) });
    // One activity with a copy (re-adoption), one without (adoption).
    const withCopy = await launch({ userId, designId });
    const withoutCopy = await insertActivity({ userId, designId, snapshot: correctedDesign });
    await dbQuery("UPDATE activity SET design_snapshot = $2::jsonb WHERE id = $1;",
        [withCopy, JSON.stringify(correctedDesign)]);
    const copyBefore = await copyOf(withCopy);
    const stored = await generate({
        designId, inputHash: await hashOf(correctedDesign),
        document:  typologyDocumentFor(correctedDesign, "report it to her boss"),
    });

    // Once the candidates are read (with the corrected snapshot), a later
    // correction changes both snapshots again.
    const later = designWith("Should Ana report it to the board?");
    const racing = async (args) => {
        const rows = await query(args);
        if (/SELECT a\.id AS activity_id/u.test(args.sql)) {
            await dbQuery("UPDATE activity SET design_snapshot = $2::jsonb WHERE id = ANY($1);",
                [[withCopy, withoutCopy], JSON.stringify(later)]);
        }
        return rows;
    };

    assert.deepEqual(await adoptDesignAnalysis(stored, { ...dependencies, query: racing }), []);
    assert.deepEqual(await copyOf(withCopy), copyBefore, "the copy is not replaced");
    assert.equal(await copyOf(withoutCopy), null, "no copy is inserted");
});

test("a re-adopted typology brings the inventory its hash was computed with", {
    skip: SKIP_REASON,
}, async () => {
    const design = designWith("Should Ana report it?");
    const { userId, designId } = await createDesign(design);
    const activityId = await insertActivity({ userId, designId, snapshot: design });
    // A copy that answers an earlier snapshot, with an earlier inventory.
    await dbQuery(`
        INSERT INTO activity_design_analyses
            (activity_id, service_id, document_schema, document, input_hash, source)
        VALUES ($1, $2, 'claim-typology/v1', '{}'::jsonb, 'sha256:stale', 'launch'),
               ($1, $3, 'evidence-inventory/v1', '{"facts": []}'::jsonb, 'sha256:old', 'launch');
    `, [activityId, TYPOLOGY_SERVICE, INVENTORY_SERVICE]);

    const inputHash = (await typologyInputWithInventory({ design, designCase: DESIGN_CASE })).hash;
    const stored = await generate({ designId, inputHash, document: typologyDocumentFor(design) });

    assert.deepEqual(await adoptDesignAnalysis(stored, { ...inventoryDependencies, query }),
        [activityId]);
    assert.equal((await copyOf(activityId)).input_hash, inputHash);
    const inventory = await inventoryCopyOf(activityId);
    assert.equal(inventory.source, "adopted");
    assert.deepEqual(inventory.document, INVENTORY);
    assert.notEqual(inventory.input_hash, "sha256:old");
});
