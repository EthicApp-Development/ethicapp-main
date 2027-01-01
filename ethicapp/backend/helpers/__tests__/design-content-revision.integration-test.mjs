// Integration tests for the design content revision (V60, epic #1414
// decision 9, #1434), against a real PostgreSQL database with migrations V1
// to V60 applied: the columns and their check; a save through
// PATCH /designs/:id raising `designs.content_revision` only when the document
// changes, and visibility and archiving leaving it; the launch copying it into
// `activity.design_revision`; and the carry of a correction to the library
// design (helpers/design-correction-carry.js, with the real design save):
// two activities of one design, of which only the first carries, and a carry
// racing a manual save of the same design, in both orders, with the row
// locks deciding which one wins.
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
    individualPhase,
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
    return requestRouter(app.router, { ...request, session: { uid: teacherId, role: "P" } });
}

async function createDesign(design = completeDesignV2()) {
    const { status, body } = await asTeacher({
        method: "POST", path: "/designs", body: { design, visibility: "private" },
    });
    assert.equal(status, 200, JSON.stringify(body));
    return Number(body.id);
}

async function patchDesign(designId, design) {
    const { status, body } = await asTeacher({
        method: "PATCH", path: `/designs/${designId}`, body: { design, visibility: "private" },
    });
    assert.equal(status, 200, JSON.stringify(body));
}

async function designRow(designId) {
    const [row] = await query(`
        SELECT design, content_revision, visibility, archived, license_code, language_code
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

function questionText(row) {
    return row.design.phases[0].items[0].definition.q_text;
}

// A manual save of the design as PATCH /designs/:id writes it, with the
// row's other fields as they are, on `connect`.
async function manualSave(designId, document, connect) {
    const row = await designRow(designId);
    return app.saveDesignContent({
        designId,
        document,
        caseId:             null,
        visibility:         row.visibility,
        isPublic:           false,
        licenseCode:        row.license_code,
        attributionText:    null,
        languageCode:       row.language_code,
        complete:           true,
        completenessErrors: [],
    }, { connect });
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

describe("V60: designs.content_revision and activity.design_revision", { skip: SKIP_REASON }, () => {
    it("starts designs at 1, refuses a revision below 1, and leaves activities without one",
        async () => {
            const designId = await createDesign();
            assert.equal((await designRow(designId)).content_revision, 1);
            await assert.rejects(
                query("UPDATE designs SET content_revision = 0 WHERE id = $1;", [designId]),
                error => error.code === "23514"
                    && error.constraint === "designs_content_revision_check",
            );
            const columns = await query(`
                SELECT table_name, column_name, is_nullable, column_default
                FROM information_schema.columns
                WHERE table_schema = current_schema()
                  AND (table_name, column_name) IN (('designs', 'content_revision'),
                                                    ('activity', 'design_revision'))
                ORDER BY table_name;
            `);
            assert.deepEqual(columns, [
                { table_name:     "activity", column_name:    "design_revision", is_nullable:    "YES",
                    column_default: null },
                { table_name:     "designs", column_name:    "content_revision", is_nullable:    "NO",
                    column_default: "1" },
            ]);
        });
});

describe("saving a design raises its content revision", { skip: SKIP_REASON }, () => {
    it("a changed document raises it; the same document, visibility and archiving do not",
        async () => {
            const designId = await createDesign();

            const changed = completeDesignV2({ title: "Renamed" });
            await patchDesign(designId, changed);
            assert.equal((await designRow(designId)).content_revision, 2);

            // The same document, its keys in another order.
            const reordered = Object.fromEntries(Object.entries(changed).reverse());
            await patchDesign(designId, reordered);
            assert.equal((await designRow(designId)).content_revision, 2);

            const toggled = await asTeacher({
                method: "PATCH", path: `/designs/${designId}/toggle_public`,
            });
            assert.equal(toggled.status, 200, JSON.stringify(toggled.body));
            const archived = await asTeacher({
                method: "PATCH", path: `/designs/${designId}/archive`, body: { archived: true },
            });
            assert.equal(archived.status, 200, JSON.stringify(archived.body));

            const row = await designRow(designId);
            assert.notEqual(row.visibility, "private", "the visibility changed");
            assert.equal(row.archived, true);
            assert.equal(row.content_revision, 2);
        });
});

describe("the launch copies the design's content revision", { skip: SKIP_REASON }, () => {
    it("stores the revision of the design it launched", async () => {
        const designId = await createDesign();
        await patchDesign(designId, completeDesignV2({ title: "Second" }));
        await patchDesign(designId, completeDesignV2({ title: "Third" }));

        const sessionId = await launched(designId);

        assert.equal(await activityRevision(sessionId), 3);
    });
});

describe("carrying a correction to an unchanged design (#1434)", { skip: SKIP_REASON }, () => {
    it("carries for the first activity of a design, and then not for a second one", async () => {
        const designId = await createDesign();
        const first = await launched(designId);
        const second = await launched(designId);
        const carrier = app.carrier();

        const carried = await carrier.carryCorrection(
            textCorrection(first, ORIGINAL_TEXT, "Should Ana tell her manager?"));
        const refused = await carrier.carryCorrection(
            textCorrection(second, ORIGINAL_TEXT, "Should Ana tell HR?"));
        // The first activity's next correction is still carried.
        const again = await carrier.carryCorrection(textCorrection(first,
            "Should Ana tell her manager?", "Should Ana tell her manager now?"));

        assert.deepEqual(carried,
            { applied: [{ phaseKey: PHASE_KEYS[0], itemKey: ITEM_KEYS[0] }], skipped: [] });
        assert.deepEqual(refused, { error: "design-changed" });
        assert.deepEqual(again.applied.length, 1);
        const row = await designRow(designId);
        assert.equal(questionText(row), "Should Ana tell her manager now?");
        assert.equal(row.content_revision, 3);
        assert.deepEqual([await activityRevision(first), await activityRevision(second)], [3, 1]);
        assert.equal(scheduled.length, 2, "each carried save regenerates the analyses");
    });

    it("does not carry once the design was edited, even in another phase", async () => {
        const designId = await createDesign(completeDesignV2({
            phases: [individualPhase(), individualPhase(PHASE_KEYS[1], {
                items: [semanticDifferentialItem(ITEM_KEYS[1])],
            })],
        }));
        const sessionId = await launched(designId);
        const edited = (await designRow(designId)).design;
        edited.phases[1].instructions = "Edited by hand after the launch.";
        await patchDesign(designId, edited);

        const result = await app.carrier().carryCorrection(
            textCorrection(sessionId, ORIGINAL_TEXT, "Should Ana tell her manager?"));

        assert.deepEqual(result, { error: "design-changed" });
        const row = await designRow(designId);
        assert.equal(questionText(row), ORIGINAL_TEXT);
        assert.equal(row.content_revision, 2);
        assert.equal(await activityRevision(sessionId), 1);
        assert.deepEqual(scheduled, []);
    });

    it("does not carry for an activity without a revision (launched before V60)", async () => {
        const designId = await createDesign();
        const sessionId = await launched(designId);
        await query("UPDATE activity SET design_revision = NULL WHERE session = $1;", [sessionId]);

        const result = await app.carrier().carryCorrection(
            textCorrection(sessionId, ORIGINAL_TEXT, "Should Ana tell her manager?"));

        assert.deepEqual(result, { error: "design-changed" });
        assert.equal((await designRow(designId)).content_revision, 1);
    });

    it("loses to a manual save that holds the design's row, and writes nothing", async () => {
        const designId = await createDesign();
        const sessionId = await launched(designId);
        const manualDocument = completeDesignV2({ title: "Saved by hand" });

        const manualGate = gatedConnect();
        const manual = manualSave(designId, manualDocument, manualGate.connect);
        await manualGate.reached;
        // The carry reads revision 1, committed, and waits for the row.
        const carryClient = recordingConnect();
        const carry = app.carrier(carryClient.connect).carryCorrection(
            textCorrection(sessionId, ORIGINAL_TEXT, "Should Ana tell her manager?"));
        await waitUntilBlockedOnLock(carryClient.recorded);
        manualGate.open();

        assert.deepEqual(await manual, { saved: true, contentRevision: 2 });
        assert.deepEqual(await carry, { error: "design-changed" });
        const row = await designRow(designId);
        assert.deepEqual(row.design, manualDocument, "only the manual save changed the design");
        assert.equal(questionText(row), ORIGINAL_TEXT);
        assert.equal(row.content_revision, 2);
        assert.equal(await activityRevision(sessionId), 1);
        assert.deepEqual(scheduled, []);
    });

    it("wins over a manual save that waits for the design's row, and the activity stops carrying",
        async () => {
            const designId = await createDesign();
            const sessionId = await launched(designId);
            const manualDocument = completeDesignV2({ title: "Saved by hand" });

            const carryGate = gatedConnect();
            const carry = app.carrier(carryGate.connect).carryCorrection(
                textCorrection(sessionId, ORIGINAL_TEXT, "Should Ana tell her manager?"));
            await carryGate.reached;
            const manualClient = recordingConnect();
            const manual = manualSave(designId, manualDocument, manualClient.connect);
            await waitUntilBlockedOnLock(manualClient.recorded);
            carryGate.open();

            assert.equal((await carry).applied.length, 1);
            // PATCH /designs/:id sends no expected revision: the waiting save
            // is written after the carry, as the editor's later save.
            assert.deepEqual(await manual, { saved: true, contentRevision: 3 });
            assert.equal(await activityRevision(sessionId), 2);
            assert.equal((await designRow(designId)).content_revision, 3);

            const later = await app.carrier().carryCorrection(textCorrection(sessionId,
                "Should Ana tell her manager?", "Should Ana tell her manager now?"));
            assert.deepEqual(later, { error: "design-changed" });
        });
});
