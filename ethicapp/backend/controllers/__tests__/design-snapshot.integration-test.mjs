// Integration tests for the design snapshot (#1368, epic #1364, roadmap #1294
// decision 1), against a real PostgreSQL database with migrations V1 to V56
// applied (V56 adds `activity.design_snapshot` and
// `activity.design_schema_version`): the snapshot a launch stores, a launched
// design edited through PATCH /designs/:id without changing it (epic decision
// D), the launch of an incomplete or unavailable design still refused, the
// reader of helpers/activity-design.js and its fallback to the live design
// for an activity without a snapshot (decision A), and DELETE /designs/:id
// still refusing a design that activities use.
//
// Run with `npm run test:integration`, setting ETHICAPP_INTEGRATION_DATABASE_URL
// to a disposable database. The tests insert a teacher, designs, sessions,
// activities and phases that are not removed. The AI service registry is
// replaced with a stub, so no external service is reached and no analysis is
// requested.
/* global console, process */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it, mock } from "node:test";
import pg from "pg";

import { requestRouter } from "./fake-pg-pool.mjs";
import {
    ITEM_KEYS,
    PHASE_KEYS,
    completeDesignV2,
    incompleteDesignV2,
    individualPhase,
    rankingDesignV2,
    semanticDifferentialItem,
} from "./design-v2-documents.mjs";

const DATABASE_URL = process.env.ETHICAPP_INTEGRATION_DATABASE_URL;
const SKIP_REASON = DATABASE_URL
    ? false
    : "ETHICAPP_INTEGRATION_DATABASE_URL is not set; integration tests skipped.";

if (SKIP_REASON) {
    console.warn(SKIP_REASON);
}

let pool = null;
const query = async (sql, params = []) => (await pool.query(sql, params)).rows;

// Loaded in before(): the application's database settings are read when its
// modules are imported, so DATABASE_URL must be set first.
let app = null;
let teacherId = null;

async function loadApplication() {
    process.env.DATABASE_URL = DATABASE_URL;
    pool = new pg.Pool({ connectionString: DATABASE_URL, max: 4 });

    const [
        { default: router },
        { DesignIncompleteAtLaunchError, launchActivity },
        reader,
        { requireLaunchableDesign },
        { default: registry },
        config,
        rpg2,
    ] = await Promise.all([
        import("../designs.js"),
        import("../../helpers/activity-launch-helper.js"),
        import("../../helpers/activity-design.js"),
        import("../../helpers/activity-owner-helper.js"),
        import("../../services/external-services.service.js"),
        import("../../config/database.config.js"),
        import("../../db/rest-pg-2.js"),
    ]);
    mock.method(registry, "initialize", async () => {});
    mock.method(registry, "getCurrentPolicyVersion", async () => null);
    mock.method(registry, "usableServiceIds", async () => []);
    mock.method(registry, "getUsableServiceIdsForScope", async () => []);

    return {
        router,
        DesignIncompleteAtLaunchError,
        launch: launchRequest => launchActivity(launchRequest, { connect: () => pool.connect() }),
        reader,
        requireLaunchableDesign,
        async close() {
            mock.restoreAll();
            await (await rpg2.getDBInstance(config.dbconnString)).end();
            await pool.end();
        },
    };
}

function asTeacher(request) {
    return requestRouter(app.router, { ...request, session: { uid: teacherId, role: "P" } });
}

async function createDesign(design) {
    const { status, body } = await asTeacher({
        method: "POST",
        path:   "/designs",
        body:   { design, visibility: "private" },
    });
    assert.equal(status, 200, JSON.stringify(body));
    return Number(body.id);
}

function saveDesign(designId, design) {
    return asTeacher({
        method: "PATCH",
        path:   `/designs/${designId}`,
        body:   { design, visibility: "private" },
    });
}

async function createSession() {
    const [session] = await query(`
        INSERT INTO sessions (name, descr, creator, time, status, type)
        VALUES ('Snapshot session', '', $1, now(), 1, 'T')
        RETURNING id;
    `, [teacherId]);
    return Number(session.id);
}

async function insertPhase(sessionId, number) {
    const [phase] = await query(`
        INSERT INTO stages (number, type, sesid)
        VALUES ($1, 'individual', $2)
        RETURNING id;
    `, [number, sessionId]);
    return Number(phase.id);
}

async function liveDesign(designId) {
    const [row] = await query("SELECT design FROM designs WHERE id = $1;", [designId]);
    return row?.design ?? null;
}

async function activitiesOf(sessionId) {
    return query(`
        SELECT id, design, design_snapshot, design_schema_version
        FROM activity
        WHERE session = $1
        ORDER BY id;
    `, [sessionId]);
}

let codes = 0;
function sessionCode() {
    codes += 1;
    return `SNP${String(codes).padStart(3, "0")}`;
}

// What requireLaunchableDesign answers for the teacher: `{ designId }` when the
// launch may go on, or the response it sent.
async function launchCheck(designId) {
    let sent = null;
    const res = {
        status(code) {
            sent = { status: code };
            return this;
        },
        json(body) {
            sent.body = body;
            return this;
        },
    };
    const req = { session: { uid: teacherId, role: "P" } };
    const result = await app.requireLaunchableDesign(req, res, designId);
    return result ?? sent;
}

before(async () => {
    if (SKIP_REASON) {
        return;
    }
    app = await loadApplication();
    const [user] = await query(`
        INSERT INTO users (name, mail, role)
        VALUES ('Snapshot teacher', $1, 'P')
        RETURNING id;
    `, [`${randomUUID()}@integration.test`]);
    teacherId = Number(user.id);
});

after(async () => {
    await app?.close();
});

describe("the design snapshot at launch", { skip: SKIP_REASON }, () => {
    it("stores the design the launch locked, with its schema version", async () => {
        const designId = await createDesign(completeDesignV2());
        const sessionId = await createSession();

        const { activityId } = await app.launch({ sessionId, designId, sessionCode: sessionCode() });

        const [activity] = await activitiesOf(sessionId);
        assert.equal(Number(activity.id), activityId);
        assert.equal(Number(activity.design), designId);
        assert.deepEqual(activity.design_snapshot, await liveDesign(designId));
        assert.deepEqual(activity.design_snapshot, completeDesignV2());
        assert.equal(activity.design_schema_version, "ethicapp-design/v2");
    });

    it("keeps the snapshot when the launched design is edited, and reads it at runtime", async () => {
        const launched = completeDesignV2();
        const designId = await createDesign(launched);
        const sessionId = await createSession();
        await app.launch({ sessionId, designId, sessionCode: sessionCode() });
        const firstPhaseId = await insertPhase(sessionId, 1);

        // Decision D: a launched design is saved like any other.
        const edited = completeDesignV2({
            title:  "Reporting a colleague, revised",
            phases: [
                individualPhase(PHASE_KEYS[0], { instructions: "Revised instructions." }),
                individualPhase(PHASE_KEYS[1], { items: [semanticDifferentialItem(ITEM_KEYS[1])] }),
            ],
        });
        const { status, body } = await saveDesign(designId, edited);
        assert.equal(status, 200, JSON.stringify(body));
        assert.deepEqual(await liveDesign(designId), edited);

        const [activity] = await activitiesOf(sessionId);
        assert.deepEqual(activity.design_snapshot, launched);
        assert.equal(activity.design_schema_version, "ethicapp-design/v2");

        // The runtime reads the snapshot, phases with their keys.
        assert.deepEqual(await app.reader.getActivityDesign(sessionId), launched);
        const firstPhase = await app.reader.getActivityPhaseByPhaseId(firstPhaseId);
        assert.equal(firstPhase.key, PHASE_KEYS[0]);
        assert.equal(firstPhase.instructions, launched.phases[0].instructions);
        assert.deepEqual(await app.reader.getActivityPhaseByNumber(sessionId, 1), firstPhase);
        assert.equal(await app.reader.getActivityPhaseByNumber(sessionId, 2), null,
            "the phase the edit added is not the activity's");
        assert.deepEqual(await app.reader.getActivityDesignByPhaseId(firstPhaseId), {
            sessionId,
            number: 1,
            design: launched,
        });
    });

    it("gives a relaunch of the session the design as it is then", async () => {
        const designId = await createDesign(completeDesignV2());
        const sessionId = await createSession();
        await app.launch({ sessionId, designId, sessionCode: sessionCode() });
        const edited = completeDesignV2({ title: "Edited before the relaunch" });
        assert.equal((await saveDesign(designId, edited)).status, 200);

        await app.launch({ sessionId, designId, sessionCode: sessionCode() });

        const [first, second] = await activitiesOf(sessionId);
        assert.equal(first.design_snapshot.title, "Reporting a colleague");
        assert.deepEqual(second.design_snapshot, edited);
        assert.deepEqual(await app.reader.getActivityDesign(sessionId), edited,
            "the latest activity is the session's");
    });

    it("still refuses an incomplete or unavailable design, and stores nothing", async () => {
        const refusals = [
            [incompleteDesignV2(), "DESIGN_INCOMPLETE"],
            [rankingDesignV2(), "ITEM_TYPE_NOT_AVAILABLE"],
        ];
        for (const [document, code] of refusals) {
            const designId = await createDesign(document);
            const sessionId = await createSession();

            const check = await launchCheck(designId);
            assert.equal(check.status, 409, code);
            assert.equal(check.body.code, code);
            await assert.rejects(
                app.launch({ sessionId, designId, sessionCode: sessionCode() }),
                app.DesignIncompleteAtLaunchError,
            );
            assert.deepEqual(await activitiesOf(sessionId), []);
        }
    });
});

// Decision A: activities launched before the snapshot, and the activities
// other suites insert, have none; #1380 removes the fallback.
describe("an activity without a snapshot", { skip: SKIP_REASON }, () => {
    it("reads the live design", async () => {
        const live = completeDesignV2();
        const designId = await createDesign(live);
        const sessionId = await createSession();
        await query("INSERT INTO activity (design, session) VALUES ($1, $2);", [designId, sessionId]);
        const phaseId = await insertPhase(sessionId, 1);

        const [activity] = await activitiesOf(sessionId);
        assert.equal(activity.design_snapshot, null);
        assert.equal(activity.design_schema_version, null);
        assert.deepEqual(await app.reader.getActivityDesign(sessionId), live);
        assert.equal((await app.reader.getActivityPhaseByPhaseId(phaseId)).key, PHASE_KEYS[0]);

        const edited = completeDesignV2({ title: "Edited live" });
        assert.equal((await saveDesign(designId, edited)).status, 200);
        assert.deepEqual(await app.reader.getActivityDesign(sessionId), edited);
    });

    it("is not confused with a session without an activity", async () => {
        const sessionId = await createSession();
        const phaseId = await insertPhase(sessionId, 1);

        assert.equal(await app.reader.getActivityDesign(sessionId), null);
        assert.deepEqual(await app.reader.getActivityDesignByPhaseId(phaseId),
            { sessionId, number: 1, design: null });
        assert.equal(await app.reader.getActivityPhaseByPhaseId(phaseId), null);
        assert.equal(await app.reader.getActivityDesignByPhaseId(2147483647), null);
    });
});

describe("DELETE /designs/:id", { skip: SKIP_REASON }, () => {
    it("refuses a design that an activity uses, and keeps it", async () => {
        const designId = await createDesign(completeDesignV2());
        const sessionId = await createSession();
        await app.launch({ sessionId, designId, sessionCode: sessionCode() });

        const { status, body } = await asTeacher({ method: "DELETE", path: `/designs/${designId}` });

        assert.equal(status, 409);
        assert.equal(body.code, "DESIGN_IN_USE");
        assert.notEqual(await liveDesign(designId), null);
        assert.equal((await activitiesOf(sessionId)).length, 1);
    });

    it("refuses it whatever designs.locked says", async () => {
        const designId = await createDesign(completeDesignV2());
        const sessionId = await createSession();
        await query("INSERT INTO activity (design, session) VALUES ($1, $2);", [designId, sessionId]);
        const [{ locked }] = await query("SELECT locked FROM designs WHERE id = $1;", [designId]);
        assert.notEqual(locked, true, "the fixture's design is not locked");

        const { status, body } = await asTeacher({ method: "DELETE", path: `/designs/${designId}` });

        assert.equal(status, 409);
        assert.equal(body.code, "DESIGN_IN_USE");
        assert.notEqual(await liveDesign(designId), null);
    });

    it("deletes a design without activities", async () => {
        const designId = await createDesign(completeDesignV2());

        const { status } = await asTeacher({ method: "DELETE", path: `/designs/${designId}` });

        assert.equal(status, 200);
        assert.equal(await liveDesign(designId), null);
    });
});
