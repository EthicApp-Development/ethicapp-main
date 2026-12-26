import path from "path";

import * as config from "../../config/database.config.js";
import { uploadsPath } from "../../config/uploads.config.js";
import * as rpg2 from "../../db/rest-pg-2.js";
import externalServicesRegistry from "../external-services.service.js";
import { createCaseImporter } from "./case-importer.js";
import { createDesignImporter } from "./design-importer.js";
import { createImportPipeline } from "./import-pipeline.js";
import { createTakeoutImportProcessor } from "./import-processor.js";
import { takeoutImportsStore } from "./import-store.js";

export { TAKEOUT_IMPORT_STAGES, TAKEOUT_IMPORT_STATUS } from "./import-store.js";

const getPool = () => rpg2.getDBInstance(config.dbconnString);

// The ids of the AI services this installation registers, as
// GET /external-services/registered-ids lists them.
async function registeredServiceIds() {
    await externalServicesRegistry.initialize();
    return externalServicesRegistry.listServices().map(service => service.id);
}

// The import pipeline of the ethicapp web process: the package reader
// (#1462), then the cases (#1463), then the designs (#1464). Both are
// written on the backend's pool, cases with their PDFs under the uploads
// root the protected uploads controller serves.
export const takeoutImportPipeline = createImportPipeline({
    caseImporter: createCaseImporter({
        getPool,
        uploadsRoot: path.resolve(process.cwd(), uploadsPath),
    }),
    designImporter: createDesignImporter({ getPool, registeredServiceIds }),
});

// The processor of the ethicapp web process (see import-processor.js).
export const takeoutImportProcessor = createTakeoutImportProcessor({
    store:     takeoutImportsStore,
    runImport: takeoutImportPipeline,
});

export { takeoutImportsStore };

// Starts the periodic processing; called once by the web server entry point.
export function startTakeoutImportProcessor() {
    takeoutImportProcessor.start();
    return takeoutImportProcessor;
}
