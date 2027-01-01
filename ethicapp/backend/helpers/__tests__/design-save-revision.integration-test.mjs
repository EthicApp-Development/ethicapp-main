// Integration tests for the design editor's save revision (#1438), against a
// real PostgreSQL database with migrations V1 to V60 applied: GET
// /designs/:id returns the design's content revision; a correction of an
// activity carried to its library design (helpers/design-correction-carry.js,
// with the real design save) raises it; and a PATCH /designs/:id that sends
// the revision loaded before the carry answers 409 DESIGN_CHANGED with the
// stored revision and writes nothing, so the carried correction stays. A save
// with the stored revision, or without one, is written. And a save with a
// revision that waits for the row a carry holds is refused once the carry
// commits: the check reads the locked row.
//
// The AI service registry is replaced with stubs, so no external service is
// reached, and the analyses scheduler by a spy. Run with
// `npm run test:integration`, setting ETHICAPP_INTEGRATION_DATABASE_URL to a
// disposable database. The tests insert users, designs, sessions and
// activities, and do not remove them.

/* global console, process */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { after, before, beforeEach, describe, it, mock } from "node:test";
import pg from "pg";

import { requestRouter } from "../../controllers/__tests__/fake-pg-pool.mjs";
import {
    completeDesignV2,
    ITEM_KEYS,
    PHASE_KEYS,
    semanticDifferentialItem,
} from "../../controllers/__tests__/design-v2-documents.mjs";

const DATABASE_URL = process.env.ETHICAPP_INTEGRATION_DATABASE_URL;
const SKIP_REASON = DATABASE_URL
    ? false
    : "ETHICAPP_INTEGRATION_DATABASE_URL is not set; integration tests skipped.";

if (SKIP_REASON) {
    console.warn(SKIP_REASON);
}

let pool = null;
const query = async (sql, params = []) => (await pool.query(sql, params)).rows;

let app = null;
let teacherId = null;
let scheduled = [];

async function loadApplication() {
    process.env.DATABASE_URL = DATABASE_URL;
    pool = new pg.Pool({ connectionString: DATABASE_URL, max: 8 });

    const [
        { default: router },
        { launchActivity },
        { offerDesignAnalysesAfterLaunch, prepareDesignAnalysesCopy },
        { createDesignCorrectionCarrier },
        { updateDesign },
        { saveDesignContent },
        { default: registry },
        config,
        rpg2,
    ] = await Promise.all([
        import("../../controllers/designs.js"),
        import("../activity-launch-helper.js"),
        import("../activity-design-analyses.js"),
        import("../design-correction-carry.js"),
        import("../design-save.js"),
        import("../design-update.js"),
        import("../../services/external-services.service.js"),
        import("../../config/database.config.js"),
        import("../../db/rest-pg-2.js"),
    ]);
    mock.method(registry, "initialize", async () => {});
    mock.method(registry, "getCurrentPolicyVersion", async () => null);
    mock.method(registry, "usableServiceIds", async () => []);
    mock.method(registry, "getUsableServiceIdsForScope", async () => []);

    const poolQuery = ({ sql, sqlParams }) => query(sql, sqlParams);

    // A carrier whose design save runs on `connect`: the suite's pool, or a
    // client that waits before it commits.
    function carrier(connect = () => pool.connect()) {
        return createDesignCorrectionCarrier({
            updateDesign: save => updateDesign(save, {
                save:             content => saveDesignContent(content, { connect }),
                scheduleAnalyses: (designId, options) => scheduled.push({ designId, ...options }),
            }),
            logger: { warn() {}, error() {} },
        });
    }

    return {
        router,
        carrier,
        saveDesignContent,
        launch: (sessionId, designId) => launchActivity({
            sessionId, designId, sessionCode: randomUUID().slice(0, 6).toUpperCase(),
        }, {
            connect:               () => pool.connect(),
            prepareDesignAnalyses: args => prepareDesignAnalysesCopy(args, { query: poolQuery }),
            offerDesignAnalyses:   args => offerDesignAnalysesAfterLaunch(args, { query: poolQuery }),
        }),
        async close() {
            mock.restoreAll();
            await (await rpg2.getDBInstance(config.dbconnString)).end();
            await pool.end();
        },
    };
}

function asTeacher(request) {
    return requestRouter(app.router, {
        ...request,
        session: { uid: teacherId, role: "P" },
        headers: { "Accept-Language": "en-US" },
    });
}

async function createDesign(design = completeDesignV2()) {
    const { status, body } = await asTeacher({
        method: "POST", path: "/designs", body: { design, visibility: "private" },
    });
    assert.equal(status, 200, JSON.stringify(body));
    return Number(body.id);
}

// The design as the editor loads it.
async function loadedDesign(designId) {
    const { status, body } = await asTeacher({ path: `/designs/${designId}` });
    assert.equal(status, 200, JSON.stringify(body));
    return body.result;
}

// The editor's save: its document, with or without the revision it loaded.
function editorSave(designId, design, expectedContentRevision) {
    return asTeacher({
        method: "PATCH",
        path:   `/designs/${designId}`,
        body:   {
            design,
            visibility: "private",
            tagIds:     [],
            ...(expectedContentRevision === undefined ? {} : { expectedContentRevision }),
        },
    });
}

async function designRow(designId) {
    const [row] = await query(`
        SELECT design, content_revision, visibility, license_code, language_code
        FROM designs
        WHERE id = $1;
    `, [designId]);
    return row;
}

async function activityRevision(sessionId) {
    const [row] = await query("SELECT design_revision FROM activity WHERE session = $1;",
        [sessionId]);
    return row.design_revision;
}

async function createSession() {
    const [row] = await query(`
        INSERT INTO sessions (name, descr, creator, time, status, type)
        VALUES ('Integration session', '', $1, now(), 1, 'R')
        RETURNING id;
    `, [teacherId]);
    return Number(row.id);
}

// A launched activity of the design.
async function launched(designId) {
    const sessionId = await createSession();
    await app.launch(sessionId, designId);
    return sessionId;
}

// A committed text correction of the design's question, from `before` to
// `after`, as the corrector gives it to the carry.
function textCorrection(sessionId, before, after) {
    const definition = semanticDifferentialItem().definition;
    return {
        kind:          "item-instance",
        phaseKey:      PHASE_KEYS[0],
        itemKey:       ITEM_KEYS[0],
        before:        { ...definition, q_text: before },
        after:         { ...definition, q_text: after },
        changedFields: ["q_text"],
        sessionId,
        teacherId,
    };
}

const ORIGINAL_TEXT = semanticDifferentialItem().definition.q_text;
const CARRIED_TEXT = "Should Ana tell her manager?";

function questionText(row) {
    return row.design.phases[0].items[0].definition.q_text;
}

// A client of its own, outside the pool, so that no test changes a pooled
// client; released by closing it.
async function dedicatedClient() {
    const client = new pg.Client({ connectionString: DATABASE_URL });
    await client.connect();
    client.release = () => client.end();
    return client;
}

// A connect whose client waits at COMMIT until `open()` is called, and that
// says when it got there.
function gatedConnect() {
    let reach;
    let open;
    const reached = new Promise((resolve) => {
        reach = resolve;
    });
    const opened = new Promise((resolve) => {
        open = resolve;
    });
    return {
        reached,
        open:    () => open(),
        connect: async () => {
            const client = await dedicatedClient();
            const run = client.query.bind(client);
            client.query = async (...args) => {
                if (args[0] === "COMMIT") {
                    reach();
                    await opened;
                }
                return run(...args);
            };
            return client;
        },
    };
}

// A connect that records the backend of the client it checks out.
function recordingConnect() {
    const recorded = { pid: null };
    return {
        recorded,
        connect: async () => {
            const client = await dedicatedClient();
            recorded.pid = client.processID;
            return client;
        },
    };
}

async function waitUntilBlockedOnLock(recorded) {
    for (let attempt = 0; attempt < 200; attempt += 1) {
        if (recorded.pid !== null) {
            const [row] = await query(
                "SELECT wait_event_type FROM pg_stat_activity WHERE pid = $1;", [recorded.pid]);
            if (row?.wait_event_type === "Lock") {
                return;
            }
        }
        await delay(25);
    }
    throw new Error("The save never waited on a lock.");
}

before(async () => {
    if (SKIP_REASON) {
        return;
    }
    app = await loadApplication();
    const [user] = await query(`
        INSERT INTO users (name, mail, role)
        VALUES ('Integration teacher', $1, 'P')
        RETURNING id;
    `, [`${randomUUID()}@integration.test`]);
    teacherId = Number(user.id);
});

after(async () => {
    await app?.close();
});

beforeEach(() => {
    scheduled = [];
});

describe("an editor's save after a carry (#1438)", { skip: SKIP_REASON }, () => {
    it("refuses the revision loaded before the carry, and the carried correction stays",
        async () => {
            const designId = await createDesign();
            const sessionId = await launched(designId);
            // The editor opens the design.
            const opened = await loadedDesign(designId);
            assert.equal(opened.contentRevision, 1);

            // The dashboard carries a correction to the design.
            const carried = await app.carrier().carryCorrection(
                textCorrection(sessionId, ORIGINAL_TEXT, CARRIED_TEXT));
            assert.equal(carried.applied.length, 1, JSON.stringify(carried));
            assert.equal((await designRow(designId)).content_revision, 2);

            // The editor saves its older copy, with the revision it loaded.
            const edited = { ...opened.design, title: "Edited in the editor" };
            const { status, body } = await editorSave(designId, edited, opened.contentRevision);

            assert.equal(status, 409, JSON.stringify(body));
            assert.deepEqual(Object.keys(body).sort(), ["code", "contentRevision", "error"]);
            assert.equal(body.code, "DESIGN_CHANGED");
            assert.equal(body.contentRevision, 2);
            assert.match(body.error, /^The design changed since it was opened/u);
            const row = await designRow(designId);
            assert.equal(questionText(row), CARRIED_TEXT, "the carried correction stays");
            assert.equal(row.design.title, completeDesignV2().title);
            assert.equal(row.content_revision, 2);
            assert.equal(await activityRevision(sessionId), 2, "the activity still carries");
            assert.equal(scheduled.length, 1, "only the carry regenerated the analyses");

            // Reloaded, the editor saves with the stored revision.
            const reloaded = await loadedDesign(designId);
            assert.equal(reloaded.contentRevision, 2);
            assert.equal(questionText(reloaded), CARRIED_TEXT);
            const saved = await editorSave(designId,
                { ...reloaded.design, title: "Edited in the editor" }, reloaded.contentRevision);

            assert.equal(saved.status, 200, JSON.stringify(saved.body));
            assert.equal(saved.body.contentRevision, 3);
            const savedRow = await designRow(designId);
            assert.equal(savedRow.design.title, "Edited in the editor");
            assert.equal(questionText(savedRow), CARRIED_TEXT);
        });

    it("writes a save without a revision as before, over the carried correction", async () => {
        const designId = await createDesign();
        const sessionId = await launched(designId);
        const opened = await loadedDesign(designId);
        await app.carrier().carryCorrection(textCorrection(sessionId, ORIGINAL_TEXT, CARRIED_TEXT));

        const { status, body } = await editorSave(designId, opened.design);

        assert.equal(status, 200, JSON.stringify(body));
        assert.equal(body.contentRevision, 3);
        assert.equal(questionText(await designRow(designId)), ORIGINAL_TEXT);
    });

    it("answers a save that changes nothing with the same revision, so it never conflicts with itself",
        async () => {
            const designId = await createDesign();
            const opened = await loadedDesign(designId);

            const first = await editorSave(designId, opened.design, opened.contentRevision);
            const second = await editorSave(designId, opened.design, first.body.contentRevision);

            assert.deepEqual([first.status, first.body.contentRevision], [200, 1]);
            assert.deepEqual([second.status, second.body.contentRevision], [200, 1]);
        });

    it("refuses a save with a revision that waited for the row a carry held", async () => {
        const designId = await createDesign();
        const sessionId = await launched(designId);
        const opened = await loadedDesign(designId);
        const row = await designRow(designId);

        const carryGate = gatedConnect();
        const carry = app.carrier(carryGate.connect).carryCorrection(
            textCorrection(sessionId, ORIGINAL_TEXT, CARRIED_TEXT));
        await carryGate.reached;
        // The save reads revision 1, committed, and waits for the row.
        const saveClient = recordingConnect();
        const save = app.saveDesignContent({
            designId,
            document:                { ...opened.design, title: "Edited in the editor" },
            caseId:                  null,
            visibility:              row.visibility,
            isPublic:                false,
            licenseCode:             row.license_code,
            attributionText:         null,
            languageCode:            row.language_code,
            complete:                true,
            completenessErrors:      [],
            expectedContentRevision: opened.contentRevision,
        }, { connect: saveClient.connect });
        await waitUntilBlockedOnLock(saveClient.recorded);
        carryGate.open();

        assert.equal((await carry).applied.length, 1);
        assert.deepEqual(await save,
            { saved: false, reason: "design-changed", contentRevision: 2 });
        const stored = await designRow(designId);
        assert.equal(questionText(stored), CARRIED_TEXT);
        assert.equal(stored.design.title, completeDesignV2().title);
        assert.equal(stored.content_revision, 2);
    });
});
