import assert from "node:assert/strict";
import test from "node:test";

import {
    DesignIncompleteAtLaunchError,
    designIncompleteAtLaunchRefusal,
    launchActivity,
} from "../activity-launch-helper.js";

const normalize = sql => sql.replace(/\s+/g, " ").trim();

const DESIGN_SELECT = "SELECT design, complete FROM designs WHERE id = $1 FOR UPDATE;";

// A fake `pg` client that records statements, optionally failing on one of
// them. `design` and `complete` are the document and the stored completeness
// the launch reads from `designs`; `missing` answers no row.
function makeClient({ failOn = null, design = null, complete = true, missing = false } = {}) {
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
            if (statement === DESIGN_SELECT) {
                return { rows: missing ? [] : [{ design, complete }] };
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

test("launchActivity: pins the session inside the launch transaction", async () => {
    const { client, log } = makeClient();
    const { pin, calls } = makePin(log);

    const result = await launchActivity(LAUNCH, {
        connect:          async () => client,
        pinSessionPolicy: pin,
    });

    assert.deepEqual(result, { policyVersionId: 5 });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].client, client);
    assert.equal(calls[0].sessionId, 12);

    assert.equal(log[0], "BEGIN");
    assert.equal(log[1], "PIN");
    assert.match(log[2], /^UPDATE sessions SET code = \$1 WHERE id = \$2 AND code IS NULL;$/);
    assert.match(log[3], /^UPDATE sessions SET ai_services_enabled = \$1 WHERE id = \$2 AND NOT EXISTS \(/);
    assert.equal(log[4], DESIGN_SELECT);
    assert.match(log[5], /^UPDATE sessions SET time_mode = \$1 WHERE id = \$2 AND NOT EXISTS \(/);
    assert.match(log[6], /^INSERT INTO activity \(design, session\)/);
    assert.match(log[7], /^UPDATE designs SET locked = TRUE WHERE id = \$1;$/);
    assert.equal(log[8], "COMMIT");
    assert.equal(log.length, 9);
    assert.ok(client.released);
});

test("launchActivity: stores the AI services switch, on unless turned off (#970)", async () => {
    const switchOf = async (launch) => {
        const { client, log, params } = makeClient();
        const { pin } = makePin(log);
        await launchActivity(launch, { connect: async () => client, pinSessionPolicy: pin });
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
    const TIMED = { phases: [{ durationMinutes: 10 }, {}] };
    const storedMode = async (launch, design) => {
        const { client, log, params } = makeClient({ design });
        const { pin } = makePin(log);
        await launchActivity(launch, { connect: async () => client, pinSessionPolicy: pin });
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
    for (const design of [{ phases: [{}, {}] }, { phases: [] }, {}, null]) {
        assert.deepEqual(await storedMode({ ...LAUNCH, timeMode: "hard" }, design), ["none", 12],
            JSON.stringify(design));
    }
});

test("launchActivity: a failing step rolls back the pin and the launch", async () => {
    const { client, log } = makeClient({ failOn: /^INSERT INTO activity/ });
    const { pin } = makePin(log);

    await assert.rejects(
        launchActivity(LAUNCH, { connect: async () => client, pinSessionPolicy: pin }),
        /Failed: INSERT INTO activity/
    );

    assert.deepEqual(log.slice(0, 2), ["BEGIN", "PIN"]);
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
        launchActivity(LAUNCH, { connect: async () => client, pinSessionPolicy: pin }),
        /pin failed/
    );

    assert.deepEqual(log, ["BEGIN", "ROLLBACK"]);
    assert.ok(client.released);
});

// Decision B of epic #1321 (#1355): the route checks completeness before the
// transaction, and a save may commit an incomplete document in between. The
// launch locks the design's row and checks again.
test("launchActivity: refuses a design that is no longer complete when its row is locked", async () => {
    for (const complete of [false, null]) {
        const { client, log, params } = makeClient({ design: { phases: [] }, complete });
        const { pin } = makePin(log);

        await assert.rejects(
            launchActivity(LAUNCH, { connect: async () => client, pinSessionPolicy: pin }),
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
    const { client, log } = makeClient({ design: { phases: [] }, complete: true });
    const { pin } = makePin(log);

    assert.deepEqual(
        await launchActivity(LAUNCH, { connect: async () => client, pinSessionPolicy: pin }),
        { policyVersionId: 5 }
    );
    assert.ok(log.includes("INSERT INTO activity (design, session) VALUES ($1, $2) RETURNING id;"));
    assert.equal(log.at(-1), "COMMIT");
});

test("launchActivity: a design id with no row is left to the activity insert", async () => {
    // The foreign key refuses the insert, as before the completeness check.
    const { client, log } = makeClient({ missing: true, failOn: /^INSERT INTO activity/ });
    const { pin } = makePin(log);

    await assert.rejects(
        launchActivity(LAUNCH, { connect: async () => client, pinSessionPolicy: pin }),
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
    const { client, log } = makeClient({ design: DESIGN });
    const insert = client.query.bind(client);
    client.query = async (sql, values) => {
        const result = await insert(sql, values);
        return normalize(sql).startsWith("INSERT INTO activity") ? { rows: [{ id: 77 }] } : result;
    };
    const { pin } = makePin(log);
    const calls = [];

    await launchActivity(LAUNCH, {
        connect:            async () => client,
        pinSessionPolicy:   pin,
        copyDesignAnalyses: async (usedClient, args) => {
            calls.push({ usedClient, args });
            log.push("COPY");
        },
    });

    assert.equal(calls.length, 1);
    assert.equal(calls[0].usedClient, client);
    assert.deepEqual(calls[0].args, { activityId: 77, designId: 34, snapshot: DESIGN });
    const insertIndex = log.findIndex(statement => statement.startsWith("INSERT INTO activity"));
    assert.equal(log[insertIndex + 1], "COPY", "right after the activity insert");
    assert.equal(log.at(-1), "COMMIT");
});

test("launchActivity: a failed copy rolls the launch back (#1369)", async () => {
    const { client, log } = makeClient();
    const { pin } = makePin(log);

    await assert.rejects(
        launchActivity(LAUNCH, {
            connect:            async () => client,
            pinSessionPolicy:   pin,
            copyDesignAnalyses: async () => {
                throw new Error("copy failed");
            },
        }),
        /copy failed/
    );
    assert.equal(log.at(-1), "ROLLBACK");
    assert.ok(!log.includes("COMMIT"));
});
