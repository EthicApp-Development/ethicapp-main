// The cutover script's PostgreSQL store (#1327, #1350) with a fake pool: the
// read's parameters and row mapping, each batch written in one transaction
// that replaces a document only while it is the one read, together with its
// completeness and kept author name, and a claim typology written only after
// its design. The integration suite runs the same statements against a real
// database.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
    READ_CLAIM_TYPOLOGIES_SQL,
    READ_DESIGNS_SQL,
    WRITE_CLAIM_TYPOLOGY_SQL,
    WRITE_COMPLETENESS_SQL,
    WRITE_DESIGN_SQL,
    createPgDesignStore,
} from "../pg-design-store.js";

const WRITES = [WRITE_DESIGN_SQL, WRITE_COMPLETENESS_SQL, WRITE_CLAIM_TYPOLOGY_SQL];

function fakePool({ readRows = [], rowCounts = {}, failOn = null } = {}) {
    const statements = [];
    let released = 0;
    const client = {
        async query(sql, params = []) {
            statements.push({ sql: sql.trim(), params });
            if (failOn !== null && params[0] === failOn) {
                throw new Error("write failed");
            }
            if (!WRITES.includes(sql)) {
                return { rowCount: 0 };
            }
            const key = sql === WRITE_CLAIM_TYPOLOGY_SQL ? `typology-${params[0]}` : params[0];
            return { rowCount: rowCounts[key] ?? 1 };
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
            return { rows: typeof readRows === "function" ? readRows(sql, params) : readRows };
        },
        async connect() {
            return client;
        },
    };
}

const completeness = { complete: false, completenessErrors: [{ code: "empty-text", path: "/title" }] };

describe("createPgDesignStore: reads", () => {
    it("reads the designs after an id, in id order, with the creator's anonymization", async () => {
        const text = "{\"type\": \"ranking\", \"phases\": []}";
        const pool = fakePool({
            readRows: [
                {
                    id:                  4,
                    uuid:                "u-4",
                    creator:             9,
                    design_text:         text,
                    case_id:             3,
                    complete:            null,
                    author_name_missing: true,
                    creator_anonymized:  true,
                },
                {
                    id:                  6,
                    uuid:                "u-6",
                    creator:             null,
                    design_text:         null,
                    case_id:             null,
                    complete:            false,
                    author_name_missing: false,
                    creator_anonymized:  false,
                },
            ],
        });

        const rows = await createPgDesignStore(pool).readBatch({ afterId: 3, limit: 50 });

        assert.deepEqual(pool.statements, [{ sql: READ_DESIGNS_SQL.trim(), params: [3, 50] }]);
        assert.match(READ_DESIGNS_SQL, /WHERE d\.id > \$1\s+ORDER BY d\.id\s+LIMIT \$2/u);
        assert.match(READ_DESIGNS_SQL, /u\.anonymized_at IS NOT NULL/u);
        assert.match(READ_DESIGNS_SQL, /LEFT JOIN users AS u ON u\.id = d\.creator/u);
        assert.deepEqual(rows, [
            {
                id:                4,
                uuid:              "u-4",
                creatorId:         9,
                document:          { type: "ranking", phases: [] },
                version:           text,
                caseId:            3,
                complete:          null,
                authorNameMissing: true,
                creatorAnonymized: true,
            },
            {
                id:                6,
                uuid:              "u-6",
                creatorId:         null,
                document:          null,
                version:           null,
                caseId:            null,
                complete:          false,
                authorNameMissing: false,
                creatorAnonymized: false,
            },
        ]);
    });

    it("reads the claim typologies with a document of the given designs", async () => {
        const documentText = "{\"typologies\": []}";
        const pool = fakePool({
            readRows: [{
                design_id:     4,
                status:        "ready",
                error_code:    null,
                document_text: documentText,
                input_hash:    "sha256:a",
            }],
        });
        const store = createPgDesignStore(pool);

        assert.deepEqual(await store.readClaimTypologies([]), []);
        assert.deepEqual(pool.statements, []);

        const rows = await store.readClaimTypologies([4, 5]);

        assert.deepEqual(pool.statements, [{
            sql:    READ_CLAIM_TYPOLOGIES_SQL.trim(),
            params: [[4, 5], "case-analyst-claim-typology"],
        }]);
        assert.match(READ_CLAIM_TYPOLOGIES_SQL, /AND document IS NOT NULL/u);
        assert.deepEqual(rows, [{
            designId:  4,
            status:    "ready",
            errorCode: null,
            document:  { typologies: [] },
            version:   documentText,
            inputHash: "sha256:a",
        }]);
    });

    it("reads the design's case and its case analyses through the same pool", async () => {
        const pool = fakePool({
            readRows: sql => (sql.includes("FROM ethical_cases")
                ? [{ id: 3, title: "A case", language_code: "es", pdf_path: "x.pdf", source_sha256: "abc" }]
                : [{ document: { facts: [] } }]),
        });
        const store = createPgDesignStore(pool);

        assert.deepEqual(await store.loadDesignCase(3), {
            id: 3, title: "A case", languageCode: "es", contentHash: "sha256:abc",
        });
        assert.equal(await store.loadDesignCase(null), null);
        assert.deepEqual((await store.getCaseAnalysis({ caseId: 3, serviceId: "inventory" })).document, {
            facts: [],
        });
        assert.deepEqual(pool.statements.map(({ params }) => params), [[3], [3, "inventory"]]);
    });
});

describe("createPgDesignStore: writes", () => {
    it("writes a batch in one transaction, only over the document it read", async () => {
        const pool = fakePool({ rowCounts: { 2: 0 } });
        const documents = [
            {
                id:           1,
                version:      "{\"a\": 1}",
                document:     { schemaVersion: "ethicapp-design/v2" },
                completeness: { complete: true, completenessErrors: [] },
                authorName:   "Ana Pérez",
            },
            { id: 2, version: "{\"b\": 2}", document: { title: "x" }, completeness },
            { id: 3, version: "{\"c\": 3}", completeness },
        ];

        const result = await createPgDesignStore(pool).writeBatch(documents);

        assert.deepEqual(result, { writtenIds: [1, 3], typologyWrittenIds: [] });
        assert.deepEqual(pool.statements, [
            { sql: "BEGIN", params: [] },
            {
                sql:    WRITE_DESIGN_SQL.trim(),
                params: [1, "{\"schemaVersion\":\"ethicapp-design/v2\"}", "{\"a\": 1}", true, "[]", "Ana Pérez"],
            },
            {
                sql:    WRITE_DESIGN_SQL.trim(),
                params: [2, "{\"title\":\"x\"}", "{\"b\": 2}", false,
                    "[{\"code\":\"empty-text\",\"path\":\"/title\"}]", null],
            },
            {
                sql:    WRITE_COMPLETENESS_SQL.trim(),
                params: [3, false, "[{\"code\":\"empty-text\",\"path\":\"/title\"}]", "{\"c\": 3}"],
            },
            { sql: "COMMIT", params: [] },
        ]);
        assert.match(WRITE_DESIGN_SQL, /WHERE id = \$1 AND design = \$3::jsonb/u);
        assert.match(WRITE_DESIGN_SQL, /author_name = COALESCE\(author_name, CASE/u);
        assert.match(WRITE_DESIGN_SQL, /u\.anonymized_at IS NOT NULL/u);
        assert.match(WRITE_COMPLETENESS_SQL, /WHERE id = \$1 AND design = \$4::jsonb AND complete IS NULL/u);
        assert.equal(pool.released(), 1);
    });

    it("writes a claim typology after its design, only over the one it read", async () => {
        const pool = fakePool({ rowCounts: { 2: 0, "typology-3": 0 } });
        const typology = {
            status:          "ready",
            version:         "{\"typologies\": [1]}",
            inputHashBefore: "sha256:v1",
            document:        { typologies: [2] },
            inputHash:       "sha256:v2",
        };
        const conversion = id => ({ id, version: "{}", document: {}, completeness, typology });

        const result = await createPgDesignStore(pool).writeBatch([1, 2, 3].map(conversion));

        assert.deepEqual(result, { writtenIds: [1, 3], typologyWrittenIds: [1] });
        assert.deepEqual(pool.statements.map(({ sql, params }) => [sql.split("\n")[0], params[0]]), [
            ["BEGIN", undefined],
            ["UPDATE designs", 1],
            ["UPDATE design_analyses", 1],
            ["UPDATE designs", 2],
            ["UPDATE designs", 3],
            ["UPDATE design_analyses", 3],
            ["COMMIT", undefined],
        ]);
        assert.deepEqual(pool.statements[2].params, [
            1,
            "case-analyst-claim-typology",
            "{\"typologies\":[2]}",
            "sha256:v2",
            "{\"typologies\": [1]}",
            "sha256:v1",
            "ready",
        ]);
        assert.match(WRITE_CLAIM_TYPOLOGY_SQL,
            /AND document = \$5::jsonb\s+AND input_hash IS NOT DISTINCT FROM \$6::text\s+AND status = \$7/u);
        assert.doesNotMatch(WRITE_CLAIM_TYPOLOGY_SQL, /updated_at =/u);
    });

    it("rolls the batch back and rethrows when a write fails", async () => {
        const pool = fakePool({ failOn: 2 });
        const store = createPgDesignStore(pool);

        await assert.rejects(store.writeBatch([
            { id: 1, version: "{}", document: {}, completeness },
            { id: 2, version: "{}", document: {}, completeness },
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
