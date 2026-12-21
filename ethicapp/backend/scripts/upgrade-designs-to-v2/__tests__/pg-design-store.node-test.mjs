// The cutover script's PostgreSQL store (#1327) with a fake pool: the read's
// parameters and row mapping, and each batch written in one transaction that
// replaces a document only while it is the one read. The integration suite
// runs the same statements against a real database.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
    READ_DESIGNS_SQL,
    WRITE_DESIGN_SQL,
    createPgDesignStore,
} from "../pg-design-store.js";

function fakePool({ readRows = [], rowCounts = {}, failOn = null } = {}) {
    const statements = [];
    let released = 0;
    const client = {
        async query(sql, params = []) {
            statements.push({ sql: sql.trim(), params });
            if (failOn !== null && params[0] === failOn) {
                throw new Error("write failed");
            }
            return { rowCount: sql === WRITE_DESIGN_SQL ? rowCounts[params[0]] ?? 1 : 0 };
        },
        release() {
            released += 1;
        },
    };
    return {
        statements,
        released: () => released,
        async query(sql, params) {
            statements.push({ sql: sql.trim(), params });
            return { rows: readRows };
        },
        async connect() {
            return client;
        },
    };
}

describe("createPgDesignStore", () => {
    it("reads the designs after an id, in id order, keeping the document text as version", async () => {
        const text = "{\"type\": \"ranking\", \"phases\": []}";
        const pool = fakePool({
            readRows: [
                { id: 4, uuid: "u-4", creator: 9, design_text: text },
                { id: 6, uuid: "u-6", creator: null, design_text: null },
            ],
        });

        const rows = await createPgDesignStore(pool).readBatch({ afterId: 3, limit: 50 });

        assert.deepEqual(pool.statements, [{ sql: READ_DESIGNS_SQL.trim(), params: [3, 50] }]);
        assert.match(READ_DESIGNS_SQL, /WHERE id > \$1\s+ORDER BY id\s+LIMIT \$2/u);
        assert.deepEqual(rows, [
            {
                id:        4,
                uuid:      "u-4",
                creatorId: 9,
                document:  { type: "ranking", phases: [] },
                version:   text,
            },
            { id: 6, uuid: "u-6", creatorId: null, document: null, version: null },
        ]);
    });

    it("writes a batch in one transaction, only over the document it read", async () => {
        const pool = fakePool({ rowCounts: { 2: 0 } });
        const documents = [
            { id: 1, version: "{\"a\": 1}", document: { schemaVersion: "ethicapp-design/v2" } },
            { id: 2, version: "{\"b\": 2}", document: { title: "x" } },
        ];

        const result = await createPgDesignStore(pool).writeBatch(documents);

        assert.deepEqual(result, { writtenIds: [1] });
        assert.deepEqual(pool.statements, [
            { sql: "BEGIN", params: [] },
            {
                sql:    WRITE_DESIGN_SQL.trim(),
                params: [1, "{\"schemaVersion\":\"ethicapp-design/v2\"}", "{\"a\": 1}"],
            },
            { sql: WRITE_DESIGN_SQL.trim(), params: [2, "{\"title\":\"x\"}", "{\"b\": 2}"] },
            { sql: "COMMIT", params: [] },
        ]);
        assert.match(WRITE_DESIGN_SQL, /WHERE id = \$1 AND design = \$3::jsonb/u);
        assert.equal(pool.released(), 1);
    });

    it("rolls the batch back and rethrows when a write fails", async () => {
        const pool = fakePool({ failOn: 2 });
        const store = createPgDesignStore(pool);

        await assert.rejects(store.writeBatch([
            { id: 1, version: "{}", document: {} },
            { id: 2, version: "{}", document: {} },
        ]), /write failed/u);

        assert.deepEqual(pool.statements.map(({ sql }) => sql.split("\n")[0]), [
            "BEGIN",
            "UPDATE designs",
            "UPDATE designs",
            "ROLLBACK",
        ]);
        assert.equal(pool.released(), 1);
    });
});
