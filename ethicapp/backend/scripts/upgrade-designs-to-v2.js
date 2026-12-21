// The cutover script of design documents v2 (epic #1321, sub-issue #1327): it
// converts every stored design with upgradeDesignV1ToV2. A runbook step, run
// with `node` inside the ethicapp container after Flyway; deploy/README.md,
// "Design Documents v2 Cutover", describes how.
//
// - `--dry-run` (the default) converts in memory, reports, and writes
//   nothing: its database sessions are read-only.
// - `--apply --cutover` writes the converted designs, one transaction per
//   batch. `--apply` alone is refused.
//
// The JSON report goes to `--report <path>` or to standard output; progress
// and the summary go to standard error. The core is run-design-upgrade.js.
import fs from "node:fs/promises";
import process from "node:process";
import pg from "pg";

import { dbconnString } from "../config/database.config.js";
import { parseCliOptions, USAGE } from "./upgrade-designs-to-v2/cli-options.js";
import { createPgDesignStore } from "./upgrade-designs-to-v2/pg-design-store.js";
import { RUN_MODES, runDesignUpgrade } from "./upgrade-designs-to-v2/run-design-upgrade.js";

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
    try {
        stderr.write(dryRun
            ? "Design upgrade dry run: nothing is written.\n"
            : "Design upgrade: writing converted designs.\n");
        const report = await runDesignUpgrade({
            store:     createPgDesignStore(pool),
            mode:      options.mode,
            batchSize: options.batchSize,
            log:       message => stderr.write(`${message}\n`),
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
        await pool.end();
    }
}

if (import.meta.main) {
    process.exitCode = await main(process.argv.slice(2));
}
