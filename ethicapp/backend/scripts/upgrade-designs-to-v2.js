// The cutover script of design documents v2 (epic #1321, sub-issues #1327
// and #1350): it converts every stored design with upgradeDesignV1ToV2 and
// stores its completeness, the name of a forgotten teacher, and its claim
// typology by item key. A runbook step, run with `node` in a one-off ethicapp
// container after Flyway and before the web service starts; deploy/README.md,
// "Design Documents v2 Cutover", describes how.
//
// - `--dry-run` (the default) converts in memory, reports, and writes
//   nothing: its database sessions are read-only.
// - `--apply --cutover` writes the converted designs, one transaction per
//   batch. `--apply` alone is refused.
//
// The JSON report goes to `--report <path>` or to standard output; progress,
// the summary and the console output of the modules it loads (the external
// services registry logs as it starts) go to standard error. The core is
// run-design-upgrade.js.
import fs from "node:fs/promises";
import process from "node:process";
import { format } from "node:util";
import pg from "pg";

import { dbconnString } from "../config/database.config.js";
import { endPool as endSharedPool } from "../db/rest-pg-2.js";
import {
    createClaimTypologyInput,
    loadExternalServicesRegistry,
} from "./upgrade-designs-to-v2/claim-typology-input.js";
import { parseCliOptions, USAGE } from "./upgrade-designs-to-v2/cli-options.js";
import { createPgDesignStore } from "./upgrade-designs-to-v2/pg-design-store.js";
import { RUN_MODES, runDesignUpgrade } from "./upgrade-designs-to-v2/run-design-upgrade.js";

/**
 * Sends console.log and console.info to `stderr` until the returned function
 * is called, so that standard output carries only the report.
 */
function consoleToStderr(stderr) {
    const saved = { log: console.log, info: console.info };
    const write = (...args) => stderr.write(`${format(...args)}\n`);
    console.log = write;
    console.info = write;
    return () => Object.assign(console, saved);
}

/**
 * @param {string[]} argv The arguments after the script's path.
 * @param {object} [dependencies] Replaced in tests.
 * @returns {Promise<number>} The exit code: 0 done, 1 failed, 2 refused.
 */
export async function main(argv, {
    createPool = options => new pg.Pool(options),
    writeFile = fs.writeFile,
    stdout = process.stdout,
    stderr = process.stderr,
    connectionString = dbconnString,
    loadRegistry = loadExternalServicesRegistry,
    // The application's shared pool, which the registry's policy and
    // connection reads open: closed at the end so the process exits at once.
    endApplicationPool = endSharedPool,
} = {}) {
    const options = parseCliOptions(argv);
    if (!options.ok) {
        stderr.write(`${options.message}\n\n${USAGE}\n`);
        return 2;
    }
    if (options.help) {
        stdout.write(`${USAGE}\n`);
        return 0;
    }

    const dryRun = options.mode === RUN_MODES.DRY_RUN;
    const pool = createPool({
        connectionString,
        max:     2,
        // A dry run cannot write, whatever the code does.
        options: dryRun ? "-c default_transaction_read_only=on" : undefined,
    });
    const restoreConsole = consoleToStderr(stderr);
    try {
        stderr.write(dryRun
            ? "Design upgrade dry run: nothing is written.\n"
            : "Design upgrade: writing converted designs.\n");
        const store = createPgDesignStore(pool);
        const report = await runDesignUpgrade({
            store,
            mode:               options.mode,
            batchSize:          options.batchSize,
            claimTypologyInput: createClaimTypologyInput({ store, loadRegistry }),
            log:                message => stderr.write(`${message}\n`),
        });
        const json = `${JSON.stringify(report, null, 2)}\n`;
        if (options.reportPath === null) {
            stdout.write(json);
        } else {
            await writeFile(options.reportPath, json);
            stderr.write(`Report written to ${options.reportPath}.\n`);
        }
        const totals = Object.fromEntries(
            Object.entries(report.counts).filter(([, value]) => typeof value === "number"),
        );
        stderr.write(`Summary: ${JSON.stringify(totals)}\n`);
        return 0;
    } catch (error) {
        stderr.write(`Design upgrade failed: ${error.message}\n`);
        return 1;
    } finally {
        restoreConsole();
        await pool.end();
        await endApplicationPool();
    }
}

if (import.meta.main) {
    process.exitCode = await main(process.argv.slice(2));
}
