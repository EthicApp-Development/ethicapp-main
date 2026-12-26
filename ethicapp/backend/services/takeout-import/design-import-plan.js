import { validateDesign } from "../../helpers/design-validation.js";
import { upgradeDesignV1ToV2 } from "../design-upgrade/upgrade-design-v1-to-v2.js";
import { DESIGN_IMPORT_REASONS as REASONS, summaryFindings } from "./import-summary.js";

/**
 * The pure parts of the design import (#1464, epic #1460): the document a
 * package design is stored as, the case it should be linked to, and the AI
 * services it enables that this installation does not register.
 */

/** The formats of a package's design documents (package-documents.js). */
export const DESIGN_DOCUMENT_FORMATS = Object.freeze({
    V2: "ethicapp-design/v2",
    V1: "ethicapp-v1",
});

/** The finding of a v1 document whose conversion threw, as the export names it. */
export const UPGRADE_FAILED_CODE = "upgrade-failed";

/**
 * The ethicapp-design/v2 document to store for a package design, with its
 * completeness, or why it cannot be imported.
 *
 * - An ethicapp-v1 document (a v1 package) is converted with
 *   upgradeDesignV1ToV2, and its warnings are kept by code and path. A
 *   document the conversion refuses, or whose conversion has shape errors,
 *   fails with `upgrade-failed`.
 * - An ethicapp-design/v2 document (a v2 package) is stored as the package
 *   holds it. When the source stored it as v1 and converted it for the
 *   package, the manifest's `upgradeWarnings` are kept.
 * - Either is validated with this installation's design validation
 *   (helpers/design-validation.js): shape errors leave the design out
 *   (`upgrade-failed` for a converted v1 document, `document-invalid` for a
 *   v2 one); completeness errors are those of the document stored, as the
 *   design save routes compute them.
 *
 * @param {{ documentFormat: string, document: unknown, manifestResult?: object }} packageDesign
 *     A design of readTakeoutPackage()'s `designs`.
 * @param {Object} [options]
 * @param {() => string} [options.newKey] - Keys of a converted v1 document.
 * @param {Function} [options.validate] - validateDesign, or a fake.
 * @param {Function} [options.upgrade] - upgradeDesignV1ToV2, or a fake.
 * @returns {{ document: object, upgradeWarnings: Array<{ code: string, path: string }>,
 *     completenessErrors: Array<object> }
 *   | { failure: string, documentErrors: Array<{ code: string, path: string }> }}
 *   `completenessErrors` are validateDesign's, as `designs.completeness_errors`
 *   stores them.
 */
export function prepareDesignDocument(packageDesign, {
    newKey,
    validate = validateDesign,
    upgrade = upgradeDesignV1ToV2,
} = {}) {
    const { documentFormat, document, manifestResult } = packageDesign;
    const failed = (failure, errors) => ({ failure, documentErrors: summaryFindings(errors) });

    function validated(v2Document, warnings, failure) {
        const { shapeErrors, completenessErrors } = validate(v2Document);
        if (shapeErrors.length > 0) {
            return failed(failure, shapeErrors);
        }
        return {
            document:        v2Document,
            upgradeWarnings: summaryFindings(warnings),
            completenessErrors,
        };
    }

    if (documentFormat === DESIGN_DOCUMENT_FORMATS.V1) {
        let upgraded;
        try {
            upgraded = upgrade(document, newKey ? { newKey } : {});
        } catch {
            return failed(REASONS.UPGRADE_FAILED, [{ code: UPGRADE_FAILED_CODE, path: "" }]);
        }
        if (upgraded.document === null || upgraded.errors.length > 0) {
            return failed(REASONS.UPGRADE_FAILED, upgraded.errors);
        }
        return validated(upgraded.document, upgraded.warnings, REASONS.UPGRADE_FAILED);
    }

    const exportWarnings = manifestResult?.storedFormat === DESIGN_DOCUMENT_FORMATS.V1
        ? manifestResult.upgradeWarnings
        : [];
    return validated(structuredClone(document), exportWarnings, REASONS.DOCUMENT_INVALID);
}

/**
 * The AI service ids a v2 document enables, each once, in phase order. They
 * are kept as they are (#1413, #1458: the editor shows an id this
 * installation does not register as unlisted).
 * @param {object} document - An ethicapp-design/v2 document.
 * @returns {string[]}
 */
export function enabledServiceIds(document) {
    const ids = (Array.isArray(document?.phases) ? document.phases : [])
        .flatMap(phase => phase?.externalServices?.enabledServiceIds ?? []);
    return [...new Set(ids.filter(id => typeof id === "string"))];
}

/**
 * The ids a document enables that this installation does not register.
 * @param {object} document
 * @param {Set<string>} registeredIds - registry.listServices()'s ids.
 * @returns {string[]}
 */
export function unregisteredServiceIds(document, registeredIds) {
    return enabledServiceIds(document).filter(id => !registeredIds.has(id));
}

/**
 * The case a design envelope names, as the import links it (both envelope
 * versions have the same `case`):
 * - null when the design has no case;
 * - an included case (the teacher's own, carried by the package), titled
 *   from its case envelope;
 * - a referenced case (another teacher's, `included: false`), with the title
 *   the reference carries.
 * @param {object} envelope - A design envelope.
 * @param {Map<string, object>} packageCases - The package's cases by UUID.
 * @returns {{ caseUuid: string, included: boolean, title: string }|null}
 */
export function designCaseReference(envelope, packageCases) {
    const reference = envelope?.case;
    if (!reference) {
        return null;
    }
    const caseUuid = String(reference.caseUuid).toLowerCase();
    if (reference.included === true) {
        const title = packageCases.get(caseUuid)?.envelope?.title;
        return { caseUuid, included: true, title: typeof title === "string" ? title : "" };
    }
    return {
        caseUuid,
        included: false,
        title:    typeof reference.title === "string" ? reference.title : "",
    };
}

/**
 * The title a design is listed under in the summary: the envelope's, or
 * else the title of the document stored (a v1 envelope may have none).
 */
export function designTitle(envelope, document) {
    if (typeof envelope?.title === "string") {
        return envelope.title;
    }
    return typeof document?.title === "string" ? document.title : "";
}
