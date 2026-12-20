/**
 * The case and design builders of a takeout package (#1300, epic #1296).
 * The package assembly (#1302) calls them and the activity builder (#1301),
 * then writes the zip and its manifest; the builders write no file.
 *
 * Builder contract. Each builder is an async function taking
 * `{ userId, dbQuery?, uploadsPath?, now? }`:
 * - `userId`: the teacher, a positive integer;
 * - `dbQuery(sql, params) => Promise<rows>`: by default the backend's pool;
 * - `uploadsPath`: the absolute uploads root, by default the one the
 *   protected uploads controller serves;
 * - `now() => number|Date`: the export time, by default Date.now.
 * `buildCaseEntries` also takes `baseUrl`, the installation's public base
 * URL (the manifest's `source.baseUrl`), which each case representation
 * records as `metadata.export.sourceInstance`.
 *
 * Each builder resolves to
 * `{ entries: Array<{ path, kind, mediaType, document?, sourceFile? }>,
 *    designValidations?: Array<object> }`:
 * - `path`, `kind` and `mediaType` as canonical-schemas/takeout/README.md
 *   ("Zip layout") and takeout-manifest-v1.schema.json define them;
 * - `document`, for JSON entries: a JSON-serializable value, valid against
 *   its schema (envelopes, representation copies). A design document is the
 *   exception: it is exported as stored, and its result against
 *   ethicapp-v1.schema.json is in `designValidations`;
 * - `sourceFile`, for PDFs and rendered pages: the absolute path of a
 *   readable regular file inside the uploads root, to copy as it is;
 * - `designValidations` (design builder only): one manifest
 *   `designValidations` item per design document.
 * Every path is listed once. The order is the teacher's cases (or designs)
 * by id, each with its envelope first.
 */
export { buildCaseEntries, packageRepresentation } from "./content-cases.js";
export { buildDesignEntries, packageDesignDocument } from "./content-designs.js";
