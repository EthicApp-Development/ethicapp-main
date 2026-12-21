// The cutover script's command line (#1327, #1350): options, the refusal of
// --apply without --cutover before any connection, the read-only dry run,
// where the report goes, and the external services registry, loaded only for
// a claim typology to rewrite, whose console output stays off the report.
/* global console */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { main } from "../../upgrade-designs-to-v2.js";
import {
    APPLY_WITHOUT_CUTOVER_MESSAGE,
    parseCliOptions,
} from "../cli-options.js";
import {
    READ_CLAIM_TYPOLOGIES_SQL,
    READ_DESIGNS_SQL,
    WRITE_CLAIM_TYPOLOGY_SQL,
    WRITE_DESIGN_SQL,
} from "../pg-design-store.js";
import {
    fakeRegistry,
    legacyTypologyDocument,
    tutorDesignV1,
    v1InputHash,
} from "./claim-typology-fixtures.mjs";

const V1_DESIGN = {
    type:   "semantic_differential",
    phases: [{
        mode:               "individual",
        instructions:       "Read the case",
        prevPhasesResponse: [],
        questions:          [{
            q_text:     "Question",
            ans_format: { l_pole: "Left", r_pole: "Right", values: 5, just_required: false },
        }],
    }],
    metainfo: { title: "Private title", author: "A teacher" },
};

function output() {
    let text = "";
    return { write: chunk => { text += chunk; }, text: () => text };
}

const CASE_ROW = { id: 5, title: "A case", language_code: "es", pdf_path: null, source_sha256: "pdf" };

// A pg Pool over one stored v1 design and, optionally, its claim typology.
function fakePools({ design = V1_DESIGN, typology = null } = {}) {
    const created = [];
    const readRows = (sql, params) => {
        if (sql === READ_DESIGNS_SQL) {
            return params[0] < 7
                ? [{ id: 7, uuid: "u-7", creator: 3, design_text: JSON.stringify(design), case_id: 5 }]
                : [];
        }
        if (sql === READ_CLAIM_TYPOLOGIES_SQL) {
            return typology === null ? [] : [{ design_id: 7, ...typology }];
        }
        return sql.includes("FROM ethical_cases") ? [CASE_ROW] : [];
    };
    const createPool = options => {
        const pool = {
            options,
            statements: [],
            ended:      false,
            async query(sql, params) {
                pool.statements.push(sql);
                return { rows: readRows(sql, params) };
            },
            async connect() {
                return {
                    query: async sql => {
                        pool.statements.push(sql);
                        return { rowCount: [WRITE_DESIGN_SQL, WRITE_CLAIM_TYPOLOGY_SQL].includes(sql) ? 1 : 0 };
                    },
                    release: () => {},
                };
            },
            async end() {
                pool.ended = true;
            },
        };
        created.push(pool);
        return pool;
    };
    return { created, createPool };
}

describe("parseCliOptions", () => {
    it("runs a dry run by default", () => {
        assert.deepEqual(parseCliOptions([]), {
            ok:         true,
            help:       false,
            mode:       "dry-run",
            reportPath: null,
            batchSize:  100,
        });
        assert.equal(parseCliOptions(["--dry-run"]).mode, "dry-run");
        assert.equal(parseCliOptions(["--dry-run", "--cutover"]).mode, "dry-run");
    });

    it("refuses --apply without --cutover", () => {
        assert.deepEqual(parseCliOptions(["--apply"]), {
            ok:      false,
            message: APPLY_WITHOUT_CUTOVER_MESSAGE,
        });
        assert.match(APPLY_WITHOUT_CUTOVER_MESSAGE, /still reads v1 design documents/u);
        assert.equal(parseCliOptions(["--apply", "--cutover"]).mode, "apply");
        assert.equal(parseCliOptions(["--apply", "--dry-run", "--cutover"]).ok, false);
    });

    it("reads the report path and the batch size in both forms", () => {
        assert.equal(parseCliOptions(["--report", "out.json"]).reportPath, "out.json");
        assert.equal(parseCliOptions(["--report=out.json"]).reportPath, "out.json");
        assert.equal(parseCliOptions(["--batch-size", "25"]).batchSize, 25);
        assert.equal(parseCliOptions(["--batch-size=25"]).batchSize, 25);
    });

    it("refuses unknown options, positionals and bad values", () => {
        for (const argv of [
            ["--force"],
            ["designs"],
            ["--report"],
            ["--report="],
            ["--batch-size", "0"],
            ["--batch-size", "2.5"],
            ["--batch-size", "10001"],
            ["--batch-size", "-3"],
        ]) {
            assert.equal(parseCliOptions(argv).ok, false, argv.join(" "));
        }
    });
});

describe("main", () => {
    it("refuses --apply without --cutover before connecting", async () => {
        const { created, createPool } = fakePools();
        const stderr = output();

        const code = await main(["--apply"], { createPool, stderr, stdout: output() });

        assert.equal(code, 2);
        assert.equal(created.length, 0);
        assert.match(stderr.text(), /--apply is refused without --cutover/u);
    });

    it("runs a dry run in read-only sessions and prints the report on standard output", async () => {
        const { created, createPool } = fakePools();
        const stdout = output();
        const stderr = output();

        let registryLoads = 0;

        const code = await main([], {
            createPool,
            stdout,
            stderr,
            connectionString: "postgres://x",
            loadRegistry:     async () => {
                registryLoads += 1;
                return fakeRegistry;
            },
        });

        assert.equal(code, 0);
        assert.equal(created.length, 1);
        assert.equal(created[0].options.options, "-c default_transaction_read_only=on");
        assert.equal(created[0].options.connectionString, "postgres://x");
        assert.equal(created[0].statements.includes("BEGIN"), false);
        assert.equal(created[0].ended, true);
        const report = JSON.parse(stdout.text());
        assert.equal(report.mode, "dry-run");
        assert.equal(report.counts.convertible, 1);
        assert.deepEqual(report.designs.map(({ id, uuid, creatorId }) => ({ id, uuid, creatorId })), [
            { id: 7, uuid: "u-7", creatorId: 3 },
        ]);
        assert.doesNotMatch(stdout.text(), /Private title|A teacher/u);
        assert.match(stderr.text(), /nothing is written/u);
        assert.match(stderr.text(), /Summary: \{"total":1,"v1":1,/u);
        assert.equal(registryLoads, 0, "no claim typology, no registry");
    });

    it("writes with --apply --cutover and sends the report to --report", async () => {
        const { created, createPool } = fakePools();
        const files = [];
        const stdout = output();

        const code = await main(["--apply", "--cutover", "--report", "/tmp/report.json"], {
            createPool,
            stdout,
            stderr:    output(),
            writeFile: async (path, text) => files.push({ path, report: JSON.parse(text) }),
        });

        assert.equal(code, 0);
        assert.equal(created[0].options.options, undefined);
        assert.deepEqual(
            created[0].statements.filter(sql => !sql.trim().startsWith("SELECT")),
            ["BEGIN", WRITE_DESIGN_SQL, "COMMIT"],
        );
        assert.equal(stdout.text(), "");
        assert.equal(files.length, 1);
        assert.equal(files[0].path, "/tmp/report.json");
        assert.equal(files[0].report.counts.converted, 1);
    });

    it("loads the registry for a claim typology to rewrite, keeping its logs off standard output", async () => {
        const design = tutorDesignV1();
        const document = legacyTypologyDocument(design);
        const { created, createPool } = fakePools({
            design,
            typology: {
                status:        "ready",
                error_code:    null,
                document_text: JSON.stringify(document),
                input_hash:    v1InputHash(design),
            },
        });
        const stdout = output();
        const stderr = output();
        let registryLoads = 0;

        const code = await main(["--apply", "--cutover"], {
            createPool,
            stdout,
            stderr,
            loadRegistry: async () => {
                registryLoads += 1;
                console.info("[external-services] Registered 1 service adapter(s).");
                return fakeRegistry;
            },
        });

        assert.equal(code, 0);
        assert.equal(registryLoads, 1);
        const report = JSON.parse(stdout.text());
        assert.equal(report.designs[0].claimTypology.outcome, "rewritten");
        assert.equal(report.designs[0].claimTypology.inputHash, "rewritten");
        assert.equal(report.counts.claimTypologiesRewritten, 1);
        assert.match(stderr.text(), /Registered 1 service adapter/u);
        assert.ok(created[0].statements.includes(WRITE_CLAIM_TYPOLOGY_SQL));
        assert.equal(typeof console.info, "function");
        assert.notEqual(console.info.toString().includes("stderr.write"), true, "console restored");
    });

    it("exits with 1 and ends the pool when the run fails", async () => {
        const stderr = output();
        let ended = false;
        const createPool = () => ({
            query: async () => {
                throw new Error("connection refused");
            },
            end: async () => {
                ended = true;
            },
        });

        const code = await main([], { createPool, stderr, stdout: output() });

        assert.equal(code, 1);
        assert.equal(ended, true);
        assert.match(stderr.text(), /Design upgrade failed: connection refused/u);
    });
});
