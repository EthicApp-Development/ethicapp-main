// The teacher translation catalogs, read on the server for the one page the
// backend draws itself, the error page (#1623). The React teacher app bundles
// the same catalogs.
import { readFileSync } from "node:fs";
import path from "node:path";
import { TEACHER_APP_LOCALES_DIR } from "../controllers/teacher-app.js";

/**
 * The folder of `es_CL.json` and `en_US.json`: the teacher app's catalogs
 * (`TEACHER_APP_LOCALES_DIR`, the only place the backend names it). The image
 * copies it to the same path relative to the backend (ethicapp/Dockerfile),
 * and the development stack mounts `ethicapp/` whole.
 */
export const TEACHER_CATALOG_DIRECTORY = TEACHER_APP_LOCALES_DIR;

const catalogs = new Map();

/** The catalog of `locale` ("es_CL" or "en_US"), read once per process. */
export function teacherCatalog(locale, { directory = TEACHER_CATALOG_DIRECTORY } = {}) {
    const file = path.join(directory, `${locale}.json`);
    if (!catalogs.has(file)) {
        catalogs.set(file, JSON.parse(readFileSync(file, "utf8")));
    }
    return catalogs.get(file);
}

/**
 * The translator of `locale`: `t(key)` gives the catalog's text, or the key
 * itself when the catalog has none, as the teacher app shows a missing key.
 */
export function teacherTranslator(locale, options) {
    const catalog = teacherCatalog(locale, options);
    return key => (typeof catalog[key] === "string" ? catalog[key] : key);
}
