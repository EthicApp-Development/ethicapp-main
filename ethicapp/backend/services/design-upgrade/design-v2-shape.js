// The shape validation of an `ethicapp-design/v2` document (epic #1321,
// decision B): whether it can be saved. It is upgradeDesignV1ToV2's default
// `validate`.
//
// - The document is checked against
//   canonical-schemas/design/ethicapp-design-v2.schema.json, which leaves
//   each item's definition open.
// - When the document matches it, each item is checked with the item type
//   registry (services/item-types/), and only its shape errors are kept:
//   completeness errors do not stop a design from being saved.
//
// The key rules the schema cannot express (keys unique within the design,
// `prevPhasesResponse` naming earlier phases, `contextItemKeys` naming items
// of the same phase) are not checked here: design validation on save
// (helpers/design-validation.js, #1325) adds them, with helpers/design-key-rules.js,
// and checks completeness, including whether a `preserve` phase has an
// earlier grouped phase.
//
// Errors are `{ code, path, keyword, message }`, with the codes of the
// registry's SHAPE_ERROR_CODES. `path` is a JSON Pointer (RFC 6901) into the
// v2 document, as the upgrade's own errors write it.
import fs from "node:fs";
import { Validator } from "@cfworker/json-schema";

import { validateItemDefinition } from "../item-types/index.js";
import { shapeErrorsFromSchemaErrors } from "../item-types/schema-errors.js";
import { pointer } from "./upgrade-warnings.js";

/**
 * Where the design v2 schema lives: `canonical-schemas/design/` at the
 * repository root, the same path the ethicapp image copies it to
 * (`/canonical-schemas/design`, read from
 * `/app/backend/services/design-upgrade`).
 */
export const DESIGN_V2_SCHEMA_URL = new URL(
    "../../../../canonical-schemas/design/ethicapp-design-v2.schema.json",
    import.meta.url,
);

let designValidator = null;

// Read on first use, so that importing this module reads no file.
function getDesignValidator() {
    designValidator ??= new Validator(
        JSON.parse(fs.readFileSync(DESIGN_V2_SCHEMA_URL, "utf8")),
        "2020-12",
        false,
    );
    return designValidator;
}

// The registry writes paths as dot-separated segments; no property name of
// the design or item schemas holds a dot.
function toPointer(dotPath, prefix = []) {
    return pointer([...prefix, ...(dotPath === "" ? [] : dotPath.split("."))]);
}

/**
 * The shape errors of a v2 design document, empty when it can be saved.
 * @param {unknown} document
 * @param {{ validateItem?: (item: object) => { shapeErrors: Array<object> } }} [options]
 *   `validateItem` checks one item (default: the registry over
 *   `canonical-schemas/items/`).
 * @returns {Array<{ code: string, path: string, keyword?: string, message?: string }>}
 */
export function validateDesignV2Shape(document, { validateItem = validateItemDefinition } = {}) {
    const result = getDesignValidator().validate(document);
    if (!result.valid) {
        return shapeErrorsFromSchemaErrors(result.errors, "")
            .map(error => ({ ...error, path: toPointer(error.path) }));
    }
    const errors = [];
    document.phases.forEach((phase, phaseIndex) => {
        phase.items.forEach((item, itemIndex) => {
            const prefix = ["phases", phaseIndex, "items", itemIndex];
            for (const error of validateItem(item).shapeErrors) {
                errors.push({ ...error, path: toPointer(error.path, prefix) });
            }
        });
    });
    return errors;
}
