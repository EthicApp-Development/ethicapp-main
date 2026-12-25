import { createTakeoutImportProcessor } from "./import-processor.js";
import { takeoutImportsStore } from "./import-store.js";

export { TAKEOUT_IMPORT_STAGES, TAKEOUT_IMPORT_STATUS } from "./import-store.js";

/**
 * The import pipeline until the package reader (#1462) and the import of
 * cases (#1463) and designs (#1464) land: every import fails with
 * IMPORT_PIPELINE_UNAVAILABLE. No route records imports before then (#1465).
 */
export async function unavailableImportPipeline() {
    throw Object.assign(new Error("The takeout import pipeline is not available yet."), {
        code: "IMPORT_PIPELINE_UNAVAILABLE",
    });
}

// The processor of the ethicapp web process (see import-processor.js).
export const takeoutImportProcessor = createTakeoutImportProcessor({
    store:     takeoutImportsStore,
    runImport: unavailableImportPipeline,
});

export { takeoutImportsStore };

// Starts the periodic processing; called once by the web server entry point.
export function startTakeoutImportProcessor() {
    takeoutImportProcessor.start();
    return takeoutImportProcessor;
}
