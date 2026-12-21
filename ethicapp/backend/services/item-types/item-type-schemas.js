import fs from "fs";
import { fileURLToPath, pathToFileURL } from "url";
import { Validator } from "@cfworker/json-schema";
import { ItemTypeSchemaError, SCHEMA_LOAD_ERROR_CODES } from "./item-type-errors.js";

/**
 * Where the item definition schemas live: `canonical-schemas/items/` at the
 * repository root, the same path the ethicapp image copies them to
 * (`/canonical-schemas/items`, read from `/app/backend/services/item-types`),
 * as services/takeout/content-schemas.js does for the design schema.
 */
export const DEFAULT_ITEM_SCHEMA_ROOT = new URL(
    "../../../../canonical-schemas/items/",
    import.meta.url,
);

function toDirectoryUrl(schemaRoot) {
    const url = schemaRoot instanceof URL ? new URL(schemaRoot.href) : pathToFileURL(schemaRoot);
    if (!url.pathname.endsWith("/")) {
        url.pathname += "/";
    }
    return url;
}

/**
 * Reads and parses one schema file of an item type.
 * @param {URL|string} schemaRoot a directory, as a file URL or an absolute path
 * @param {string} file the schema's path relative to `schemaRoot`
 * @param {string} type the item type, for the error message
 * @returns {object}
 * @throws {ItemTypeSchemaError} when the file is missing or is not JSON
 */
export function readItemSchema(schemaRoot, file, type) {
    const url = new URL(file, toDirectoryUrl(schemaRoot));
    const filePath = fileURLToPath(url);
    let text;
    try {
        text = fs.readFileSync(url, "utf8");
    } catch (error) {
        const code = error?.code === "ENOENT"
            ? SCHEMA_LOAD_ERROR_CODES.MISSING
            : SCHEMA_LOAD_ERROR_CODES.INVALID;
        throw new ItemTypeSchemaError(
            `Item type "${type}": cannot read its definition schema ${filePath}`
            + ` (${error?.code ?? error?.message}).`,
            { code, type, file: filePath, cause: error },
        );
    }
    try {
        return JSON.parse(text);
    } catch (error) {
        throw new ItemTypeSchemaError(
            `Item type "${type}": its definition schema ${filePath} is not valid JSON`
            + ` (${error.message}).`,
            { code: SCHEMA_LOAD_ERROR_CODES.INVALID, type, file: filePath, cause: error },
        );
    }
}

/**
 * A validator for a definition schema, collecting every error rather than
 * stopping at the first.
 * @param {object} schema
 * @returns {Validator}
 */
export function createDefinitionValidator(schema) {
    return new Validator(schema, "2020-12", false);
}
