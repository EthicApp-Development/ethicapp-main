// Integration tests for the design snapshot (#1368, epic #1364, roadmap #1294
// decision 1), against a real PostgreSQL database with migrations V1 to V56
// applied (V56 adds `activity.design_snapshot` and
// `activity.design_schema_version`): the snapshot a launch stores, a launched
// design edited through PATCH /designs/:id without changing it (epic decision
// D), the launch of an incomplete or unavailable design still refused, the
// reader of helpers/activity-design.js and its fallback to the live design
// for an activity without a snapshot (decision A), DELETE /designs/:id
// still refusing a design that activities use, a launched design keeping its
// case and language (review of wave 2), and a session launched once.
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

async function createDesign(design, columns = {}) {
    const { status, body } = await asTeacher({
        method: "POST",
        path:   "/designs",
        body:   { design, visibility: "private", ...columns },
    });
    assert.equal(status, 200, JSON.stringify(body));
    return Number(body.id);
}

// A case of the teacher's, which a design of theirs may point at.
async function createCase() {
    const [row] = await query(`
        INSERT INTO ethical_cases (title, author_firstname, author_lastname, author_email, pdf_path, creator)
        VALUES ('Snapshot case', 'Ana', 'Author', $1, 'pending', $2)
        RETURNING id;
    `, [`${randomUUID()}@integration.test`, teacherId]);
    return Number(row.id);
}

function saveDesignWith(designId, design, columns) {
    return asTeacher({
        method: "PATCH",
        path:   `/designs/${designId}`,
        body:   { design, visibility: "private", ...columns },
    });
}

async function designColumns(designId) {
    const [row] = await query("SELECT case_id, language_code FROM designs WHERE id = $1;", [designId]);
    return { caseId: row.case_id === null ? null : Number(row.case_id), languageCode: row.language_code };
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

    // A session is launched once (review of wave 2): launching it again
    // with the same design is a retry, which keeps the first snapshot.
    it("answers a relaunch of the session with its activity, and keeps the first snapshot", async () => {
        const designId = await createDesign(completeDesignV2());
        const sessionId = await createSession();
        const first = await app.launch({ sessionId, designId, sessionCode: sessionCode() });
        const edited = completeDesignV2({ title: "Edited before the relaunch" });
        assert.equal((await saveDesign(designId, edited)).status, 200);

        const retry = await app.launch({ sessionId, designId, sessionCode: sessionCode() });

        assert.equal(retry.activityId, first.activityId);
        assert.equal(retry.retried, true);
        const activities = await activitiesOf(sessionId);
        assert.equal(activities.length, 1);
        assert.equal(activities[0].design_snapshot.title, "Reporting a colleague");
        assert.equal((await app.reader.getActivityDesign(sessionId)).title, "Reporting a colleague");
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

// Review of wave 2 (epic #1364): the snapshot holds the document only, and
// activities read the design's case and language from its row (roadmap
// #1294, decision 12). A design with activities keeps them; the rest of it
// stays editable.
describe("the case and language of a launched design", { skip: SKIP_REASON }, () => {
    async function launchedDesignWithCase() {
        const caseId = await createCase();
        const designId = await createDesign(completeDesignV2(), { caseId, languageCode: "es_CL" });
        const sessionId = await createSession();
        await app.launch({ sessionId, designId, sessionCode: sessionCode() });
        return { caseId, designId };
    }

    it("refuses a change of case, a cleared case and a change of language, and keeps the design", async () => {
        const { caseId, designId } = await launchedDesignWithCase();
        const otherCaseId = await createCase();
        const stored = await liveDesign(designId);
        const edited = completeDesignV2({ title: "Edited with a refused change" });

        for (const columns of [
            { caseId: otherCaseId, languageCode: "es_CL" },
            { caseId: null, languageCode: "es_CL" },
            { languageCode: "es_CL" },
            { caseId, languageCode: "en_US" },
        ]) {
            const { status, body } = await saveDesignWith(designId, edited, columns);

            assert.equal(status, 409, JSON.stringify(columns));
            assert.equal(body.code, "DESIGN_CASE_LOCKED");
            assert.match(body.message, /^This design has activities/u);
            assert.deepEqual(await designColumns(designId), { caseId, languageCode: "es_CL" });
            assert.deepEqual(await liveDesign(designId), stored, "nothing of the save is written");
        }
    });

    it("saves a new title, and a resend of the same case and language", async () => {
        const { caseId, designId } = await launchedDesignWithCase();
        const edited = completeDesignV2({ title: "Renamed after launch" });

        const sameColumns = await saveDesignWith(designId, edited, { caseId, languageCode: "es_CL" });
        assert.equal(sameColumns.status, 200, JSON.stringify(sameColumns.body));
        assert.deepEqual(await liveDesign(designId), edited);

        const omittedLanguage = await saveDesignWith(designId, completeDesignV2({ title: "Renamed again" }),
            { caseId: String(caseId) });
        assert.equal(omittedLanguage.status, 200, "a language left out keeps the stored one");
        assert.equal((await liveDesign(designId)).title, "Renamed again");
        assert.deepEqual(await designColumns(designId), { caseId, languageCode: "es_CL" });
    });

    it("lets a design without activities change both", async () => {
        const caseId = await createCase();
        const otherCaseId = await createCase();
        const designId = await createDesign(completeDesignV2(), { caseId, languageCode: "es_CL" });

        const changed = await saveDesignWith(designId, completeDesignV2(),
            { caseId: otherCaseId, languageCode: "en_US" });
        assert.equal(changed.status, 200, JSON.stringify(changed.body));
        assert.deepEqual(await designColumns(designId), { caseId: otherCaseId, languageCode: "en_US" });

        const cleared = await saveDesignWith(designId, completeDesignV2(), { caseId: null, languageCode: "en_US" });
        assert.equal(cleared.status, 200);
        assert.deepEqual(await designColumns(designId), { caseId: null, languageCode: "en_US" });
    });

    it("tells the editor that the design is in use", async () => {
        const { designId } = await launchedDesignWithCase();
        const unlaunched = await createDesign(completeDesignV2());

        const launched = await asTeacher({ method: "GET", path: `/designs/${designId}` });
        assert.equal(launched.body.result.inUse, true);
        const free = await asTeacher({ method: "GET", path: `/designs/${unlaunched}` });
        assert.equal(free.body.result.inUse, false);
    });
});
