import assert from "node:assert/strict";
import console from "node:console";
import test from "node:test";

import {
    copyDesignAnalysesAtLaunch,
    prepareDesignAnalysesCopy,
} from "../activity-design-analyses.js";
import {
    DesignIncompleteAtLaunchError,
    designIncompleteAtLaunchRefusal,
    designSnapshotOf,
    launchActivity,
    SessionAlreadyLaunchedError,
    sessionAlreadyLaunchedRefusal,
} from "../activity-launch-helper.js";

const normalize = sql => sql.replace(/\s+/g, " ").trim();

const SESSION_LOCK = "SELECT ai_service_policy_version_id FROM sessions WHERE id = $1 FOR UPDATE;";
const SESSION_ACTIVITIES = "SELECT id, design FROM activity WHERE session = $1;";
const DESIGN_SELECT = "SELECT design, complete, content_revision FROM designs WHERE id = $1 FOR UPDATE;";
const SAVEPOINT = "SAVEPOINT launch_design_analyses_copy;";
const RELEASE_SAVEPOINT = "RELEASE SAVEPOINT launch_design_analyses_copy;";
const ROLLBACK_TO_SAVEPOINT = "ROLLBACK TO SAVEPOINT launch_design_analyses_copy;";
const ACTIVITY_INSERT = "INSERT INTO activity (design, session, design_snapshot, design_schema_version, "
    + "design_revision) VALUES ($1, $2, $3::jsonb, $4, $5) RETURNING id;";
const ACTIVITY_ID = 88;

// A complete ethicapp-design/v2 document, as a save stores it.
const V2_DOCUMENT = Object.freeze({
    schemaVersion: "ethicapp-design/v2",
    title:         "Privacy",
    phases:        [{ key: "f611309f-8bd8-4872-be0b-64eb4e6d96b4", items: [] }],
});

// A fake `pg` client that records statements, optionally failing on one of
// them. `design`, `complete` and `contentRevision` are the document, the
// stored completeness and the content revision (V60) the launch reads from
// `designs`; `missing` answers no row. `activities` are
// the session's activity once it is locked (at most one, V57), and `pinned`
// its policy version.
function makeClient({
    failOn = null, design = V2_DOCUMENT, complete = true, missing = false, activities = [], pinned = 5,
    contentRevision = 1,
} = {}) {
    const log = [];
    const params = [];
    const client = {
        released: false,
        async query(sql, values = []) {
            const statement = normalize(sql);
            log.push(statement);
            params.push(values);
            if (failOn && failOn.test(statement)) {
                throw new Error(`Failed: ${statement}`);
            }
            if (statement === SESSION_LOCK) {
                return { rows: [{ ai_service_policy_version_id: pinned }] };
            }
            if (statement === SESSION_ACTIVITIES) {
                return { rows: activities };
            }
            if (statement === DESIGN_SELECT) {
                return {
                    rows: missing ? [] : [{ design, complete, content_revision: contentRevision }],
                };
            }
            if (statement === ACTIVITY_INSERT) {
                return { rows: [{ id: ACTIVITY_ID }] };
            }
            return { rows: [] };
        },
        release() {
            client.released = true;
        },
    };
    return { client, log, params };
}

function makePin(log, result = 5) {
    const calls = [];
    const pin = async (client, sessionId) => {
        calls.push({ client, sessionId });
        log.push("PIN");
        return result;
    };
    return { pin, calls };
}

const LAUNCH = { sessionId: 12, designId: 34, sessionCode: "ABC123" };

// The launch's dependencies with `client` and `pin`: no analyses are prepared,
// copied or offered unless the test passes its own.
function deps(client, pin, overrides = {}) {
    return {
        connect:               async () => client,
        pinSessionPolicy:      pin,
        prepareDesignAnalyses: async () => null,
        copyDesignAnalyses:    async () => ({ copied: [], deferred: [] }),
        offerDesignAnalyses:   async () => [],
        ...overrides,
    };
}

// The statements of a launch from its start up to the pin.
const LAUNCH_START = ["BEGIN", SESSION_LOCK, SESSION_ACTIVITIES, "PIN"];

test("launchActivity: pins the session inside the launch transaction", async () => {
    const { client, log } = makeClient();
    const { pin, calls } = makePin(log);

    const result = await launchActivity(LAUNCH, deps(client, pin));

    assert.deepEqual(result, { policyVersionId: 5, activityId: ACTIVITY_ID, retried: false });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].client, client);
    assert.equal(calls[0].sessionId, 12);

    assert.deepEqual(log.slice(0, 4), LAUNCH_START);
    assert.match(log[4], /^UPDATE sessions SET code = \$1 WHERE id = \$2 AND code IS NULL;$/);
    assert.match(log[5], /^UPDATE sessions SET ai_services_enabled = \$1 WHERE id = \$2 AND NOT EXISTS \(/);
    assert.equal(log[6], DESIGN_SELECT);
    assert.match(log[7], /^UPDATE sessions SET time_mode = \$1 WHERE id = \$2 AND NOT EXISTS \(/);
    assert.equal(log[8], ACTIVITY_INSERT);
    assert.equal(log[9], SAVEPOINT);
    assert.equal(log[10], RELEASE_SAVEPOINT);
    assert.equal(log[11], "COMMIT");
    assert.equal(log.length, 12);
    assert.ok(!log.some(statement => statement.startsWith("UPDATE designs")),
        "the activity row marks the design in use; nothing is written to it");
    assert.ok(client.released);
});

test("launchActivity: stores the AI services switch, on unless turned off (#970)", async () => {
    const switchOf = async (launch) => {
        const { client, log, params } = makeClient();
        const { pin } = makePin(log);
        await launchActivity(launch, deps(client, pin));
        const index = log.findIndex(statement => statement.startsWith("UPDATE sessions SET ai_services_enabled"));
        assert.ok(index > 0);
        // Only while the session has no activity, so a relaunch keeps it.
        assert.match(log[index], /NOT EXISTS \( SELECT 1 FROM activity WHERE activity.session = sessions.id \)/);
        assert.ok(index < log.findIndex(statement => statement.startsWith("INSERT INTO activity")));
        return params[index - 1];
    };

    assert.deepEqual(await switchOf(LAUNCH), [true, 12]);
    assert.deepEqual(await switchOf({ ...LAUNCH, aiServicesEnabled: true }), [true, 12]);
    assert.deepEqual(await switchOf({ ...LAUNCH, aiServicesEnabled: false }), [false, 12]);
});

test("launchActivity: stores the time mode of a design with durations (#1109)", async () => {
    const TIMED = { ...V2_DOCUMENT, phases: [{ durationMinutes: 10 }, {}] };
    const storedMode = async (launch, design) => {
        const { client, log, params } = makeClient({ design });
        const { pin } = makePin(log);
        await launchActivity(launch, deps(client, pin));
        const index = log.findIndex(statement => statement.startsWith("UPDATE sessions SET time_mode"));
        assert.ok(index > 0);
        // Only while the session has no activity, so a relaunch keeps it.
        assert.match(log[index], /NOT EXISTS \( SELECT 1 FROM activity WHERE activity.session = sessions.id \)/);
        assert.ok(index < log.findIndex(statement => statement.startsWith("INSERT INTO activity")));
        // The design is read inside the transaction, with the launch's design id.
        assert.deepEqual(params[log.indexOf(DESIGN_SELECT) - 1], [34]);
        return params[index - 1];
    };

    assert.deepEqual(await storedMode(LAUNCH, TIMED), ["none", 12]);
    assert.deepEqual(await storedMode({ ...LAUNCH, timeMode: "soft" }, TIMED), ["soft", 12]);
    assert.deepEqual(await storedMode({ ...LAUNCH, timeMode: "hard" }, TIMED), ["hard", 12]);
    assert.deepEqual(await storedMode({ ...LAUNCH, timeMode: "none" }, TIMED), ["none", 12]);

    // A design without any duration has no clock: "none" whatever is asked.
    for (const design of [{ ...V2_DOCUMENT, phases: [{}, {}] }, { ...V2_DOCUMENT, phases: [] },
        { schemaVersion: "ethicapp-design/v2" }]) {
        assert.deepEqual(await storedMode({ ...LAUNCH, timeMode: "hard" }, design), ["none", 12],
            JSON.stringify(design));
    }
});

test("launchActivity: a failing step rolls back the pin and the launch", async () => {
    const { client, log } = makeClient({ failOn: /^INSERT INTO activity/ });
    const { pin } = makePin(log);

    await assert.rejects(
        launchActivity(LAUNCH, deps(client, pin)),
        /Failed: INSERT INTO activity/
    );

    assert.deepEqual(log.slice(0, 4), LAUNCH_START);
    assert.equal(log.at(-1), "ROLLBACK");
    assert.ok(!log.includes("COMMIT"));
    assert.ok(!log.some(statement => statement.startsWith("UPDATE designs")));
    assert.ok(client.released);
});

test("launchActivity: a failing pin rolls back before anything else runs", async () => {
    const { client, log } = makeClient();
    const pin = async () => {
        throw new Error("pin failed");
    };

    await assert.rejects(
        launchActivity(LAUNCH, deps(client, pin)),
        /pin failed/
    );

    assert.deepEqual(log, ["BEGIN", SESSION_LOCK, SESSION_ACTIVITIES, "ROLLBACK"]);
    assert.ok(client.released);
});

// Decision B of epic #1321 (#1355): the route checks completeness before the
// transaction, and a save may commit an incomplete document in between. The
// launch locks the design's row and checks again.
test("launchActivity: refuses a design that is no longer complete when its row is locked", async () => {
    for (const complete of [false, null]) {
        const { client, log, params } = makeClient({ design: V2_DOCUMENT, complete });
        const { pin } = makePin(log);

        await assert.rejects(
            launchActivity(LAUNCH, deps(client, pin)),
            (error) => {
                assert.ok(error instanceof DesignIncompleteAtLaunchError);
                assert.equal(error.code, "DESIGN_INCOMPLETE");
                return true;
            },
            String(complete)
        );

        // The row is read FOR UPDATE inside the transaction, with the design id.
        assert.deepEqual(params[log.indexOf(DESIGN_SELECT) - 1], [34]);
        assert.equal(log.at(-1), "ROLLBACK");
        assert.equal(log.at(-2), DESIGN_SELECT);
        assert.ok(!log.includes("COMMIT"));
        assert.ok(!log.some(statement => statement.startsWith("INSERT INTO activity")));
        assert.ok(!log.some(statement => statement.startsWith("UPDATE designs")));
        assert.ok(!log.some(statement => statement.startsWith("UPDATE sessions SET time_mode")));
        assert.ok(client.released);
    }
});

test("launchActivity: a complete design launches as before", async () => {
    const { client, log } = makeClient({ design: V2_DOCUMENT, complete: true });
    const { pin } = makePin(log);

    assert.deepEqual(
        await launchActivity(LAUNCH, deps(client, pin)),
        { policyVersionId: 5, activityId: ACTIVITY_ID, retried: false }
    );
    assert.ok(log.includes(ACTIVITY_INSERT));
    assert.equal(log.at(-1), "COMMIT");
});

// Roadmap #1294, decision 1 (#1368): the activity insert stores the document
// of the row the launch holds FOR UPDATE, with its schema version.
test("launchActivity: stores the design's snapshot from the row it locked", async () => {
    const { client, log, params } = makeClient({ design: V2_DOCUMENT, complete: true });
    const { pin } = makePin(log);

    await launchActivity(LAUNCH, deps(client, pin));

    const insert = log.indexOf(ACTIVITY_INSERT);
    assert.ok(insert > log.indexOf(DESIGN_SELECT), "after the design's row is locked");
    const [designId, sessionId, snapshot, schemaVersion] = params[insert - 1];
    assert.deepEqual([designId, sessionId], [34, 12]);
    assert.deepEqual(JSON.parse(snapshot), V2_DOCUMENT);
    assert.equal(schemaVersion, "ethicapp-design/v2");
    assert.equal(log.at(-1), "COMMIT");
});

// Epic #1414 decision 9 (#1434): the activity records the design's content
// revision of the row the launch holds FOR UPDATE.
test("launchActivity: copies the design's content revision from the row it locked", async () => {
    const { client, log, params } = makeClient({ contentRevision: 7 });
    const { pin } = makePin(log);

    await launchActivity(LAUNCH, deps(client, pin));

    const insert = log.indexOf(ACTIVITY_INSERT);
    assert.ok(insert > log.indexOf(DESIGN_SELECT), "after the design's row is locked");
    assert.equal(params[insert - 1][4], 7);
});

// Every activity has a snapshot (V57): a document without a design schema
// version is refused as incomplete, whatever its stored completeness says.
test("launchActivity: refuses a document without a design schema version as incomplete", async () => {
    for (const design of [{ phases: [] }, null, { schemaVersion: "ethicapp-takeout/v2", phases: [] }]) {
        const { client, log } = makeClient({ design, complete: true });
        const { pin } = makePin(log);

        await assert.rejects(launchActivity(LAUNCH, deps(client, pin)),
            error => error instanceof DesignIncompleteAtLaunchError, JSON.stringify(design));
        assert.equal(log.at(-2), DESIGN_SELECT);
        assert.equal(log.at(-1), "ROLLBACK");
        assert.ok(!log.some(statement => statement.startsWith("INSERT INTO activity")));
    }
});

test("designSnapshotOf: the document and its version, or nothing without a design version", () => {
    assert.deepEqual(designSnapshotOf(V2_DOCUMENT),
        { snapshot: V2_DOCUMENT, schemaVersion: "ethicapp-design/v2" });
    assert.deepEqual(designSnapshotOf({ schemaVersion: "ethicapp-design/v3", phases: [] }),
        { snapshot: { schemaVersion: "ethicapp-design/v3", phases: [] }, schemaVersion: "ethicapp-design/v3" });
    for (const document of [null, undefined, {}, { phases: [] }, [], "ethicapp-design/v2",
        { schemaVersion: "ethicapp-design/v0" }, { schemaVersion: "ethicapp-takeout/v2" },
        { schemaVersion: 2 }]) {
        assert.deepEqual(designSnapshotOf(document), { snapshot: null, schemaVersion: null },
            JSON.stringify(document));
    }
});

test("launchActivity: a design id with no row is left to the activity insert", async () => {
    // The foreign key refuses the insert, as before the completeness check.
    const { client, log } = makeClient({ missing: true, failOn: /^INSERT INTO activity/ });
    const { pin } = makePin(log);

    await assert.rejects(
        launchActivity(LAUNCH, deps(client, pin)),
        /Failed: INSERT INTO activity/
    );
    assert.equal(log.at(-1), "ROLLBACK");
});

test("designIncompleteAtLaunchRefusal: the launch check's 409 for an incomplete design", () => {
    assert.deepEqual(designIncompleteAtLaunchRefusal(), {
        status: 409,
        body:   {
            error: "This design is not complete and cannot be launched.",
            code:  "DESIGN_INCOMPLETE",
        },
    });
});

test("launchActivity: copies the design analyses for the new activity, in the transaction (#1369)", async () => {
    const DESIGN = { schemaVersion: "ethicapp-design/v2", phases: [] };
    const PREPARED = { designFingerprint: "f", caseId: null, hashes: { a: "sha256:a" } };
    const { client, log } = makeClient({ design: DESIGN });
    const { pin } = makePin(log);
    const calls = [];

    await launchActivity(LAUNCH, deps(client, pin, {
        prepareDesignAnalyses: async (args) => {
            log.push("PREPARE");
            assert.deepEqual(args, { designId: 34 });
            return PREPARED;
        },
        copyDesignAnalyses: async (usedClient, args) => {
            calls.push({ usedClient, args });
            log.push("COPY");
            return { copied: ["a"], deferred: [] };
        },
        offerDesignAnalyses: async () => assert.fail("nothing to offer"),
    }));

    assert.equal(calls.length, 1);
    assert.equal(calls[0].usedClient, client);
    assert.deepEqual(calls[0].args,
        { activityId: ACTIVITY_ID, designId: 34, snapshot: DESIGN, prepared: PREPARED });
    assert.equal(log[0], "PREPARE", "before the transaction");
    const insertIndex = log.indexOf(ACTIVITY_INSERT);
    assert.deepEqual(log.slice(insertIndex + 1, insertIndex + 4), [SAVEPOINT, "COPY", RELEASE_SAVEPOINT],
        "right after the activity insert, in a savepoint");
    assert.equal(log.at(-1), "COMMIT");
});

// Review of wave 2 (epic #1364): a failure of the copy rolls back the copy
// only, and the analyses are offered once the launch commits.
test("launchActivity: a failed copy rolls back the copy only, and the launch commits", async () => {
    const { client, log } = makeClient({ design: V2_DOCUMENT });
    const { pin } = makePin(log);
    const offers = [];
    const errors = [];
    const originalError = console.error;
    console.error = (...args) => errors.push(args);
    let result;
    try {
        result = await launchActivity(LAUNCH, deps(client, pin, {
            copyDesignAnalyses: async () => {
                throw new Error("copy failed");
            },
            offerDesignAnalyses: async (args) => {
                assert.ok(client.released, "after the client is released");
                offers.push(args);
                return [];
            },
        }));
    } finally {
        console.error = originalError;
    }

    assert.deepEqual(result, { policyVersionId: 5, activityId: ACTIVITY_ID, retried: false });
    const savepoint = log.indexOf(SAVEPOINT);
    assert.equal(log[savepoint + 1], ROLLBACK_TO_SAVEPOINT);
    assert.ok(!log.includes(RELEASE_SAVEPOINT));
    assert.equal(log.at(-1), "COMMIT");
    assert.ok(!log.includes("ROLLBACK"));
    assert.equal(errors.length, 1, "the failure is logged");
    assert.deepEqual(offers, [{ designId: 34, serviceIds: null }], "every analysis is offered");
});

test("launchActivity: a savepoint that cannot be rolled back to rolls the launch back", async () => {
    const { client, log } = makeClient({ design: V2_DOCUMENT, failOn: /^ROLLBACK TO SAVEPOINT/ });
    const { pin } = makePin(log);
    const originalError = console.error;
    console.error = () => {};
    try {
        await assert.rejects(launchActivity(LAUNCH, deps(client, pin, {
            copyDesignAnalyses: async () => {
                throw new Error("copy failed");
            },
        })), /Failed: ROLLBACK TO SAVEPOINT/);
    } finally {
        console.error = originalError;
    }
    assert.equal(log.at(-1), "ROLLBACK");
    assert.ok(!log.includes("COMMIT"));
});

test("launchActivity: offers the analyses the copy deferred once it commits", async () => {
    const { client, log } = makeClient({ design: V2_DOCUMENT });
    const { pin } = makePin(log);
    const offers = [];

    await launchActivity(LAUNCH, deps(client, pin, {
        copyDesignAnalyses:  async () => ({ copied: [], deferred: ["b"] }),
        offerDesignAnalyses: async (args) => {
            log.push("OFFER");
            offers.push(args);
            return [];
        },
    }));

    assert.deepEqual(offers, [{ designId: 34, serviceIds: ["b"] }]);
    assert.deepEqual(log.slice(-2), ["COMMIT", "OFFER"]);
});

// Review of wave 2 (epic #1364): the hashes need pool queries (the case, the
// policy, the evidence inventory). None runs while the launch holds its
// client and the design's row.
test("launchActivity: no pool query runs while the launch transaction is open", async () => {
    const order = [];
    const { client, log } = makeClient({ design: V2_DOCUMENT });
    const recordingClient = {
        async query(sql, values) {
            const result = await client.query(sql, values);
            order.push(`client: ${log.at(-1)}`);
            if (log.at(-1).startsWith("SELECT da.service_id")) {
                return { rows: [
                    { service_id:         "a", input_hash:         "sha256:a", case_id:            3, design_fingerprint: "f1",
                        ready:              true },
                ] };
            }
            if (log.at(-1).startsWith("INSERT INTO activity_design_analyses")) {
                return { rows: [{ service_id: values[2] }] };
            }
            return result;
        },
        release() {
            order.push("release");
            client.release();
        },
    };
    const { pin } = makePin(log);
    const poolQuery = async ({ sql }) => {
        order.push(`pool: ${normalize(sql).slice(0, 40)}`);
        return [{ design: V2_DOCUMENT, case_id: 3, design_fingerprint: "f1", service_ids: ["a"] }];
    };
    const registry = {
        async initialize() {},
        getDesignAnalysisInputBuilder: () => async () => {
            order.push("pool: hash");
            return { input: {}, hash: "sha256:a" };
        },
    };
    const loadCase = async (caseId) => {
        order.push("pool: case");
        return { id: caseId };
    };

    const result = await launchActivity(LAUNCH, {
        connect:               async () => recordingClient,
        pinSessionPolicy:      pin,
        prepareDesignAnalyses: args => prepareDesignAnalysesCopy(args, { registry, loadCase, query: poolQuery }),
        copyDesignAnalyses:    copyDesignAnalysesAtLaunch,
        offerDesignAnalyses:   async () => assert.fail("nothing to offer"),
    });

    assert.equal(result.activityId, ACTIVITY_ID);
    const begin = order.indexOf("client: BEGIN");
    const commit = order.indexOf("client: COMMIT");
    assert.ok(begin > 0 && commit > begin);
    const poolDuringTransaction = order.slice(begin, commit + 1).filter(entry => entry.startsWith("pool:"));
    assert.deepEqual(poolDuringTransaction, []);
    assert.deepEqual(order.slice(0, begin), [
        "pool: SELECT d.design, d.case_id, md5(d.design",
        "pool: case",
        "pool: hash",
    ]);
    assert.ok(order.some(entry => entry.startsWith("client: INSERT INTO activity_design_analyses")),
        "the prepared hash is copied");
});

// A session is launched once (epic #1364, review of wave 2).
test("launchActivity: a launch of a session with an activity of the same design returns it, changing nothing", async () => {
    const { client, log } = makeClient({
        activities: [{ id: 71, design: "34" }],
        pinned:     "9",
    });
    const { pin, calls } = makePin(log);
    const copies = [];

    const result = await launchActivity(LAUNCH, deps(client, pin, {
        copyDesignAnalyses: async () => copies.push("COPY"),
    }));

    assert.deepEqual(result, { policyVersionId: 9, activityId: 71, retried: true });
    assert.deepEqual(log, ["BEGIN", SESSION_LOCK, SESSION_ACTIVITIES, "COMMIT"]);
    assert.equal(calls.length, 0, "the pin is not moved");
    assert.deepEqual(copies, []);
    assert.ok(client.released);
});

test("launchActivity: refuses a session with an activity of another design, and rolls back", async () => {
    const { client, log } = makeClient({ activities: [{ id: 70, design: 35 }] });
    const { pin, calls } = makePin(log);

    await assert.rejects(launchActivity(LAUNCH, deps(client, pin)), (error) => {
        assert.ok(error instanceof SessionAlreadyLaunchedError);
        assert.equal(error.code, "SESSION_ALREADY_LAUNCHED");
        return true;
    });
    assert.deepEqual(log, ["BEGIN", SESSION_LOCK, SESSION_ACTIVITIES, "ROLLBACK"]);
    assert.equal(calls.length, 0);
    assert.ok(client.released);
});

test("sessionAlreadyLaunchedRefusal: a 409 with its own code", () => {
    assert.deepEqual(sessionAlreadyLaunchedRefusal(), {
        status: 409,
        body:   {
            error: "This session already has an activity with another design.",
            code:  "SESSION_ALREADY_LAUNCHED",
        },
    });
});
