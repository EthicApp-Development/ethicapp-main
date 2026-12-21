// The command-line options of the cutover script (epic #1321, sub-issue
// #1327). `--apply` is refused unless `--cutover` is also given: the running
// application reads v1 designs until the cutover release.
import { parseArgs } from "node:util";

import { DEFAULT_BATCH_SIZE, RUN_MODES } from "./run-design-upgrade.js";

export const MAX_BATCH_SIZE = 10000;

export const APPLY_WITHOUT_CUTOVER_MESSAGE = [
    "--apply is refused without --cutover.",
    "The running application still reads v1 design documents until the cutover release,",
    "so converting the stored designs before it would break every design in use.",
    "Run --apply --cutover only during the cutover, after Flyway, with the cutover",
    "release's images. Without --apply the script runs a dry run, which writes nothing.",
].join("\n");

export const USAGE = `Usage: node scripts/upgrade-designs-to-v2.js [options]

Converts the stored designs to ethicapp-design/v2 (epic #1321).

Options:
  --dry-run          Convert in memory and report; write nothing (the default).
  --apply            Write the converted designs with their completeness, a
                     forgotten teacher's name and the claim typology by item
                     key, one transaction per batch. Refused unless --cutover
                     is also given.
  --cutover          Confirm that this is the cutover release, whose application
                     reads v2 designs.
  --report <path>    Write the JSON report to <path> (default: standard output).
  --batch-size <n>   Designs read and written per batch (default: ${DEFAULT_BATCH_SIZE}).
  --help             Show this help.

Progress and the summary go to standard error.`;

/**
 * @param {string[]} argv The arguments after the script's path.
 * @returns {{ ok: true, help: boolean, mode: string, reportPath: string|null, batchSize: number }
 *   | { ok: false, message: string }}
 */
export function parseCliOptions(argv) {
    let values;
    try {
        ({ values } = parseArgs({
            args:             argv,
            allowPositionals: false,
            strict:           true,
            options:          {
                "dry-run":    { type: "boolean" },
                "apply":      { type: "boolean" },
                "cutover":    { type: "boolean" },
                "report":     { type: "string" },
                "batch-size": { type: "string" },
                "help":       { type: "boolean" },
            },
        }));
    } catch (error) {
        return { ok: false, message: error.message };
    }
    if (values.help) {
        return { ok: true, help: true, mode: RUN_MODES.DRY_RUN, reportPath: null, batchSize: 0 };
    }
    if (values.apply && values["dry-run"]) {
        return { ok: false, message: "--apply and --dry-run cannot be given together." };
    }
    if (values.apply && !values.cutover) {
        return { ok: false, message: APPLY_WITHOUT_CUTOVER_MESSAGE };
    }
    if (values.report !== undefined && values.report.trim() === "") {
        return { ok: false, message: "--report needs a file path." };
    }
    let batchSize = DEFAULT_BATCH_SIZE;
    if (values["batch-size"] !== undefined) {
        batchSize = /^\d+$/u.test(values["batch-size"]) ? Number(values["batch-size"]) : NaN;
        if (!Number.isSafeInteger(batchSize) || batchSize < 1 || batchSize > MAX_BATCH_SIZE) {
            return {
                ok:      false,
                message: `--batch-size must be an integer from 1 to ${MAX_BATCH_SIZE}.`,
            };
        }
    }
    return {
        ok:         true,
        help:       false,
        mode:       values.apply ? RUN_MODES.APPLY : RUN_MODES.DRY_RUN,
        reportPath: values.report ?? null,
        batchSize,
    };
}
