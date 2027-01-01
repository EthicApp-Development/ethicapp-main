// The response store (#1372, epic #1364): append-only iterations, the
// identical resubmission, and the retry of a submission that hits the unique
// constraint of a concurrent one, and the lock that refuses a superseded item
// instance (#1430). A fake pg client answers the queries,
// so nothing here needs PostgreSQL; the integration suite
// (controllers/activities/__tests__/response-history.integration-test.mjs)
// runs them, two concurrent submissions among them, against the real table.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
    INSERT_RESPONSE_SQL,
    ITEM_SUPERSEDED_CODE,
    ItemSupersededError,
    LATEST_RESPONSE_SQL,
    LOCK_CURRENT_ITEM_INSTANCE_SQL,
    MAX_RESPONSE_STORE_ATTEMPTS,
    RESPONSE_ITERATION_CONSTRAINT,
    responseHistoryItems,
    sameJson,
    storeResponse,
} from "../response-store.js";

const ITEM_INSTANCE = Object.freeze({ id: 7, phaseId: 70, revision: 2 });
const USER_ID = 9;
const SCHEMA = "semantic-differential-response/v1";

function row(overrides = {}) {
    return {
        id:               100,
        item_instance_id: ITEM_INSTANCE.id,
        user_id:          USER_ID,
        group_id:         null,
        response_schema:  SCHEMA,
        body:             { value: 3 },
        item_revision:    2,
        iteration:        1,
        submitted_at:     "2026-12-21T10:00:00.000Z",
        ...overrides,
    };
}

function conflict(constraint = RESPONSE_ITERATION_CONSTRAINT) {
    return Object.assign(new Error("duplicate key value"), { code: "23505", constraint });
}

// A connection per attempt. `attempts[i]` answers attempt i: `latest` is the
// row LATEST_RESPONSE_SQL returns, `insert` a row or an error to throw, and
// `superseded` makes the instance's lock find no row.
function fakeConnections(attempts) {
    const log = [];
    let attempt = -1;
    return {
        log,
        connect: async () => {
            attempt += 1;
            const script = attempts[Math.min(attempt, attempts.length - 1)];
            return {
                async query(sql, params) {
                    log.push({ attempt, sql, params });
                    if (sql === LOCK_CURRENT_ITEM_INSTANCE_SQL) {
                        return { rows: script.superseded ? [] : [{ id: params[0] }] };
                    }
                    if (sql === LATEST_RESPONSE_SQL) {
                        return { rows: script.latest ? [script.latest] : [] };
                    }
                    if (sql === INSERT_RESPONSE_SQL) {
                        if (script.insert instanceof Error) {
                            throw script.insert;
                        }
                        return { rows: [script.insert] };
                    }
                    return { rows: [] };
                },
                release() {
                    log.push({ attempt, sql: "release" });
                },
            };
        },
    };
}

function store(body, connections, options = {}) {
    return storeResponse({
        itemInstance:   ITEM_INSTANCE,
        userId:         USER_ID,
        responseSchema: SCHEMA,
        body,
    }, { connect: connections.connect, ...options });
}

function statements(log, attempt) {
    return log.filter(entry => entry.attempt === attempt).map(entry => (
        entry.sql === LOCK_CURRENT_ITEM_INSTANCE_SQL ? "LOCK"
            : entry.sql === LATEST_RESPONSE_SQL ? "LATEST"
                : entry.sql === INSERT_RESPONSE_SQL ? "INSERT"
                    : entry.sql));
}

describe("storeResponse", () => {
    it("inserts the first response as iteration 1, with the instance's revision and phase",
        async () => {
            const connections = fakeConnections([{ latest: null, insert: row() }]);

            const { response, created } = await store({ value: 3 }, connections);

            assert.equal(created, true);
            assert.deepEqual(response, {
                id:             100,
                itemInstanceId: ITEM_INSTANCE.id,
                userId:         USER_ID,
                groupId:        null,
                responseSchema: SCHEMA,
                body:           { value: 3 },
                itemRevision:   2,
                iteration:      1,
                submittedAt:    "2026-12-21T10:00:00.000Z",
            });
            const insert = connections.log.find(({ sql }) => sql === INSERT_RESPONSE_SQL);
            assert.deepEqual(insert.params,
                [ITEM_INSTANCE.id, USER_ID, ITEM_INSTANCE.phaseId, SCHEMA, "{\"value\":3}", 2, 1]);
            assert.deepEqual(statements(connections.log, 0),
                ["BEGIN", "LOCK", "LATEST", "INSERT", "COMMIT", "release"]);
        });

    it("inserts the iteration after the latest one when the body differs", async () => {
        const connections = fakeConnections([{
            latest: row({ iteration: 4, body: { value: 2 } }),
            insert: row({ id: 101, iteration: 5, body: { value: 3 } }),
        }]);

        const { response, created } = await store({ value: 3 }, connections);

        assert.equal(created, true);
        assert.equal(response.iteration, 5);
        const insert = connections.log.find(({ sql }) => sql === INSERT_RESPONSE_SQL);
        assert.equal(insert.params[6], 5);
    });

    it("returns the latest row for an identical body and revision, whatever the key order",
        async () => {
            const latest = row({
                iteration: 3,
                body:      JSON.stringify({ justification: "Yes, because", value: 3 }),
            });
            const connections = fakeConnections([{ latest }]);

            const { response, created } = await store(
                { value: 3, justification: "Yes, because" }, connections);

            assert.equal(created, false);
            assert.equal(response.iteration, 3);
            assert.deepEqual(response.body, { justification: "Yes, because", value: 3 });
            assert.deepEqual(statements(connections.log, 0),
                ["BEGIN", "LOCK", "LATEST", "COMMIT", "release"]);
        });

    it("inserts a new iteration for the same body answered at another revision", async () => {
        const connections = fakeConnections([{
            latest: row({ item_revision: 1 }),
            insert: row({ id: 101, iteration: 2 }),
        }]);

        const { created, response } = await store({ value: 3 }, connections);

        assert.equal(created, true);
        assert.equal(response.iteration, 2);
    });

    it("retries after a concurrent submission took the iteration, and inserts the next one",
        async () => {
            const connections = fakeConnections([
                { latest: null, insert: conflict() },
                { latest: row({ body: { value: 5 } }), insert: row({ id: 101, iteration: 2 }) },
            ]);

            const { response, created } = await store({ value: 3 }, connections);

            assert.equal(created, true);
            assert.equal(response.iteration, 2);
            assert.deepEqual(statements(connections.log, 0),
                ["BEGIN", "LOCK", "LATEST", "INSERT", "ROLLBACK", "release"]);
            assert.deepEqual(statements(connections.log, 1),
                ["BEGIN", "LOCK", "LATEST", "INSERT", "COMMIT", "release"]);
        });

    it("returns the concurrent row when the retry finds it identical", async () => {
        const connections = fakeConnections([
            { latest: null, insert: conflict() },
            { latest: row() },
        ]);

        const { response, created } = await store({ value: 3 }, connections);

        assert.equal(created, false);
        assert.equal(response.id, 100);
    });

    it("gives up after the last attempt, with the unique violation", async () => {
        const connections = fakeConnections([{ latest: null, insert: conflict() }]);

        await assert.rejects(store({ value: 3 }, connections), { code: "23505" });

        const inserts = connections.log.filter(({ sql }) => sql === INSERT_RESPONSE_SQL);
        assert.equal(inserts.length, MAX_RESPONSE_STORE_ATTEMPTS);
        assert.equal(connections.log.filter(({ sql }) => sql === "release").length,
            MAX_RESPONSE_STORE_ATTEMPTS);
    });

    it("stores nothing once the item instance is superseded, and does not retry", async () => {
        const connections = fakeConnections([{ superseded: true, latest: null, insert: row() }]);

        await assert.rejects(store({ value: 3 }, connections), (error) => {
            assert.ok(error instanceof ItemSupersededError);
            assert.equal(error.code, ITEM_SUPERSEDED_CODE);
            assert.equal(error.code, "ITEM_SUPERSEDED");
            assert.equal(error.itemInstanceId, ITEM_INSTANCE.id);
            return true;
        });
        assert.deepEqual(statements(connections.log, 0), ["BEGIN", "LOCK", "ROLLBACK", "release"]);
        assert.deepEqual(connections.log.find(({ sql }) => sql === LOCK_CURRENT_ITEM_INSTANCE_SQL)
            .params, [ITEM_INSTANCE.id]);
        assert.equal(statements(connections.log, 1).length, 0, "no second attempt");
    });

    it("locks the instance FOR SHARE while it is not superseded, before reading", () => {
        assert.match(LOCK_CURRENT_ITEM_INSTANCE_SQL, /FROM item_instances\s+WHERE id = \$1/u);
        assert.match(LOCK_CURRENT_ITEM_INSTANCE_SQL, /AND superseded_at IS NULL/u);
        assert.match(LOCK_CURRENT_ITEM_INSTANCE_SQL, /FOR SHARE/u);
    });

    it("does not retry another error, another constraint included", async () => {
        for (const error of [new Error("connection lost"), conflict("other_key")]) {
            const connections = fakeConnections([{ latest: null, insert: error }]);

            await assert.rejects(store({ value: 3 }, connections), error);

            assert.equal(connections.log.filter(({ sql }) => sql === INSERT_RESPONSE_SQL).length, 1);
            assert.deepEqual(statements(connections.log, 0),
                ["BEGIN", "LOCK", "LATEST", "INSERT", "ROLLBACK", "release"]);
        }
    });
});

describe("sameJson", () => {
    it("compares objects regardless of key order, and arrays in order", () => {
        assert.equal(sameJson({ a: 1, b: { c: [1, 2] } }, { b: { c: [1, 2] }, a: 1 }), true);
        assert.equal(sameJson({ a: 1 }, { a: 1, b: undefined }), false);
        assert.equal(sameJson({ a: [1, 2] }, { a: [2, 1] }), false);
        assert.equal(sameJson({ a: "1" }, { a: 1 }), false);
        assert.equal(sameJson(null, {}), false);
    });
});

describe("responseHistoryItems", () => {
    it("groups the rows by item instance, with every iteration in order", () => {
        const historyRow = (overrides) => ({
            ...row(),
            phase_id:      70,
            phase_number:  1,
            item_key:      "0b6f0e1c-36a4-4f43-9a35-0d7e5b0b7a11",
            item_type:     "semantic-differential",
            position:      0,
            revision:      2,
            superseded_at: null,
            ...overrides,
        });

        const items = responseHistoryItems([
            historyRow({ id: 100, iteration: 1, item_revision: 1, body: { value: 1 } }),
            historyRow({ id: 101, iteration: 2, body: "{\"value\":2}", group_id: 30 }),
            historyRow({ id: 102, item_instance_id: 8, position: 1, iteration: 1 }),
        ]);

        assert.deepEqual(items.map(({ itemInstanceId, responses }) =>
            [itemInstanceId, responses.map(({ responseId, iteration }) => [responseId, iteration])]),
        [[7, [[100, 1], [101, 2]]], [8, [[102, 1]]]]);
        assert.deepEqual(items[0].responses[1], {
            responseId:     101,
            iteration:      2,
            itemRevision:   2,
            responseSchema: SCHEMA,
            body:           { value: 2 },
            groupId:        30,
            submittedAt:    "2026-12-21T10:00:00.000Z",
        });
        assert.equal(items[0].phaseNumber, 1);
        assert.equal(items[0].itemType, "semantic-differential");
        assert.equal(items[0].supersededAt, null);
    });
});
