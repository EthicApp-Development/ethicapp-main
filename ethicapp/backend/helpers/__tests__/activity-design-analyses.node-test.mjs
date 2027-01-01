import assert from "node:assert/strict";
import test from "node:test";

import {
    adoptDesignAnalysis,
    copyDesignAnalysesAtLaunch,
    offerDesignAnalysesAfterLaunch,
    prepareDesignAnalysesCopy,
    snapshotInputHash,
} from "../activity-design-analyses.js";

// The copy at launch and the late adoption of design analyses (#1369), with
// a fake client, query and registry. The SQL itself is checked against
// PostgreSQL in activity-design-analyses.integration-test.mjs.

const normalize = sql => sql.replace(/\s+/g, " ").trim();
const SNAPSHOT = Object.freeze({ schemaVersion: "ethicapp-design/v2", phases: [] });
const DESIGN_CASE = Object.freeze({ id: 3, languageCode: "en", contentHash: "sha256:pdf", title: "A case" });

// A registry whose adapters hash the snapshot as `hashes[serviceId]`, or
// throw when it is an Error; a service without an entry has no builder.
function fakeRegistry(hashes) {
    const built = [];
    return {
        built,
        async initialize() {},
        getDesignAnalysisInputBuilder(serviceId) {
            if (!Object.hasOwn(hashes, serviceId)) {
                return null;
            }
            return async ({ design, designCase }) => {
                built.push({ serviceId, design, designCase });
                const hash = hashes[serviceId];
                if (hash instanceof Error) {
                    throw hash;
                }
                return hash === null ? null : { input: {}, hash };
            };
        },
    };
}

function fakeClient(analysisRows) {
    const log = [];
    return {
        log,
        async query(sql, params) {
            const statement = normalize(sql);
            log.push({ statement, params });
            if (statement.startsWith("SELECT da.service_id")) {
                return { rows: analysisRows };
            }
            if (statement.startsWith("INSERT INTO activity_design_analyses")) {
                return { rows: [{ service_id: params[2] }] };
            }
            return { rows: [] };
        },
    };
}

async function quietly(run) {
    const warnings = [];
    const originalWarn = console.warn;
    console.warn = (...args) => warnings.push(args);
    try {
        return { result: await run(), warnings };
    } finally {
        console.warn = originalWarn;
    }
}

test("snapshotInputHash: the adapter's hash for the document, or null", async () => {
    const registry = fakeRegistry({ a: "sha256:a", b: null });
    assert.equal(await snapshotInputHash({ serviceId: "a", design: SNAPSHOT, designCase: DESIGN_CASE }, { registry }),
        "sha256:a");
    assert.deepEqual(registry.built, [{ serviceId: "a", design: SNAPSHOT, designCase: DESIGN_CASE }]);
    assert.equal(await snapshotInputHash({ serviceId: "b", design: SNAPSHOT, designCase: null }, { registry }), null,
        "the adapter does not apply");
    assert.equal(await snapshotInputHash({ serviceId: "c", design: SNAPSHOT, designCase: null }, { registry }), null,
        "no designAnalysisInput()");
});

// What prepareDesignAnalysesCopy() read for the design: its document, case,
// fingerprint and the services of its analyses.
const PREPARED_ROW = Object.freeze({
    design:             SNAPSHOT,
    case_id:            3,
    design_fingerprint: "f1",
    service_ids:        ["match", "stale", "in-flight", "no-builder"],
});

function preparingQuery(row = PREPARED_ROW) {
    const log = [];
    const query = async ({ sql, sqlParams }) => {
        log.push({ statement: normalize(sql), params: sqlParams });
        return row === null ? [] : [row];
    };
    return { query, log };
}

test("prepareDesignAnalysesCopy: hashes the design for every service of its analyses, before the launch", async () => {
    const { query, log } = preparingQuery();
    const registry = fakeRegistry({ "match": "sha256:m", "stale": "sha256:new", "in-flight": "sha256:f" });
    const cases = [];

    const prepared = await prepareDesignAnalysesCopy({ designId: 4 }, {
        registry,
        query,
        loadCase: async (caseId) => {
            cases.push(caseId);
            return DESIGN_CASE;
        },
    });

    assert.deepEqual(prepared, {
        designFingerprint: "f1",
        caseId:            3,
        hashes:            { "match": "sha256:m", "stale": "sha256:new", "in-flight": "sha256:f" },
        inventories:       {},
    });
    assert.deepEqual(cases, [3]);
    assert.deepEqual(registry.built.map(call => call.serviceId), ["match", "stale", "in-flight"],
        "in flight or not: it may be ready when the launch locks it");
    assert.equal(log.length, 1);
    assert.match(log[0].statement, /md5\(d\.design::text\) AS design_fingerprint/);
    assert.doesNotMatch(log[0].statement, /FOR (UPDATE|SHARE)/, "read without locks");
    assert.deepEqual(log[0].params, [4]);
});

test("prepareDesignAnalysesCopy: a design without analyses reads no case and computes no hash", async () => {
    const registry = fakeRegistry({});
    const loadCase = async () => assert.fail("no case read");

    assert.equal(await prepareDesignAnalysesCopy({ designId: 4 },
        { registry, loadCase, query: preparingQuery(null).query }), null);
    assert.equal(await prepareDesignAnalysesCopy({ designId: null },
        { registry, loadCase, query: async () => assert.fail("no query") }), null);
});

test("prepareDesignAnalysesCopy: a failure gives null and is logged; a hash failure leaves the service out", async () => {
    const caseFailure = await quietly(() => prepareDesignAnalysesCopy({ designId: 4 }, {
        registry: fakeRegistry({ match: "sha256:m" }),
        query:    preparingQuery().query,
        loadCase: async () => {
            throw new Error("db down");
        },
    }));
    assert.equal(caseFailure.result, null);
    assert.equal(caseFailure.warnings.length, 1);

    const hashFailure = await quietly(() => prepareDesignAnalysesCopy({ designId: 4 }, {
        registry: fakeRegistry({ match: "sha256:m", stale: new Error("policy unavailable") }),
        query:    preparingQuery().query,
        loadCase: async () => DESIGN_CASE,
    }));
    assert.deepEqual(hashFailure.result.hashes, { match: "sha256:m" });
    assert.equal(hashFailure.warnings.length, 1);
});

const PREPARED = Object.freeze({
    designFingerprint: "f1",
    caseId:            3,
    hashes:            { "match": "sha256:m", "stale": "sha256:new", "in-flight": "sha256:f" },
});

function lockedRow(serviceId, inputHash, { ready = true, caseId = 3, fingerprint = "f1" } = {}) {
    return { service_id: serviceId, input_hash: inputHash, case_id: caseId, design_fingerprint: fingerprint,
        ready };
}

test("copyDesignAnalysesAtLaunch: copies the ready analyses whose stored hash is the prepared one", async () => {
    const client = fakeClient([
        lockedRow("match", "sha256:m"),
        lockedRow("stale", "sha256:old"),
        lockedRow("in-flight", "sha256:f", { ready: false }),
        lockedRow("no-builder", "sha256:n"),
    ]);

    const result = await copyDesignAnalysesAtLaunch(
        client,
        { activityId: 9, designId: 4, snapshot: JSON.stringify(SNAPSHOT), prepared: PREPARED }
    );

    assert.deepEqual(result, { copied: ["match"], deferred: ["no-builder"] });
    const [select, ...inserts] = client.log;
    assert.match(select.statement, /FOR SHARE OF da;$/);
    assert.match(select.statement, /md5\(d\.design::text\) AS design_fingerprint/);
    assert.deepEqual(select.params, [4]);
    assert.equal(inserts.length, 1);
    assert.deepEqual(inserts[0].params, [9, 4, "match", "sha256:m", "launch"]);
    assert.match(inserts[0].statement, /AND da\.input_hash = \$4/);
    assert.match(inserts[0].statement, /ON CONFLICT \(activity_id, service_id\) DO NOTHING/);
});

test("copyDesignAnalysesAtLaunch: a design or case that changed after the hashes defers the ready analyses", async () => {
    for (const [label, rowOptions] of [
        ["another document", { fingerprint: "f2" }],
        ["another case", { caseId: 5 }],
        ["no case", { caseId: null }],
    ]) {
        const client = fakeClient([lockedRow("match", "sha256:m", rowOptions),
            lockedRow("in-flight", "sha256:f", { ...rowOptions, ready: false })]);
        const result = await copyDesignAnalysesAtLaunch(client,
            { activityId: 9, designId: 4, snapshot: SNAPSHOT, prepared: PREPARED });
        assert.deepEqual(result, { copied: [], deferred: ["match"] }, label);
        assert.equal(client.log.length, 1, `${label}: nothing inserted`);
    }

    // Nothing was prepared (no analyses then, or a failure).
    const unprepared = fakeClient([lockedRow("match", "sha256:m")]);
    assert.deepEqual(await copyDesignAnalysesAtLaunch(unprepared,
        { activityId: 9, designId: 4, snapshot: SNAPSHOT, prepared: null }), { copied: [], deferred: ["match"] });
});

test("copyDesignAnalysesAtLaunch: runs on the client only, and nothing without an activity or a snapshot", async () => {
    const none = fakeClient([lockedRow("a", "sha256:a", { ready: false })]);
    assert.deepEqual(await copyDesignAnalysesAtLaunch(none,
        { activityId: 9, designId: 4, snapshot: SNAPSHOT, prepared: PREPARED }), { copied: [], deferred: [] });
    assert.equal(none.log.length, 1);

    for (const args of [
        { activityId: undefined, designId: 4, snapshot: SNAPSHOT },
        { activityId: 9, designId: null, snapshot: SNAPSHOT },
        { activityId: 9, designId: 4, snapshot: null },
        { activityId: 9, designId: 4, snapshot: "not json" },
    ]) {
        const client = fakeClient([]);
        assert.deepEqual(await copyDesignAnalysesAtLaunch(client, { ...args, prepared: PREPARED }),
            { copied: [], deferred: [] });
        assert.equal(client.log.length, 0, JSON.stringify(args));
    }
});

test("offerDesignAnalysesAfterLaunch: offers the deferred analyses, or all of them, for adoption", async () => {
    const log = [];
    const query = async ({ sql, sqlParams }) => {
        const statement = normalize(sql);
        log.push({ statement, params: sqlParams });
        if (statement.startsWith("SELECT design_id, service_id, status, input_hash")) {
            return [{ design_id: 4, service_id: "b", status: "ready", input_hash: "sha256:b" }];
        }
        if (statement.startsWith("SELECT a.id AS activity_id")) {
            return [{ activity_id: 9, design_snapshot: SNAPSHOT, snapshot_fingerprint: "f", case_id: 3 }];
        }
        return [{ activity_id: sqlParams[0] }];
    };
    const registry = fakeRegistry({ b: "sha256:b" });

    assert.deepEqual(await offerDesignAnalysesAfterLaunch({ designId: 4, serviceIds: ["b"] },
        { registry, loadCase: async () => DESIGN_CASE, query }), [9]);
    assert.deepEqual(log[0].params, [4, ["b"]]);
    assert.ok(log.some(entry => entry.statement.startsWith("INSERT INTO activity_design_analyses")));

    log.length = 0;
    await offerDesignAnalysesAfterLaunch({ designId: 4, serviceIds: null },
        { registry, loadCase: async () => DESIGN_CASE, query });
    assert.deepEqual(log[0].params, [4, null], "every analysis of the design");

    assert.deepEqual(await offerDesignAnalysesAfterLaunch({ designId: 4, serviceIds: [] },
        { registry, query: async () => assert.fail("nothing to offer") }), []);

    const failure = await quietly(() => offerDesignAnalysesAfterLaunch({ designId: 4, serviceIds: null },
        { registry, query: async () => {
            throw new Error("db down");
        } }));
    assert.deepEqual(failure.result, []);
    assert.equal(failure.warnings.length, 1);
});

// A query over the candidates of adoption; inserts answer `insertResults`
// in turn (a row, null for a conflict, or an Error).
function fakeQuery(candidates, insertResults = []) {
    const log = [];
    const results = [...insertResults];
    const query = async ({ sql, sqlParams }) => {
        const statement = normalize(sql);
        log.push({ statement, params: sqlParams });
        if (statement.startsWith("SELECT a.id AS activity_id")) {
            return candidates;
        }
        const result = results.length > 0 ? results.shift() : { activity_id: sqlParams[0] };
        if (result instanceof Error) {
            throw result;
        }
        return result ? [result] : [];
    };
    return { query, log };
}

const STORED = Object.freeze({ design_id: 4, service_id: "svc", status: "ready", input_hash: "sha256:h" });

test("adoptDesignAnalysis: activities whose snapshot has the same hash adopt it", async () => {
    const other = { ...SNAPSHOT, title: "Edited before launch" };
    const { query, log } = fakeQuery([
        { activity_id: 11, design_snapshot: SNAPSHOT, snapshot_fingerprint: "f1", case_id: 3 },
        { activity_id: 12, design_snapshot: other, snapshot_fingerprint: "f2", case_id: 3 },
        { activity_id: 13, design_snapshot: SNAPSHOT, snapshot_fingerprint: "f1", case_id: 3 },
    ]);
    const built = [];
    const registry = {
        async initialize() {},
        getDesignAnalysisInputBuilder: () => async ({ design }) => {
            built.push(design);
            return { input: {}, hash: design === SNAPSHOT ? "sha256:h" : "sha256:other" };
        },
    };

    const adopted = await adoptDesignAnalysis(STORED, { registry, query, loadCase: async () => DESIGN_CASE });

    assert.deepEqual(adopted, [11, 13]);
    assert.equal(built.length, 2, "one hash per distinct snapshot");
    // Only activities whose session is not finished (review of wave 2, #1376).
    assert.deepEqual(log[0].params, [4, "svc", 3, "sha256:h", null], "no activity filter");
    // A copy that already holds the generation's hash is not a candidate
    // (epic #1414, contract 14).
    assert.match(log[0].statement, /AND ada\.input_hash IS DISTINCT FROM \$4/);
    assert.match(log[0].statement, /INNER JOIN sessions AS s ON s\.id = a\.session/);
    assert.match(log[0].statement, /AND s\.status IS DISTINCT FROM \$3/);
    const inserts = log.slice(1);
    assert.deepEqual(inserts.map(entry => entry.params), [
        [11, 4, "svc", "sha256:h", "adopted", "f1"],
        [13, 4, "svc", "sha256:h", "adopted", "f1"],
    ]);
    assert.match(inserts[0].statement, /AND da\.input_hash = \$4/);
    // The snapshot the hash was computed from is checked at write time
    // (wave 3 review L1).
    assert.match(inserts[0].statement, /AND md5\(a\.design_snapshot::text\) = \$6/);
});

test("adoptDesignAnalysis: a result that is not ready, or has no hash, is offered to nobody", async () => {
    const { query, log } = fakeQuery([]);
    for (const analysis of [
        null,
        { ...STORED, status: "failed" },
        { ...STORED, input_hash: null },
        { ...STORED, design_id: null },
    ]) {
        assert.deepEqual(await adoptDesignAnalysis(analysis, { query, registry: fakeRegistry({}) }), []);
    }
    assert.equal(log.length, 0);
});

test("adoptDesignAnalysis: a failed insert is logged and the other activities still adopt", async () => {
    const { query } = fakeQuery([
        { activity_id: 11, design_snapshot: SNAPSHOT, snapshot_fingerprint: "f1", case_id: 3 },
        { activity_id: 12, design_snapshot: SNAPSHOT, snapshot_fingerprint: "f1", case_id: 3 },
        { activity_id: 13, design_snapshot: SNAPSHOT, snapshot_fingerprint: "f1", case_id: 3 },
    ], [new Error("foreign key"), null]);

    const { result, warnings } = await quietly(() => adoptDesignAnalysis(STORED, {
        query,
        registry: fakeRegistry({ svc: "sha256:h" }),
        loadCase: async () => DESIGN_CASE,
    }));
    assert.deepEqual(result, [13], "12 already had a copy");
    assert.equal(warnings.length, 1);
});

test("adoptDesignAnalysis: a failed read never throws", async () => {
    const { result, warnings } = await quietly(() => adoptDesignAnalysis(STORED, {
        query:    async () => { throw new Error("db down"); },
        registry: fakeRegistry({}),
    }));
    assert.deepEqual(result, []);
    assert.equal(warnings.length, 1);
});

// ─── The evidence inventory goes with the typology (#1376) ──────────────────

const INVENTORY = Object.freeze({
    schemaVersion: "evidence-inventory/v1",
    kind:          "case_evidence_inventory",
    language:      "en_US",
    facts:         [{ id: "E1", statement: "A fact." }],
    exclusions:    [],
});

// A registry whose `typology` adapter's input carries the case's inventory,
// as case-analyst-claim-typology's does.
function inventoryRegistry(hash = "sha256:t") {
    return {
        async initialize() {},
        getDesignAnalysisInputBuilder: serviceId => (serviceId === "typology"
            ? async () => ({ input: { evidenceInventory: INVENTORY }, hash })
            : null),
    };
}

test("prepareDesignAnalysesCopy: keeps the inventory each input carried", async () => {
    const { query } = preparingQuery({ ...PREPARED_ROW, service_ids: ["typology"] });

    const prepared = await prepareDesignAnalysesCopy({ designId: 4 },
        { registry: inventoryRegistry(), query, loadCase: async () => DESIGN_CASE });

    assert.deepEqual(prepared.hashes, { typology: "sha256:t" });
    assert.deepEqual(prepared.inventories, { typology: INVENTORY });
});

test("copyDesignAnalysesAtLaunch: a copied typology brings the inventory its hash was computed with", async () => {
    const client = fakeClient([lockedRow("typology", "sha256:t"), lockedRow("other", "sha256:o")]);
    const prepared = {
        designFingerprint: "f1",
        caseId:            3,
        hashes:            { typology: "sha256:t", other: "sha256:o" },
        inventories:       { typology: INVENTORY },
    };

    const result = await copyDesignAnalysesAtLaunch(client,
        { activityId: 9, designId: 4, snapshot: SNAPSHOT, prepared });

    assert.deepEqual(result, { copied: ["typology", "other"], deferred: [] });
    const inventoryInserts = client.log.filter(entry => entry.statement.startsWith("INSERT")
        && entry.params[1] === "case-analyst-evidence-inventory");
    assert.equal(inventoryInserts.length, 1, "only the typology's input carried one");
    const [activityId, serviceId, schema, document, inputHash, source] = inventoryInserts[0].params;
    assert.deepEqual([activityId, serviceId, schema, source],
        [9, "case-analyst-evidence-inventory", "evidence-inventory/v1", "launch"]);
    assert.deepEqual(JSON.parse(document), INVENTORY);
    assert.match(inputHash, /^sha256:/);
    assert.match(inventoryInserts[0].statement, /ON CONFLICT \(activity_id, service_id\) DO NOTHING/);
});

test("adoptDesignAnalysis: an adopted typology brings its inventory; a refused one brings none", async () => {
    const { query, log } = fakeQuery([
        { activity_id: 11, design_snapshot: SNAPSHOT, snapshot_fingerprint: "f1", case_id: 3 },
        { activity_id: 12, design_snapshot: SNAPSHOT, snapshot_fingerprint: "f1", case_id: 3 },
    ], [{ activity_id: 11 }, { activity_id: 11 }, null]);

    const adopted = await adoptDesignAnalysis({ ...STORED, service_id: "typology", input_hash: "sha256:t" },
        { registry: inventoryRegistry(), query, loadCase: async () => DESIGN_CASE });

    assert.deepEqual(adopted, [11]);
    const inventoryInserts = log.filter(entry => entry.params?.[1] === "case-analyst-evidence-inventory");
    assert.deepEqual(inventoryInserts.map(entry => [entry.params[0], entry.params[5]]), [[11, "adopted"]]);
});

// Epic #1414, wave 3 contract 14: a copy made stale by a correction of the
// snapshot is replaced in place by a generation whose hash is the snapshot's.
test("adoptDesignAnalysis: a stale copy is replaced in place, a missing one inserted", async () => {
    const { query, log } = fakeQuery([
        { activity_id:          21, design_snapshot:      SNAPSHOT, snapshot_fingerprint: "f", case_id:              3,
            has_copy:             true },
        { activity_id:          22, design_snapshot:      SNAPSHOT, snapshot_fingerprint: "f", case_id:              3,
            has_copy:             false },
    ]);
    const registry = fakeRegistry({ svc: "sha256:h" });

    const adopted = await adoptDesignAnalysis(STORED,
        { registry, query, loadCase: async () => DESIGN_CASE });

    assert.deepEqual(adopted, [21, 22]);
    const [, readopt, insert] = log;
    assert.match(readopt.statement, /^UPDATE activity_design_analyses AS ada/);
    assert.match(readopt.statement, /AND ada\.input_hash IS DISTINCT FROM \$4/);
    assert.match(readopt.statement, /source = \$5, copied_at = now\(\)/);
    assert.match(readopt.statement, /AND a\.id = ada\.activity_id AND md5\(a\.design_snapshot::text\) = \$6/);
    assert.deepEqual(readopt.params, [21, 4, "svc", "sha256:h", "adopted", "f"]);
    assert.match(insert.statement, /^INSERT INTO activity_design_analyses/);
    assert.deepEqual(insert.params, [22, 4, "svc", "sha256:h", "adopted", "f"]);
});

test("adoptDesignAnalysis: a stale copy whose snapshot has another hash is kept", async () => {
    const { query, log } = fakeQuery([
        { activity_id:          21, design_snapshot:      SNAPSHOT, snapshot_fingerprint: "f", case_id:              3,
            has_copy:             true },
    ]);
    const registry = fakeRegistry({ svc: "sha256:other" });

    assert.deepEqual(await adoptDesignAnalysis(STORED,
        { registry, query, loadCase: async () => DESIGN_CASE }), []);
    assert.equal(log.length, 1, "nothing written");
});

test("adoptDesignAnalysis: a re-adopted typology replaces the inventory when it differs",
    async () => {
        const { query, log } = fakeQuery([
            { activity_id:          21, design_snapshot:      SNAPSHOT, snapshot_fingerprint: "f", case_id:              3,
                has_copy:             true },
        ]);
        const registry = {
            async initialize() {},
            getDesignAnalysisInputBuilder: () => async () => ({
                input: { evidenceInventory: INVENTORY }, hash: "sha256:h",
            }),
        };

        assert.deepEqual(await adoptDesignAnalysis(STORED,
            { registry, query, loadCase: async () => DESIGN_CASE }), [21]);
        const inventory = log.at(-1);
        assert.match(inventory.statement, /ON CONFLICT \(activity_id, service_id\) DO UPDATE/);
        assert.match(inventory.statement,
            /WHERE activity_design_analyses\.input_hash IS DISTINCT FROM EXCLUDED\.input_hash/);
        assert.equal(inventory.params[1], "case-analyst-evidence-inventory");
        assert.deepEqual(JSON.parse(inventory.params[3]), INVENTORY);
        assert.equal(inventory.params[5], "adopted");
    });

test("adoptDesignAnalysis: a failed replacement is logged and the others still adopt", async () => {
    const { query } = fakeQuery([
        { activity_id:          21, design_snapshot:      SNAPSHOT, snapshot_fingerprint: "f", case_id:              3,
            has_copy:             true },
        { activity_id:          22, design_snapshot:      SNAPSHOT, snapshot_fingerprint: "f", case_id:              3,
            has_copy:             true },
    ], [new Error("deadlock"), { activity_id: 22 }]);
    const registry = fakeRegistry({ svc: "sha256:h" });

    const run = await quietly(() => adoptDesignAnalysis(STORED,
        { registry, query, loadCase: async () => DESIGN_CASE }));
    assert.deepEqual(run.result, [22]);
    assert.equal(run.warnings.length, 1);
});
