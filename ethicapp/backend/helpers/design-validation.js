// Server-side validation of a saved design (epic #1321, #1325), at the two
// levels of decision B:
//
// - shape errors: the design cannot be saved. The document is not an
//   `ethicapp-design/v2` document, fails the design v2 schema, holds an item
//   whose definition the item type registry refuses, or breaks a key rule
//   (helpers/design-key-rules.js). The key rules run only on a document that
//   passes the schema and the registry;
// - completeness errors: the design is saved, with its completeness, but
//   launch and design analyses refuse it until they are fixed. They are the
//   design-level rules (helpers/design-completeness-rules.js), then each
//   item's own rules from the registry, and run only on a document without
//   shape errors.
//
// Every error is `{ code, path, ...details }`. `code` is a stable machine
// code with no localized text (schema violations add the validator's English
// `message`, for logs only). `path` is a JSON Pointer (RFC 6901) into the v2
// document. An error whose path lies inside a phase adds `phaseKey`, and one
// inside an item adds `itemKey`, so the editor can point at them; either is
// null when that phase or item has no key.
import { DESIGN_V2_SCHEMA_VERSION } from "../services/design-upgrade/design-v2-contract.js";
import { validateDesignV2Shape } from "../services/design-upgrade/design-v2-shape.js";
import { pointer } from "../services/design-upgrade/upgrade-warnings.js";
import { getItemTypeRegistry } from "../services/item-types/index.js";
import { designCompletenessErrors } from "./design-completeness-rules.js";
import { keyRuleErrors } from "./design-key-rules.js";

export { DESIGN_COMPLETENESS_ERROR_CODES } from "./design-completeness-rules.js";
export { KEY_RULE_CODES } from "./design-key-rules.js";

/** Shape errors of the document as a whole, before any schema check. */
export const DOCUMENT_ERROR_CODES = Object.freeze({
    // The document is not a JSON object.
    INVALID_DOCUMENT:           "invalid-document",
    // The document is not marked `schemaVersion: "ethicapp-design/v2"`, such
    // as a v1 design.
    UNSUPPORTED_SCHEMA_VERSION: "unsupported-schema-version",
});

export const INVALID_DESIGN_DOCUMENT_CODE = "INVALID_DESIGN_DOCUMENT";

function isPlainObject(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
}

function keyOf(value) {
    return typeof value?.key === "string" ? value.key : null;
}

function isIndex(segment) {
    return /^(?:0|[1-9][0-9]*)$/u.test(segment ?? "");
}

/**
 * The error with the keys of the phase and the item its path lies in.
 * Paths hold no escaped segments under `/phases/<n>/items/<m>`, so splitting
 * on "/" is enough to find them.
 */
function withLocationKeys(document, error) {
    const [, root, phaseIndex, items, itemIndex] = error.path.split("/");
    if (root !== "phases" || !isIndex(phaseIndex) || !Array.isArray(document?.phases)) {
        return error;
    }
    const phase = document.phases[Number(phaseIndex)];
    const located = { ...error, phaseKey: keyOf(phase) };
    if (items === "items" && isIndex(itemIndex) && Array.isArray(phase?.items)) {
        located.itemKey = keyOf(phase.items[Number(itemIndex)]);
    }
    return located;
}

// The registry writes item paths as dot-separated segments; no property
// name of the item schemas holds a dot.
function itemErrorPointer(dotPath, phaseIndex, itemIndex) {
    const segments = dotPath === "" ? [] : dotPath.split(".");
    return pointer(["phases", phaseIndex, "items", itemIndex, ...segments]);
}

function documentErrors(document) {
    if (!isPlainObject(document)) {
        return [{ code: DOCUMENT_ERROR_CODES.INVALID_DOCUMENT, path: "" }];
    }
    if (document.schemaVersion !== DESIGN_V2_SCHEMA_VERSION) {
        return [{
            code:     DOCUMENT_ERROR_CODES.UNSUPPORTED_SCHEMA_VERSION,
            path:     "/schemaVersion",
            expected: DESIGN_V2_SCHEMA_VERSION,
        }];
    }
    return [];
}

/**
 * Validates a design document as a save receives it.
 * @param {unknown} document
 * @param {{ registry?: { validateItemDefinition: Function, isAvailable: Function,
 *   maxItemsPerPhase: Function } }} [options]
 *   `registry` is the item type registry (default: the one over
 *   `canonical-schemas/items/`).
 * @returns {{ shapeErrors: Array<object>, completenessErrors: Array<object> }}
 *   No completeness errors are computed while there are shape errors.
 */
export function validateDesign(document, { registry = getItemTypeRegistry() } = {}) {
    const result = (shapeErrors, completenessErrors = []) => ({
        shapeErrors:        shapeErrors.map(error => withLocationKeys(document, error)),
        completenessErrors: completenessErrors.map(error => withLocationKeys(document, error)),
    });

    const versionErrors = documentErrors(document);
    if (versionErrors.length > 0) {
        return result(versionErrors);
    }

    // Each item is checked once: its completeness errors are kept from the
    // shape check, for use once the whole design has the right shape.
    const itemResults = new Map();
    const schemaErrors = validateDesignV2Shape(document, {
        validateItem: item => {
            const itemResult = registry.validateItemDefinition(item);
            itemResults.set(item, itemResult);
            return itemResult;
        },
    });
    if (schemaErrors.length > 0) {
        return result(schemaErrors);
    }
    const keyErrors = keyRuleErrors(document);
    if (keyErrors.length > 0) {
        return result(keyErrors);
    }

    const itemErrors = document.phases.flatMap((phase, phaseIndex) => phase.items
        .flatMap((item, itemIndex) => itemResults.get(item).completenessErrors
            .map(error => ({
                ...error,
                path: itemErrorPointer(error.path, phaseIndex, itemIndex),
            }))));
    return result([], [
        ...designCompletenessErrors(document, {
            isAvailable:      type => registry.isAvailable(type),
            maxItemsPerPhase: type => registry.maxItemsPerPhase(type),
        }),
        ...itemErrors,
    ]);
}

/**
 * The completeness to store with a design document (`designs.complete` and
 * `designs.completeness_errors`, V54): both null when the document has shape
 * errors, such as a v1 document that the cutover has not converted yet.
 * @param {unknown} document
 * @param {object} [options] as for validateDesign
 * @returns {{ complete: boolean|null, completenessErrors: Array<object>|null }}
 */
export function designCompleteness(document, options) {
    return completenessOfValidation(validateDesign(document, options));
}

/**
 * The completeness a validation stores with its document, as
 * designCompleteness() gives it: what a save writes to `designs.complete` and
 * `designs.completeness_errors`, and so what GET /designs/:id then answers.
 * @param {{ shapeErrors: Array<object>, completenessErrors: Array<object> }} validation
 *   from validateDesign
 * @returns {{ complete: boolean|null, completenessErrors: Array<object>|null }}
 */
export function completenessOfValidation({ shapeErrors, completenessErrors }) {
    if (shapeErrors.length > 0) {
        return { complete: null, completenessErrors: null };
    }
    return { complete: completenessErrors.length === 0, completenessErrors };
}

/**
 * The 400 answer of a save that receives a design with shape errors.
 * @param {Array<object>} shapeErrors from validateDesign
 * @returns {{ status: number, body: object }}
 */
export function invalidDesignDocumentRefusal(shapeErrors) {
    return {
        status: 400,
        body:   {
            status:  "err",
            code:    INVALID_DESIGN_DOCUMENT_CODE,
            message: "The design is not a valid ethicapp-design/v2 document.",
            errors:  shapeErrors,
        },
    };
}
