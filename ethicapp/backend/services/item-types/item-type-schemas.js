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

// An item type id and a definition schema id, as ethicapp-design-v2.schema.json
// writes them (canonical-schemas/items/README.md).
const TYPE_ID = "[a-z][a-z0-9]*(?:-[a-z0-9]+)*";
const DEFINITION_SCHEMA_PATTERN = new RegExp(`^(${TYPE_ID})/v([1-9][0-9]*)$`, "u");
// A response schema id: `<type>-response/v<n>` (#1366).
const RESPONSE_SCHEMA_PATTERN = new RegExp(`^(${TYPE_ID})-response/v([1-9][0-9]*)$`, "u");

/**
 * The file of a definition schema, relative to the schema root:
 * `<type>/v<n>` is `<type>/definition-v<n>.schema.json`.
 * @param {string} definitionSchema
 * @returns {{ type: string, file: string }}
 * @throws {Error} when `definitionSchema` is not `<type>/v<n>`
 */
export function definitionSchemaFile(definitionSchema) {
    const match = DEFINITION_SCHEMA_PATTERN.exec(definitionSchema);
    if (!match) {
        throw new Error(`"${definitionSchema}" is not a definition schema id (<type>/v<n>).`);
    }
    const [, type, version] = match;
    return { type, file: `${type}/definition-v${version}.schema.json` };
}

/**
 * The file of a response schema, relative to the schema root:
 * `<type>-response/v<n>` is `<type>/response-v<n>.schema.json` (#1366).
 * @param {string} responseSchema
 * @returns {{ type: string, file: string }}
 * @throws {Error} when `responseSchema` is not `<type>-response/v<n>`
 */
export function responseSchemaFile(responseSchema) {
    const match = RESPONSE_SCHEMA_PATTERN.exec(responseSchema);
    if (!match) {
        throw new Error(`"${responseSchema}" is not a response schema id (<type>-response/v<n>).`);
    }
    const [, type, version] = match;
    return { type, file: `${type}/response-v${version}.schema.json` };
}

/**
 * Reads and parses one schema file of an item type.
 * @param {URL|string} schemaRoot a directory, as a file URL or an absolute path
 * @param {string} file the schema's path relative to `schemaRoot`
 * @param {string} type the item type, for the error message
 * @param {"definition"|"response"} [kind] which schema it is, for the message
 * @returns {object}
 * @throws {ItemTypeSchemaError} when the file is missing or is not JSON
 */
export function readItemSchema(schemaRoot, file, type, kind = "definition") {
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
            `Item type "${type}": cannot read its ${kind} schema ${filePath}`
            + ` (${error?.code ?? error?.message}).`,
            { code, type, file: filePath, cause: error },
        );
    }
    try {
        return JSON.parse(text);
    } catch (error) {
        throw new ItemTypeSchemaError(
            `Item type "${type}": its ${kind} schema ${filePath} is not valid JSON`
            + ` (${error.message}).`,
            { code: SCHEMA_LOAD_ERROR_CODES.INVALID, type, file: filePath, cause: error },
        );
    }
}

/**
 * A validator for a definition or response schema, collecting every error
 * rather than stopping at the first.
 * @param {object} schema
 * @returns {Validator}
 */
export function createSchemaValidator(schema) {
    return new Validator(schema, "2020-12", false);
}
