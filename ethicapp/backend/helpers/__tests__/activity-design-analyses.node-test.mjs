import assert from "node:assert/strict";
import test from "node:test";

import {
    adoptDesignAnalysis,
    copyDesignAnalysesAtLaunch,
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

test("copyDesignAnalysesAtLaunch: copies the ready analyses whose hash matches the snapshot", async () => {
    const client = fakeClient([
        { service_id: "match", input_hash: "sha256:m", case_id: 3, ready: true },
        { service_id: "stale", input_hash: "sha256:old", case_id: 3, ready: true },
        { service_id: "in-flight", input_hash: "sha256:f", case_id: 3, ready: false },
        { service_id: "no-builder", input_hash: "sha256:n", case_id: 3, ready: true },
    ]);
    const registry = fakeRegistry({ "match": "sha256:m", "stale": "sha256:new", "in-flight": "sha256:f" });
    const cases = [];

    const copied = await copyDesignAnalysesAtLaunch(
        client,
        { activityId: 9, designId: 4, snapshot: JSON.stringify(SNAPSHOT) },
        { registry, loadCase: async (caseId) => { cases.push(caseId); return DESIGN_CASE; } }
    );

    assert.deepEqual(copied, ["match"]);
    assert.deepEqual(cases, [3]);
    assert.deepEqual(registry.built.map(call => call.serviceId), ["match", "stale"],
        "only ready analyses are hashed");
    assert.deepEqual(registry.built[0].design, SNAPSHOT, "the stored snapshot is parsed");

    const [select, ...inserts] = client.log;
    assert.match(select.statement, /FOR SHARE OF da;$/);
    assert.deepEqual(select.params, [4]);
    assert.equal(inserts.length, 1);
    assert.deepEqual(inserts[0].params, [9, 4, "match", "launch"]);
    assert.match(inserts[0].statement, /ON CONFLICT \(activity_id, service_id\) DO NOTHING/);
});

test("copyDesignAnalysesAtLaunch: nothing to copy reads no case and computes no hash", async () => {
    const registry = fakeRegistry({});
    const loadCase = async () => assert.fail("no case read");

    const none = fakeClient([{ service_id: "a", input_hash: "sha256:a", case_id: 3, ready: false }]);
    assert.deepEqual(await copyDesignAnalysesAtLaunch(none, { activityId: 9, designId: 4, snapshot: SNAPSHOT },
        { registry, loadCase }), []);
    assert.equal(none.log.length, 1);

    for (const args of [
        { activityId: undefined, designId: 4, snapshot: SNAPSHOT },
        { activityId: 9, designId: null, snapshot: SNAPSHOT },
        { activityId: 9, designId: 4, snapshot: null },
        { activityId: 9, designId: 4, snapshot: "not json" },
    ]) {
        const client = fakeClient([]);
        assert.deepEqual(await copyDesignAnalysesAtLaunch(client, args, { registry, loadCase }), []);
        assert.equal(client.log.length, 0, JSON.stringify(args));
    }
});

test("copyDesignAnalysesAtLaunch: a hash that cannot be computed leaves the analysis out, without failing", async () => {
    const client = fakeClient([
        { service_id: "broken", input_hash: "sha256:b", case_id: 3, ready: true },
        { service_id: "match", input_hash: "sha256:m", case_id: 3, ready: true },
    ]);
    const registry = fakeRegistry({ broken: new Error("policy unavailable"), match: "sha256:m" });

    const { result, warnings } = await quietly(() => copyDesignAnalysesAtLaunch(
        client, { activityId: 9, designId: 4, snapshot: SNAPSHOT },
        { registry, loadCase: async () => DESIGN_CASE }
    ));
    assert.deepEqual(result, ["match"]);
    assert.equal(warnings.length, 1);

    const caseFailure = await quietly(() => copyDesignAnalysesAtLaunch(
        fakeClient([{ service_id: "match", input_hash: "sha256:m", case_id: 3, ready: true }]),
        { activityId: 9, designId: 4, snapshot: SNAPSHOT },
        { registry, loadCase: async () => { throw new Error("db down"); } }
    ));
    assert.deepEqual(caseFailure.result, []);
    assert.equal(caseFailure.warnings.length, 1);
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
    assert.deepEqual(log[0].params, [4, "svc"]);
    const inserts = log.slice(1);
    assert.deepEqual(inserts.map(entry => entry.params), [
        [11, 4, "svc", "sha256:h", "adopted"],
        [13, 4, "svc", "sha256:h", "adopted"],
    ]);
    assert.match(inserts[0].statement, /AND da\.input_hash = \$4/);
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
