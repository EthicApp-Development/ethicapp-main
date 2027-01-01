// Integration tests for the structural corrections of a running activity and
// the carry of corrections to the library design (epic #1414, #1420), against
// a real PostgreSQL database with migrations V1-V60 applied:
// PUT /activities/:session_id/phases/:phase_id/items, and `applyToDesign` on
// it and on the text correction routes of #1418.
//
// Covered: a structural correction of a later phase, which only changes the
// snapshot and which the phase start then materializes; the phase in
// progress, refused without `restart` and restarted with it from the
// corrected items, logged with `structural_correction`; a restart refused
// with PHASE_RESTARTED, writing nothing, when the phase started again since
// the `expectedStartedAt` the request gives (#1423); a finished phase
// refused; a case input the phase's service requires and the case lacks,
// refused with nothing written; and the carry to the design: matching items
// applied and saved through the design save path (completeness stored, the
// analyses scheduled), others skipped with their reasons, another teacher's
// design not editable, and a design save that fails leaving the correction in
// place; a correction that would empty the services' context items refused,
// and a design phase whose context items it would empty skipped; and a design
// edited since the launch answered `design-changed` with nothing carried
// (V60, #1434; design-content-revision.integration-test.mjs covers the
// revision itself). The fixtures launch each activity with its design's
// content revision.
//
// The Redis cache client is replaced by an in-memory map, the AI service
// registry by stubs (an imaginary reviewer service whose descriptor requires
// a glossary from the case's analyses), and the analyses scheduler by a spy.
// Run with `npm run test:integration`, setting
// ETHICAPP_INTEGRATION_DATABASE_URL to a disposable database. The tests
// insert users, designs, sessions, phases and item instances, and do not
// remove them.

/* global console, process, setTimeout, structuredClone */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, afterEach, before, beforeEach, describe, it, mock } from "node:test";
import pg from "pg";

import { requestRouter } from "../../__tests__/fake-pg-pool.mjs";
import { createFixtures, SD_DEFINITION } from "./item-response-fixtures.mjs";

const DATABASE_URL = process.env.ETHICAPP_INTEGRATION_DATABASE_URL;
const SKIP_REASON = DATABASE_URL
    ? false
    : "ETHICAPP_INTEGRATION_DATABASE_URL is not set; integration tests skipped.";

if (SKIP_REASON) {
    console.warn(SKIP_REASON);
}

const REVIEWER = "essay-reviewer";

let pool = null;
const query = async (sql, params = []) => (await pool.query(sql, params)).rows;
const fixtures = createFixtures(query);

const cache = new Map();
let events = [];
let hooks = [];
let scheduled = [];
let failSave = false;
let app = null;

function installCache(redisClient) {
    redisClient.get = async key => cache.get(key) ?? null;
    redisClient.set = async (key, value) => {
        cache.set(key, value);
        return "OK";
    };
    redisClient.del = async (...keys) => keys.flat().filter(key => cache.delete(key)).length;
    redisClient.scan = async () => ["0", []];
    redisClient.unlink = async (...keys) => keys.filter(key => cache.delete(key)).length;
}

// The reviewer's descriptor: a glossary from the case's analyses is required.
function reviewerConfiguration(normalizeDescriptor) {
    const result = normalizeDescriptor({
        contract_version:       "1",
        service:                { id: "essay-reviewer-api", name: "Essay reviewer", uses_llm: true },
        instance_configuration: {
            fields: [{
                key:        "review_style",
                type:       "enum",
                required:   false,
                default:    "strict",
                display:    { label: "Style" },
                validation: { enum: [{ value: "strict", label: "Strict" }] },
            }],
        },
        runtime_configuration: { fields: [] },
        session_inputs:        {
            glossary: {
                source:        { kind: "case_analysis", document_schema: "glossary/v2", pointer: "/terms" },
                required_when: [{ field: "review_style", in: ["strict"] }],
            },
        },
    }, "essay-reviewer-api");
    return { available: true, stale: false, ...result.descriptor };
}

async function loadApplication() {
    process.env.DATABASE_URL = DATABASE_URL;
    pool = new pg.Pool({ connectionString: DATABASE_URL, max: 12 });

    const [
        { createCorrectionsRouter },
        { createActivityCorrector },
        { createStructuralCorrector },
        { createDesignCorrectionCarrier },
        { updateDesign },
        { createPhaseStarter },
        { createPhaseRestarter },
        { default: registry },
        { normalizeDescriptor },
        { default: redisClient },
        config,
        rpg2,
    ] = await Promise.all([
        import("../corrections.js"),
        import("../../../helpers/activity-corrections-helper.js"),
        import("../../../helpers/activity-structural-corrections.js"),
        import("../../../helpers/design-correction-carry.js"),
        import("../../../helpers/design-save.js"),
        import("../../../helpers/phase-start-helper.js"),
        import("../../../helpers/phase-restart-helper.js"),
        import("../../../services/external-services.service.js"),
        import("../../../services/capability-descriptors.service.js"),
        import("../../../db/redis.js"),
        import("../../../config/database.config.js"),
        import("../../../db/rest-pg-2.js"),
    ]);
    redisClient.disconnect();
    installCache(redisClient);

    mock.method(registry, "initialize", async () => {});
    mock.method(registry, "getCurrentPolicyVersion", async () => null);
    mock.method(registry, "getSessionPolicyVersion", async () => null);
    mock.method(registry, "usableServiceIds", async ids => ids);
    mock.method(registry, "getServiceInstanceConfiguration",
        async serviceId => (serviceId === REVIEWER
            ? reviewerConfiguration(normalizeDescriptor)
            : null));
    mock.method(registry, "getCaseAnalysisProducerIds",
        documentSchema => (documentSchema === "glossary/v2" ? ["glossary-maker"] : []));

    const carrier = createDesignCorrectionCarrier({
        updateDesign: (save) => {
            if (failSave) {
                throw new Error("The design store is down.");
            }
            return updateDesign(save, {
                scheduleAnalyses: (designId, options) => scheduled.push({ designId, ...options }),
            });
        },
        logger: { warn() {}, error() {} },
    });
    const afterCommit = correction => (correction.applyToDesign
        ? carrier.carryCorrection(correction)
        : undefined);
    const notifyItemsCorrected = (sessionId, correction) => {
        events.push({ event: "onItemsCorrected", sessionId, ...correction });
    };

    const corrector = createActivityCorrector({
        connect: () => pool.connect(),
        notifyItemsCorrected,
        afterCommit,
        logger:  { error() {} },
    });
    // The restart's announcement is the restarter's, as for the restart
    // route.
    const phaseRestarter = createPhaseRestarter({
        notifyPhaseStarted: async (sessionId, transition) => {
            events.push({ event: "onPhaseTransition", sessionId, ...transition });
        },
        dispatchPhaseHook: async (name, context) => {
            hooks.push([name, context]);
        },
        logger: { error() {} },
    });
    const structuralCorrector = createStructuralCorrector({
        connect: () => pool.connect(),
        notifyItemsCorrected,
        phaseRestarter,
        afterCommit,
        logger:  { error() {} },
    });
    const phaseStarter = createPhaseStarter({
        connect:                     () => pool.connect(),
        invalidateStudentPhaseState: async () => {},
        notifyPhaseStarted:          async () => {},
        dispatchPhaseHook:           async () => {},
        logger:                      { warn() {}, error() {} },
    });

    return {
        router: createCorrectionsRouter({ corrector, structuralCorrector }),
        phaseStarter,
        async close() {
            mock.restoreAll();
            for (const name of ["get", "set", "del", "scan", "unlink"]) {
                delete redisClient[name];
            }
            await (await rpg2.getDBInstance(config.dbconnString)).end();
            await pool.end();
        },
    };
}

function send(method, path, body, session) {
    return requestRouter(app.router, { method, path, body, session });
}

function putItems(activity, phase, body, session) {
    return send("PUT", `/activities/${activity.sessionId}/phases/${phase}/items`, body, session);
}

async function snapshotOf(activity) {
    const [row] = await query("SELECT design_snapshot FROM activity WHERE session = $1;",
        [activity.sessionId]);
    return row.design_snapshot;
}

async function libraryDesignOf(activity) {
    const [row] = await query(`
        SELECT d.id, d.design, d.complete, d.completeness_errors
        FROM activity AS a
        INNER JOIN designs AS d
            ON d.id = a.design
        WHERE a.session = $1;
    `, [activity.sessionId]);
    return row;
}

async function instancesOf(phaseId) {
    return query(`
        SELECT id, item_key, position, definition, revision, superseded_at
        FROM item_instances
        WHERE phase_id = $1
        ORDER BY superseded_at NULLS LAST, position;
    `, [phaseId]);
}

async function restartsOf(activity) {
    return query(`
        SELECT phase_id, restarted_by, reason, structural_correction, superseded_instances
        FROM phase_restarts
        WHERE session_id = $1;
    `, [activity.sessionId]);
}

function sdItem(key, fields = {}) {
    return {
        key,
        type:             "semantic-differential",
        definitionSchema: "semantic-differential/v1",
        definition:       { ...SD_DEFINITION, ...fields },
    };
}

// Gives phase `number` the reviewer service, in the snapshot and the design.
async function withReviewer(activity, number) {
    const phase = activity.snapshot.phases[number - 1];
    phase.externalServices = {
        enabledServiceIds: [REVIEWER],
        contextItemKeys:   [phase.items[0].key],
    };
    await query("UPDATE activity SET design_snapshot = $2 WHERE session = $1;",
        [activity.sessionId, activity.snapshot]);
    await query(`
        UPDATE designs SET design = $2
        WHERE id = (SELECT design FROM activity WHERE session = $1);
    `, [activity.sessionId, activity.snapshot]);
}

before(async () => {
    if (!SKIP_REASON) {
        app = await loadApplication();
    }
});

after(async () => {
    await app?.close();
});

describe("structural corrections of a running activity (#1420)", { skip: SKIP_REASON }, () => {
    let teacher;
    let student;

    before(async () => {
        teacher = await fixtures.createUser("P");
        student = await fixtures.createUser("A");
    });

    beforeEach(() => {
        cache.clear();
        events = [];
        hooks = [];
        scheduled = [];
        failSave = false;
    });

    afterEach(() => {
        failSave = false;
    });

    it("corrects a later phase in the snapshot only, and the phase starts with its items",
        async () => {
            const activity = await fixtures.createActivity(teacher, [student], [{}, {}]);
            await fixtures.startPhase(activity);
            const second = activity.snapshot.phases[1];
            const items = [
                sdItem(randomUUID(), { q_text: "Added first" }),
                sdItem(second.items[0].key, { points: 5 }),
            ];

            const response = await putItems(activity, second.key, { items }, teacher);

            assert.equal(response.status, 200, JSON.stringify(response.body));
            assert.deepEqual(
                [response.body.status, response.body.phaseId, response.body.phaseNumber,
                    response.body.restarted, response.body.change.kind],
                ["corrected", null, 2, false, "structural"]);
            assert.deepEqual(response.body.change.items.added, [items[0].key]);
            assert.deepEqual(response.body.change.items.changed.map(item => item.key),
                [second.items[0].key]);
            const snapshot = await snapshotOf(activity);
            assert.deepEqual(snapshot.phases[1].items, items);
            assert.deepEqual(snapshot.phases[0], activity.snapshot.phases[0]);
            assert.deepEqual(events, [{
                event:                 "onItemsCorrected",
                sessionId:             activity.sessionId,
                phaseId:               null,
                phaseNumber:           2,
                items:                 [],
                instructionsCorrected: false,
            }]);
            assert.deepEqual(await restartsOf(activity), []);

            const started = await app.phaseStarter.startNextPhase({
                sessionId:           activity.sessionId,
                teacherId:           teacher.uid,
                expectedPhaseNumber: 1,
            });
            assert.equal(started.status, "started");
            const instances = await instancesOf(started.phase.id);
            assert.deepEqual(instances.map(row => [row.item_key, row.revision, row.definition]),
                items.map(item => [item.key, 1, item.definition]));
        });

    it("refuses the phase in progress without restart, then restarts it with the corrected "
        + "items", async () => {
        const activity = await fixtures.createActivity(teacher, [student], [{}, {}]);
        const first = await fixtures.startPhase(activity);
        const firstKey = activity.snapshot.phases[0].items[0].key;
        const items = [
            sdItem(firstKey, { just_required: true }),
            sdItem(randomUUID(), { q_text: "And now?" }),
        ];

        const refused = await putItems(activity, first.id, { items }, teacher);
        assert.equal(refused.status, 409);
        assert.equal(refused.body.code, "RESTART_REQUIRED");
        assert.deepEqual([refused.body.phaseId, refused.body.phaseNumber], [first.id, 1]);
        assert.deepEqual(await snapshotOf(activity), activity.snapshot);
        assert.deepEqual(await restartsOf(activity), []);
        assert.deepEqual(events, []);

        const response = await putItems(activity, first.id,
            { items, restart: true, reason: "Justify it" }, teacher);

        assert.equal(response.status, 200, JSON.stringify(response.body));
        assert.deepEqual([response.body.phaseId, response.body.restarted], [first.id, true]);
        assert.deepEqual(
            [response.body.restart.structuralCorrection, response.body.restart.supersededInstances,
                response.body.restart.createdInstances],
            [true, 1, 2]);
        assert.ok(response.body.clock.startedAt);
        assert.equal(Object.hasOwn(response.body, "hooks"), false);

        const instances = await instancesOf(first.id);
        const current = instances.filter(row => row.superseded_at === null);
        assert.deepEqual(current.map(row => [row.item_key, row.revision, row.definition]),
            items.map(item => [item.key, 1, item.definition]));
        assert.equal(instances.find(row => row.id === first.itemInstanceId).superseded_at
            instanceof Date, true);
        assert.deepEqual((await snapshotOf(activity)).phases[0].items, items);
        assert.deepEqual(await restartsOf(activity), [{
            phase_id:              first.id,
            restarted_by:          teacher.uid,
            reason:                "Justify it",
            structural_correction: true,
            superseded_instances:  1,
        }]);
        assert.deepEqual(events, [{
            event:       "onPhaseTransition",
            sessionId:   activity.sessionId,
            phaseId:     first.id,
            phaseNumber: 1,
            reason:      "restart",
        }]);
        await new Promise(resolve => setTimeout(resolve, 50));
        assert.deepEqual(hooks.map(([name, context]) => [name, context.reason]),
            [["phase-ended", "restart"], ["phase-started", "restart"]]);

        // The same request again (review of wave 3, N2): nothing changes, and
        // the phase is not restarted a second time.
        const repeated = await putItems(activity, first.id,
            { items, restart: true, reason: "Justify it" }, teacher);
        assert.equal(repeated.status, 200, JSON.stringify(repeated.body));
        assert.deepEqual([repeated.body.status, repeated.body.restarted], ["unchanged", false]);
        assert.equal((await restartsOf(activity)).length, 1, "a single phase_restarts row");
        assert.equal((await instancesOf(first.id)).length, instances.length);
    });

    it("refuses a restart when the phase restarted since the start the teacher saw (#1423)",
        async () => {
            const activity = await fixtures.createActivity(teacher, [student], [{}, {}]);
            const first = await fixtures.startPhase(activity);
            const firstKey = activity.snapshot.phases[0].items[0].key;
            const [{ started_at: seenStart }] = await query(
                "SELECT started_at FROM stages WHERE id = $1;", [first.id]);
            // Another dashboard restarted the phase a few seconds later.
            await fixtures.startedSecondsAgo(first.id, 10);
            const [{ started_at: otherStart }] = await query(
                "SELECT started_at FROM stages WHERE id = $1;", [first.id]);
            const items = [sdItem(firstKey, { points: 5 })];

            const stale = await putItems(activity, first.id, { items, restart:           true,
                expectedStartedAt: seenStart.toISOString() }, teacher);

            assert.deepEqual([stale.status, stale.body.code], [409, "PHASE_RESTARTED"]);
            assert.equal(stale.body.startedAt ? new Date(stale.body.startedAt).toISOString() : null,
                otherStart.toISOString());
            assert.deepEqual(await snapshotOf(activity), activity.snapshot, "nothing is written");
            assert.deepEqual(await restartsOf(activity), []);
            assert.equal((await instancesOf(first.id)).filter(row => row.superseded_at).length, 0);
            assert.deepEqual(events, []);

            const invalid = await putItems(activity, first.id,
                { items, restart: true, expectedStartedAt: "soon" }, teacher);
            assert.deepEqual([invalid.status, invalid.body.code], [400, "INVALID_REQUEST"]);

            const current = await putItems(activity, first.id, { items, restart:           true,
                expectedStartedAt: otherStart.toISOString() }, teacher);
            assert.equal(current.status, 200, JSON.stringify(current.body));
            assert.equal(current.body.restarted, true);
            assert.equal((await restartsOf(activity)).length, 1);
            await new Promise(resolve => setTimeout(resolve, 50));
        });

    it("refuses a finished phase", async () => {
        const activity = await fixtures.createActivity(teacher, [student], [{}, {}]);
        const first = await fixtures.startPhase(activity);
        await fixtures.startPhase(activity);

        const response = await putItems(activity, first.id,
            { items: [sdItem(randomUUID())], restart: true }, teacher);

        assert.deepEqual([response.status, response.body.code], [409, "PHASE_FINISHED"]);
        assert.deepEqual(await snapshotOf(activity), activity.snapshot);
        assert.deepEqual(await restartsOf(activity), []);
    });

    it("refuses a phase whose service lacks a case input, writing nothing", async () => {
        const activity = await fixtures.createActivity(teacher, [student], [{}, {}]);
        const first = await fixtures.startPhase(activity);
        await withReviewer(activity, 2);
        const second = activity.snapshot.phases[1];
        const items = [second.items[0], sdItem(randomUUID(), { q_text: "One more" })];

        const later = await putItems(activity, second.key, { items }, teacher);
        await withReviewer(activity, 1);
        const current = await putItems(activity, first.id, {
            items:   [...activity.snapshot.phases[0].items, sdItem(randomUUID())],
            restart: true,
        }, teacher);

        for (const response of [later, current]) {
            assert.equal(response.status, 422);
            assert.equal(response.body.code, "MISSING_CASE_INPUTS");
            assert.deepEqual(response.body.missing.map(entry => [entry.serviceId, entry.key]),
                [[REVIEWER, "glossary"]]);
        }
        assert.deepEqual([later.body.phaseNumber, current.body.phaseNumber], [2, 1]);
        assert.deepEqual(await snapshotOf(activity), activity.snapshot);
        assert.deepEqual(await restartsOf(activity), []);
        assert.equal((await instancesOf(first.id)).length, 1);
        assert.deepEqual(events, []);
    });

    it("refuses removing every item the services receive as context, writing nothing",
        async () => {
            const activity = await fixtures.createActivity(teacher, [student], [{}, {}]);
            await fixtures.startPhase(activity);
            const second = activity.snapshot.phases[1];
            second.externalServices = {
                enabledServiceIds: ["argumentation-tutor-system"],
                contextItemKeys:   [second.items[0].key],
            };
            await query("UPDATE activity SET design_snapshot = $2 WHERE session = $1;",
                [activity.sessionId, activity.snapshot]);

            const response = await putItems(activity, second.key,
                { items: [sdItem(randomUUID(), { q_text: "Replacement" })] }, teacher);

            assert.equal(response.status, 422);
            assert.deepEqual(
                [response.body.code, response.body.serviceIds, response.body.phaseKey],
                ["CONTEXT_ITEMS_REMOVED", ["argumentation-tutor-system"], second.key]);
            assert.deepEqual(await snapshotOf(activity), activity.snapshot);
            assert.deepEqual(events, []);
        });

    it("drops a removed item's key from the services' context items",
        async () => {
            const activity = await fixtures.createActivity(teacher, [student], [{}, {}]);
            await fixtures.startPhase(activity);
            const second = activity.snapshot.phases[1];
            second.items.push(sdItem(randomUUID(), { q_text: "Second question" }));
            second.externalServices = { contextItemKeys: second.items.map(item => item.key) };
            await query("UPDATE activity SET design_snapshot = $2 WHERE session = $1;",
                [activity.sessionId, activity.snapshot]);

            const response = await putItems(activity, second.key,
                { items: [second.items[1]] }, teacher);

            assert.equal(response.status, 200, JSON.stringify(response.body));
            assert.deepEqual((await snapshotOf(activity)).phases[1].externalServices,
                { contextItemKeys: [second.items[1].key] });
        });
});

describe("carrying corrections to the library design (#1420)", { skip: SKIP_REASON }, () => {
    let teacher;
    let otherTeacher;
    let student;

    before(async () => {
        teacher = await fixtures.createUser("P");
        otherTeacher = await fixtures.createUser("P");
        student = await fixtures.createUser("A");
    });

    beforeEach(() => {
        cache.clear();
        events = [];
        hooks = [];
        scheduled = [];
        failSave = false;
    });

    it("applies a text correction to the design and saves it as any save", async () => {
        const activity = await fixtures.createActivity(teacher, [student], [{}, {}]);
        const first = await fixtures.startPhase(activity);
        const phase = activity.snapshot.phases[0];
        const definition = { ...SD_DEFINITION, q_text: "Is it just?" };

        const response = await send("PATCH",
            `/activities/${activity.sessionId}/items/${first.itemInstanceId}`,
            { definition, applyToDesign: true }, teacher);

        assert.equal(response.status, 200, JSON.stringify(response.body));
        assert.deepEqual(response.body.design, {
            applied: [{ phaseKey: phase.key, itemKey: phase.items[0].key }],
            skipped: [],
        });
        const library = await libraryDesignOf(activity);
        assert.deepEqual(library.design.phases[0].items[0].definition, definition);
        assert.deepEqual(library.design.phases[1], activity.snapshot.phases[1]);
        assert.deepEqual([library.complete, library.completeness_errors], [true, []]);
        assert.deepEqual(scheduled,
            [{ designId: Number(library.id), trigger: "updated", userId: teacher.uid }]);
    });

    it("applies the matching items of a structural correction and reports the rest",
        async () => {
            const activity = await fixtures.createActivity(teacher, [student], [{}, {}]);
            await fixtures.startPhase(activity);
            const second = activity.snapshot.phases[1];
            const kept = sdItem(randomUUID(), { q_text: "Kept in the library" });
            second.items.push(kept);
            await query("UPDATE activity SET design_snapshot = $2 WHERE session = $1;",
                [activity.sessionId, activity.snapshot]);
            // The library differs from the activity in the first item and in
            // one item more, while its content revision is still the launch's
            // (as when an earlier correction was not carried): the item
            // checks still decide (#1434).
            const library = structuredClone(activity.snapshot);
            library.phases[1].items[0].definition.q_text = "Edited in the library";
            const libraryOnly = sdItem(randomUUID(), { q_text: "Library only" });
            library.phases[1].items.push(libraryOnly);
            const { id: designId } = await libraryDesignOf(activity);
            await query("UPDATE designs SET design = $2 WHERE id = $1;", [designId, library]);

            const added = sdItem(randomUUID(), { q_text: "Added in the activity" });
            const items = [
                sdItem(second.items[0].key, { points: 5 }),
                sdItem(kept.key, { q_text: "Kept in the library", points: 3 }),
                added,
            ];
            const response = await putItems(activity, second.key,
                { items, applyToDesign: true }, teacher);

            assert.equal(response.status, 200, JSON.stringify(response.body));
            assert.deepEqual(response.body.design, {
                applied: [{ phaseKey: second.key, itemKey: kept.key }],
                skipped: [
                    { phaseKey: second.key, itemKey: second.items[0].key, reason: "item-changed" },
                    { phaseKey: second.key, itemKey: added.key, reason: "phase-changed" },
                ],
            });
            const saved = (await libraryDesignOf(activity)).design.phases[1].items;
            assert.deepEqual(saved.map(item => item.key),
                [second.items[0].key, kept.key, libraryOnly.key]);
            assert.equal(saved[0].definition.q_text, "Edited in the library");
            assert.equal(saved[1].definition.points, 3);
            assert.deepEqual((await snapshotOf(activity)).phases[1].items, items);
        });

    it("carries nothing to a design edited since the launch (#1434)", async () => {
        const activity = await fixtures.createActivity(teacher, [student], [{}, {}]);
        const first = await fixtures.startPhase(activity);
        // A save of the design after the launch: another phase's
        // instructions, the corrected item untouched.
        const library = structuredClone(activity.snapshot);
        library.phases[1].instructions = "Edited in the library";
        const { id: designId } = await libraryDesignOf(activity);
        await query(`
            UPDATE designs
            SET design = $2, content_revision = content_revision + 1
            WHERE id = $1;
        `, [designId, library]);
        const definition = { ...SD_DEFINITION, q_text: "Is it right to tell?" };

        const response = await send("PATCH",
            `/activities/${activity.sessionId}/items/${first.itemInstanceId}`,
            { definition, applyToDesign: true }, teacher);

        assert.equal(response.status, 200, JSON.stringify(response.body));
        assert.deepEqual(response.body.design, { error: "design-changed" });
        assert.deepEqual((await libraryDesignOf(activity)).design, library);
        assert.deepEqual((await snapshotOf(activity)).phases[0].items[0].definition, definition,
            "the correction stays");
        assert.deepEqual(scheduled, []);
    });

    it("skips a design phase whose context items the removal would empty", async () => {
        const activity = await fixtures.createActivity(teacher, [student], [{}, {}]);
        await fixtures.startPhase(activity);
        const second = activity.snapshot.phases[1];
        const removed = sdItem(randomUUID(), { q_text: "To remove" });
        second.items.push(removed);
        second.externalServices = { contextItemKeys: [second.items[0].key, removed.key] };
        await query("UPDATE activity SET design_snapshot = $2 WHERE session = $1;",
            [activity.sessionId, activity.snapshot]);
        // The library names only the item the correction removes.
        const library = structuredClone(activity.snapshot);
        library.phases[1].externalServices = { contextItemKeys: [removed.key] };
        const { id: designId } = await libraryDesignOf(activity);
        await query("UPDATE designs SET design = $2 WHERE id = $1;", [designId, library]);

        const response = await putItems(activity, second.key,
            { items: [second.items[0]], applyToDesign: true }, teacher);

        assert.equal(response.status, 200, JSON.stringify(response.body));
        assert.deepEqual(response.body.design, {
            applied: [],
            skipped: [{ phaseKey: second.key, itemKey: removed.key, reason: "phase-changed" }],
        });
        assert.deepEqual((await snapshotOf(activity)).phases[1].externalServices,
            { contextItemKeys: [second.items[0].key] });
        assert.deepEqual((await libraryDesignOf(activity)).design, library);
        assert.deepEqual(scheduled, []);
    });

    it("answers another teacher's design as not editable, and keeps the correction", async () => {
        const activity = await fixtures.createActivity(teacher, [student], [{}]);
        const first = await fixtures.startPhase(activity);
        const { id: designId, design } = await libraryDesignOf(activity);
        await query("UPDATE designs SET creator = $2 WHERE id = $1;", [designId, otherTeacher.uid]);
        const definition = { ...SD_DEFINITION, q_text: "Whose design?" };

        const response = await send("PATCH",
            `/activities/${activity.sessionId}/items/${first.itemInstanceId}`,
            { definition, applyToDesign: true }, teacher);

        assert.equal(response.status, 200);
        assert.deepEqual(response.body.design, { error: "design-not-editable" });
        assert.deepEqual((await libraryDesignOf(activity)).design, design);
        assert.deepEqual((await snapshotOf(activity)).phases[0].items[0].definition, definition);
        assert.deepEqual(scheduled, []);
    });

    it("keeps the correction when the design save fails", async () => {
        const activity = await fixtures.createActivity(teacher, [student], [{}, {}]);
        const first = await fixtures.startPhase(activity);
        const { design } = await libraryDesignOf(activity);
        failSave = true;

        const response = await send("PATCH",
            `/activities/${activity.sessionId}/phases/${first.id}/instructions`,
            { instructions: "Read the case first.", applyToDesign: true }, teacher);

        assert.equal(response.status, 200);
        assert.deepEqual(response.body.design, { error: "design-save-failed" });
        assert.equal((await snapshotOf(activity)).phases[0].instructions, "Read the case first.");
        assert.deepEqual((await libraryDesignOf(activity)).design, design);
    });

    it("carries instructions, and nothing when the request does not ask", async () => {
        const activity = await fixtures.createActivity(teacher, [student], [{}, {}]);
        await fixtures.startPhase(activity);
        const second = activity.snapshot.phases[1];
        const path = `/activities/${activity.sessionId}/phases/${second.key}/instructions`;

        const silent = await send("PATCH", path, { instructions: "Discuss first." }, teacher);
        const carried = await send("PATCH", path,
            { instructions: "Discuss, then vote.", applyToDesign: true }, teacher);

        assert.equal(Object.hasOwn(silent.body, "design"), false);
        // The library still had the launch's instructions, not the first
        // correction's, so the second one is not applied.
        assert.deepEqual(carried.body.design, {
            applied: [],
            skipped: [{ phaseKey: second.key, instructions: true, reason: "phase-changed" }],
        });
        assert.equal((await libraryDesignOf(activity)).design.phases[1].instructions, "Phase 2");
        assert.deepEqual(scheduled, []);
    });
});
