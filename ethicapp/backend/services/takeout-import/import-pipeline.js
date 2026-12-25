import { maxPackageBytes as configuredMaxPackageBytes } from "./import-package-size.js";
import {
    CASE_IMPORT_ERROR_CODES,
    importStoppedError,
    throwIfCancelled,
} from "./case-importer.js";
import { buildImportSummary } from "./import-summary.js";
import { readTakeoutPackage } from "./package-reader.js";

/**
 * The takeout import pipeline (epic #1460) that the import processor
 * (import-processor.js) runs for each claimed import:
 *
 * 1. `validating`: reads and validates the whole package with the package
 *    reader (#1462), under the upload's size limit, then reports total_items,
 *    the package's cases plus designs;
 * 2. `cases`: imports the cases (#1463, case-importer.js), reporting
 *    progress after each one;
 * 3. `designs`: the designs step of #1464, which reconnects each design to
 *    its case through the cases step's `localCases`. Not there yet: designs
 *    are neither imported nor counted as processed;
 * 4. `finishing`: resolves to `{ summary }` (import-summary.js).
 *
 * A reader failure (PackageReadError), the teacher's account gone or
 * anonymized (TEACHER_ACCOUNT_UNAVAILABLE) or the import deleted while it
 * runs (IMPORT_CANCELLED: a progress report finds it gone and aborts the
 * signal) rejects, and the processor records the code. A failure of one
 * case does not: it is in the summary.
 *
 * The processor runs an import again from the start when its lease ends;
 * each step is idempotent per item (see case-importer.js).
 */

/**
 * @param {Object} options
 * @param {{ importCases: Function }} options.caseImporter - createCaseImporter().
 * @param {Function} [options.readPackage] - readTakeoutPackage, or a fake.
 * @param {() => number} [options.maxPackageBytes] - The package size limit
 *     (import-package-size.js).
 * @returns {(job: { importRequest: object, packagePath: string, signal: AbortSignal,
 *   reportProgress: Function }) => Promise<{ summary: object }>}
 */
export function createImportPipeline({
    caseImporter,
    readPackage = readTakeoutPackage,
    maxPackageBytes = configuredMaxPackageBytes,
}) {
    if (typeof caseImporter?.importCases !== "function") {
        throw new TypeError("createImportPipeline needs a case importer.");
    }

    return async function runImport({ importRequest, packagePath, signal, reportProgress }) {
        // A report that finds the import gone aborts the signal; stop there.
        async function report(progress) {
            if (!await reportProgress(progress)) {
                throw importStoppedError(CASE_IMPORT_ERROR_CODES.IMPORT_CANCELLED);
            }
        }

        const pkg = await readPackage(packagePath, { maxPackageBytes: maxPackageBytes() });
        throwIfCancelled(signal);
        const totalItems = pkg.counts.cases + pkg.counts.designs;
        let processedItems = 0;
        await report({ stage: "validating", processedItems, totalItems });

        await report({ stage: "cases", processedItems, totalItems });
        const cases = await caseImporter.importCases({
            importRequest,
            pkg,
            signal,
            onCaseDone: async () => {
                processedItems += 1;
                await report({ stage: "cases", processedItems, totalItems });
            },
        });
        throwIfCancelled(signal);

        // Designs step (#1464): import pkg.designs, reconnecting each design
        // to its local case with cases.localCases.get(caseUuid), report the
        // `designs` stage and each design as processed, and pass its summary
        // entries to buildImportSummary as `designs`. Until then designs are
        // not processed.

        await report({ stage: "finishing", processedItems, totalItems });
        return {
            summary: buildImportSummary({
                format: pkg.format,
                counts: pkg.counts,
                cases:  cases.entries,
            }),
        };
    };
}
