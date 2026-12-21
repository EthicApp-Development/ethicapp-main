// Integration tests for the activity launch transaction, the AI service
// policy pin, the time mode (#1109) and the completeness recheck (#1355),
// against a real PostgreSQL database with every migration applied (the time
// mode needs V45, the stored completeness V54, the design snapshot V56).
// Snapshot and lock behavior cannot be checked with fakes.
//
// Run with `npm run test:integration`, setting ETHICAPP_INTEGRATION_DATABASE_URL
// to a disposable database. The tests insert users, designs, sessions and
// policy versions; versions are append-only and are never removed.

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";
import pg from "pg";

import { DesignIncompleteAtLaunchError, launchActivity } from "../activity-launch-helper.js";
import { pinSessionPolicy } from "../ai-service-policy.js";
import { UPDATE_DESIGN_SQL } from "../design-update.js";

const DATABASE_URL = process.env.ETHICAPP_INTEGRATION_DATABASE_URL;
const SKIP_REASON = DATABASE_URL
    ? false
    : "ETHICAPP_INTEGRATION_DATABASE_URL is not set; integration tests skipped.";

if (SKIP_REASON) {
    console.warn(SKIP_REASON);
}

let pool = null;

async function getPool() {
    pool ??= new pg.Pool({ connectionString: DATABASE_URL, max: 6 });
    return pool;
}

async function query(sql, params = []) {
    const db = await getPool();
    return (await db.query(sql, params)).rows;
}

// A design whose first phase has a duration, and a second one without.
const TIMED_DESIGN = { phases: [{ durationMinutes: 10 }, {}] };

// A document with a design schema version, which a launch copies into the
// activity's snapshot (#1368).
const V2_DOCUMENT = {
    schemaVersion: "ethicapp-design/v2",
    title:         "Launched",
    phases:        [],
};

// The stored completeness (V54) of an incomplete design.
const INCOMPLETENESS_ERRORS = [{ code: "no-phases", path: "/phases" }];

// A design stored complete unless `complete` says otherwise (#1355): launch
// refuses one whose stored completeness is not true.
async function createFixture({ document = {}, complete = true } = {}) {
    const suffix = randomUUID();
    const [user] = await query(`
        INSERT INTO users (name, mail, role)
        VALUES ('Integration teacher', $1, 'P')
        RETURNING id;
    `, [`${suffix}@integration.test`]);
    const completenessErrors = complete === null
        ? null
        : JSON.stringify(complete ? [] : INCOMPLETENESS_ERRORS);
    const [design] = await query(`
        INSERT INTO designs (creator, design, complete, completeness_errors)
        VALUES ($1, $2::jsonb, $3, $4::jsonb)
        RETURNING id;
    `, [user.id, JSON.stringify(document), complete, completenessErrors]);
    const [session] = await query(`
        INSERT INTO sessions (name, descr, creator, time, status, type)
        VALUES ('Integration session', '', $1, now(), 1, 'R')
        RETURNING id;
    `, [user.id]);
    return { userId: user.id, designId: design.id, sessionId: session.id };
}

async function insertPolicyVersion(note) {
    const [row] = await query(`
        INSERT INTO ai_service_policy_versions (allowed_service_ids, note)
        VALUES ('{}', $1)
        RETURNING id;
    `, [note]);
    return Number(row.id);
}

async function sessionState(sessionId) {
    const [row] = await query(`
        SELECT ai_service_policy_version_id AS pin,
               code,
               (SELECT count(*) FROM activity WHERE activity.session = sessions.id) AS activities
        FROM sessions
        WHERE id = $1;
    `, [sessionId]);
    return { pin: Number(row.pin), code: row.code, activities: Number(row.activities) };
}

async function designState(designId) {
    const [row] = await query(`
        SELECT locked,
               complete,
               (SELECT count(*) FROM activity WHERE activity.design = designs.id) AS activities
        FROM designs
        WHERE id = $1;
    `, [designId]);
    return { locked: row.locked === true, complete: row.complete, activities: Number(row.activities) };
}

// A save of the design as PATCH /designs/:id writes it: the content update
// with its completeness, whether or not the design is locked (#1368). The
// row's other fields are written back as they are.
async function saveDesign(client, designId, { complete }) {
    const [row] = await query(`
        SELECT case_id, visibility, public, license_code, attribution_text, language_code
        FROM designs
        WHERE id = $1;
    `, [designId]);
    return client.query(UPDATE_DESIGN_SQL, [
        JSON.stringify({ phases: [] }),
        row.case_id,
        designId,
        row.visibility,
        row.public,
        row.license_code,
        row.attribution_text,
        row.language_code,
        complete,
        JSON.stringify(complete ? [] : INCOMPLETENESS_ERRORS),
    ]);
}

async function storedTimeMode(sessionId) {
    const [row] = await query("SELECT time_mode FROM sessions WHERE id = $1;", [sessionId]);
    return row.time_mode;
}

async function connect() {
    return (await getPool()).connect();
}

async function waitUntilBlockedOnLock(pid) {
    for (let attempt = 0; attempt < 100; attempt += 1) {
        const [row] = await query(
            "SELECT wait_event_type FROM pg_stat_activity WHERE pid = $1;",
            [pid]
        );
        if (row?.wait_event_type === "Lock") {
            return;
        }
        await delay(50);
    }
    throw new Error(`Backend ${pid} never waited on a lock.`);
}

test.after(async () => {
    await pool?.end();
});

test("a launch pins the current version; a relaunch keeps it", { skip: SKIP_REASON }, async () => {
    const { designId, sessionId } = await createFixture();
    const current = await insertPolicyVersion("integration: current at launch");

    const first = await launchActivity({ sessionId, designId, sessionCode: "INT001" }, {
        connect,
    });
    assert.equal(first.policyVersionId, current);

    await insertPolicyVersion("integration: saved after launch");
    const second = await launchActivity({ sessionId, designId, sessionCode: "INT002" }, {
        connect,
    });

    assert.equal(second.policyVersionId, current);
    assert.deepEqual(await sessionState(sessionId), {
        pin:        current,
        code:       "INT001",
        activities: 2,
    });
});

test("a launch stores the time mode once; a relaunch keeps it (#1109)", {
    skip: SKIP_REASON,
}, async () => {
    const { designId, sessionId } = await createFixture({ document: TIMED_DESIGN });
    assert.equal(await storedTimeMode(sessionId), "none", "the column's default");

    await launchActivity({ sessionId, designId, sessionCode: "INT010", timeMode: "hard" }, {
        connect,
    });
    assert.equal(await storedTimeMode(sessionId), "hard");

    await launchActivity({ sessionId, designId, sessionCode: "INT011", timeMode: "soft" }, {
        connect,
    });
    assert.equal(await storedTimeMode(sessionId), "hard", "the relaunch keeps the first choice");
    assert.equal((await sessionState(sessionId)).activities, 2);
});

test("a launch without a mode stores none", { skip: SKIP_REASON }, async () => {
    const { designId, sessionId } = await createFixture({ document: TIMED_DESIGN });

    await launchActivity({ sessionId, designId, sessionCode: "INT012" }, { connect });
    assert.equal(await storedTimeMode(sessionId), "none");
});

test("a design without durations launches with none, whatever is asked", {
    skip: SKIP_REASON,
}, async () => {
    const { designId, sessionId } = await createFixture({ document: { phases: [{}, {}] } });

    await launchActivity({ sessionId, designId, sessionCode: "INT013", timeMode: "soft" }, {
        connect,
    });
    assert.equal(await storedTimeMode(sessionId), "none");
});

test("a failed launch rolls back the pin, the code and the activity", {
    skip: SKIP_REASON,
}, async () => {
    const { sessionId } = await createFixture();
    const before = await sessionState(sessionId);
    await insertPolicyVersion("integration: newer than the session");

    await assert.rejects(launchActivity(
        { sessionId, designId: -1, sessionCode: "INT003" },
        { connect }
    ));

    assert.deepEqual(await sessionState(sessionId), before);
});

test("a concurrent launch keeps the pin of the launch that committed first", {
    skip: SKIP_REASON,
}, async () => {
    const { designId, sessionId } = await createFixture();
    const pinnedByA = await insertPolicyVersion("integration: pinned by launch A");

    // Launch A pins the session and holds its transaction open.
    const clientA = await connect();
    try {
        await clientA.query("BEGIN");
        assert.equal(await pinSessionPolicy(clientA, sessionId), pinnedByA);

        // A newer policy is committed while A is still open.
        const newer = await insertPolicyVersion("integration: saved during launch A");
        assert.ok(newer > pinnedByA);

        // Launch B starts and must wait for A's lock on the session.
        const clientB = await connect();
        const [{ pid }] = (await clientB.query("SELECT pg_backend_pid() AS pid;")).rows;
        const launchB = launchActivity(
            { sessionId, designId, sessionCode: "INT005" },
            { connect: async () => clientB }
        );
        await waitUntilBlockedOnLock(pid);

        // A finishes its launch.
        await clientA.query("UPDATE sessions SET code = $1 WHERE id = $2;", ["INT004", sessionId]);
        await clientA.query("INSERT INTO activity (design, session) VALUES ($1, $2);", [
            designId,
            sessionId,
        ]);
        await clientA.query("COMMIT");

        const resultB = await launchB;
        assert.equal(resultB.policyVersionId, pinnedByA);
        assert.equal((await sessionState(sessionId)).pin, pinnedByA);
    } catch (error) {
        await clientA.query("ROLLBACK").catch(() => {});
        throw error;
    } finally {
        clientA.release();
    }
});

// Decision B of epic #1321 (#1355): the route checks the stored completeness
// before the launch transaction. A save that commits an incomplete document
// in between is seen when the launch locks the design's row.
test("a launch refuses a design whose stored completeness is not true, and leaves nothing", {
    skip: SKIP_REASON,
}, async () => {
    for (const complete of [false, null]) {
        const { designId, sessionId } = await createFixture({ complete });
        const before = await sessionState(sessionId);

        await assert.rejects(
            launchActivity({ sessionId, designId, sessionCode: "INT020" }, { connect }),
            DesignIncompleteAtLaunchError,
            String(complete)
        );

        assert.deepEqual(await sessionState(sessionId), before, String(complete));
        assert.deepEqual(await designState(designId), { locked: false, complete, activities: 0 });
    }
});

test("a launch that waits for a save of an incomplete design is refused once the save commits", {
    skip: SKIP_REASON,
}, async () => {
    const { designId, sessionId } = await createFixture();
    const before = await sessionState(sessionId);

    // The save updates the design and holds its transaction open.
    const saving = await connect();
    try {
        await saving.query("BEGIN");
        const saved = await saveDesign(saving, designId, { complete: false });
        assert.equal(saved.rowCount, 1);

        // The launch passed the route's check (the committed row is still
        // complete) and waits for the save's lock on the design's row.
        const launching = await connect();
        const [{ pid }] = (await launching.query("SELECT pg_backend_pid() AS pid;")).rows;
        const launch = launchActivity(
            { sessionId, designId, sessionCode: "INT021" },
            { connect: async () => launching }
        );
        const refused = assert.rejects(launch, DesignIncompleteAtLaunchError);
        await waitUntilBlockedOnLock(pid);

        await saving.query("COMMIT");
        await refused;
    } catch (error) {
        await saving.query("ROLLBACK").catch(() => {});
        throw error;
    } finally {
        saving.release();
    }

    assert.deepEqual(await sessionState(sessionId), before);
    assert.deepEqual(await designState(designId), { locked: false, complete: false, activities: 0 });
});

// Epic #1364, decision D (#1368): a save no longer refuses a launched design.
// One that waits for a launch changes the design once the launch commits, and
// the activity keeps the snapshot of the row the launch locked.
test("a save that waits for a launch changes the design after it, not the activity's snapshot", {
    skip: SKIP_REASON,
}, async () => {
    const { designId, sessionId } = await createFixture({ document: V2_DOCUMENT });

    // The launch runs up to its COMMIT, which waits, so its transaction
    // holds the design's row.
    const launching = await connect();
    let reachCommit;
    let commitLaunch;
    const atCommit = new Promise((resolve) => {
        reachCommit = resolve;
    });
    const committing = new Promise((resolve) => {
        commitLaunch = resolve;
    });
    const heldClient = {
        async query(sql, params) {
            if (sql === "COMMIT") {
                reachCommit();
                await committing;
            }
            return launching.query(sql, params);
        },
        release: () => launching.release(),
    };
    const launch = launchActivity(
        { sessionId, designId, sessionCode: "INT022" },
        { connect: async () => heldClient }
    );

    const saving = await connect();
    try {
        await Promise.race([atCommit, launch]);

        const [{ pid }] = (await saving.query("SELECT pg_backend_pid() AS pid;")).rows;
        const save = saveDesign(saving, designId, { complete: false });
        await waitUntilBlockedOnLock(pid);

        commitLaunch();
        await launch;
        const saved = await save;
        assert.equal(saved.rowCount, 1, "the save went on once the launch committed");
    } finally {
        commitLaunch();
        await launch.catch(() => {});
        saving.release();
    }

    // The launch still sets the lock, which no save reads.
    assert.deepEqual(await designState(designId), { locked: true, complete: false, activities: 1 });
    const [activity] = await query(`
        SELECT design_snapshot, design_schema_version
        FROM activity
        WHERE session = $1;
    `, [sessionId]);
    assert.deepEqual(activity, {
        design_snapshot:       V2_DOCUMENT,
        design_schema_version: "ethicapp-design/v2",
    });
});
