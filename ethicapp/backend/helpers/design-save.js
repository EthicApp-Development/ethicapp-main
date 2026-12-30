/**
 * Saving the content of an existing design, as `PATCH /designs/:id` does
 * (controllers/designs.js), shared with the carry of an activity's correction
 * to its library design (helpers/design-correction-carry.js, epic #1414
 * decision 4, #1420), so that both saves follow one path:
 *
 * 1. the document is validated (helpers/design-validation.js): shape errors
 *    refuse the save before anything is read, and its completeness is stored
 *    with it (#1325);
 * 2. the design must be the user's (designUpdateRefusal(), the same 404 as a
 *    missing one, #929);
 * 3. the case must be one the user may pick, the stored one kept without a
 *    check (checkDesignCase(), #924);
 * 4. the services' configurations are validated against their descriptors
 *    (#731), and the case inputs they require must be ready (#1220);
 * 5. a public design needs a public case with a license;
 * 6. saveDesignContent() writes it, unless the design has activities and its
 *    case or language would change (helpers/design-update.js), and raises
 *    its content revision when the document changes (V60, #1434); a carry
 *    passes `carry`, and the write happens only while the activity's
 *    revision is still the design's (`design-changed` otherwise); an
 *    editor's save may pass `expectedContentRevision`, and the write happens
 *    only while it is the design's revision (409 DESIGN_CHANGED otherwise,
 *    #1438);
 * 7. the caller's `afterSave` runs (the route replaces the tags), and the
 *    design analyses are scheduled in the background (#848), as on any save.
 *
 * Every refusal is `{ status, body }`, the answer the route sends as it is.
 */
import * as config from "../config/database.config.js";
import * as rpg2 from "../db/rest-pg-2.js";
import { checkDesignCase } from "./design-case-association.js";
import { scheduleDesignAnalyses } from "./design-analyses-lifecycle-helper.js";
import { DESIGN_HOOK_TRIGGERS } from "./design-analysis-hooks.js";
import {
    completenessOfValidation,
    invalidDesignDocumentRefusal,
    validateDesign,
} from "./design-validation.js";
import {
    designCaseLockedRefusal,
    designChangedRefusal,
    designNotFoundRefusal,
    designUpdateRefusal,
    saveDesignContent,
} from "./design-update.js";
import externalServicesRegistry from "../services/external-services.service.js";
import {
    checkCaseInputsWithRegistry,
    missingCaseInputsResponse,
} from "../services/case-input-validation.service.js";
import {
    designEnabledServiceIds,
    invalidConfigurationResponse,
    validateDesignServiceConfigurations,
} from "../services/service-configuration-validation.service.js";
import {
    DEFAULT_LANGUAGE_CODE,
    DESIGN_DEFAULT_LICENSE,
    PRIVATE_VISIBILITY,
    PUBLIC_VISIBILITY,
    isPublicVisibility,
    normalizeLanguageCode,
    normalizeLicenseCode,
    normalizeVisibility,
} from "./sharing-policy-helper.js";

// $1 design id. The row a save starts from.
export const DESIGN_FOR_UPDATE_SQL = `
                SELECT id, creator, design, visibility, license_code,
                       attribution_text, language_code, case_id
                FROM designs
                WHERE id = $1
            `;

// $1 case id. The case a public design points at.
const PUBLIC_DESIGN_CASE_SQL = `
                    SELECT id, visibility, license_code
                    FROM ethical_cases
                    WHERE id = $1;
                `;

function parseStoredDesign(value) {
    if (typeof value !== "string") {
        return value ?? null;
    }
    try {
        return JSON.parse(value);
    } catch {
        return null;
    }
}

/**
 * Validates the design's external service configurations against the
 * services' capability descriptors (#731). Problems already present in
 * `storedDesign` come back as warnings, and so do enabled services that the
 * current AI service policy version does not allow (`not_allowed`, #815): the
 * design keeps them, they just will not run.
 *
 * @param {Object} design
 * @param {Object|null} [storedDesign]
 */
export async function validateServiceConfigurations(design, storedDesign = null) {
    await externalServicesRegistry.initialize();
    const enabledServiceIds = designEnabledServiceIds(design);
    const policyVersion = enabledServiceIds.length > 0
        ? await externalServicesRegistry.getCurrentPolicyVersion()
        : null;

    return validateDesignServiceConfigurations({
        design,
        storedDesign,
        usableServiceIds: await externalServicesRegistry.usableServiceIds(
            enabledServiceIds,
            { policyVersion }
        ),
        getInstanceConfiguration: (serviceId, locale) => externalServicesRegistry
            .getServiceInstanceConfiguration(serviceId, locale, { policyVersion }),
    });
}

/**
 * The case inputs the design's services require under their stored
 * configurations, and which of them the case's analyses do not provide
 * (#1220), under the current AI service policy version. Run after
 * validateServiceConfigurations(), which initializes the registry.
 *
 * @param {Object} design
 * @param {number|null} caseId
 */
export async function checkDesignCaseInputs(design, caseId) {
    return checkCaseInputsWithRegistry({
        design,
        caseId,
        registry: externalServicesRegistry,
    });
}

/**
 * Validates a design document for a save: the validation, and the refusal to
 * send when it has shape errors, before anything is read or written.
 *
 * @param {unknown} document
 * @returns {{ validation: { shapeErrors: Object[], completenessErrors: Object[] },
 *     refusal: { status: number, body: Object }|null }}
 */
export function validateDesignForSave(document) {
    const validation = validateDesign(document);
    return {
        validation,
        refusal: validation.shapeErrors.length > 0
            ? invalidDesignDocumentRefusal(validation.shapeErrors)
            : null,
    };
}

/**
 * Saves the content of design `designId` for `userId`, steps 2 to 7 of the
 * module's comment; validateDesignForSave() is step 1.
 *
 * @param {Object} request
 * @param {number} request.designId
 * @param {number} request.userId
 * @param {Object} request.document - The document to store, exactly as given.
 * @param {{ shapeErrors: Object[], completenessErrors: Object[] }} request.validation -
 *     From validateDesignForSave(), without shape errors.
 * @param {unknown} [request.requestedCaseId] - The case to store, as a request
 *     sends it; undefined keeps the stored case.
 * @param {string} [request.visibility] - Undefined keeps the stored one, and
 *     so do the license, attribution and language below.
 * @param {string} [request.licenseCode]
 * @param {string|null} [request.attributionText]
 * @param {string} [request.languageCode]
 * @param {string|null} [request.locale] - For the messages of a refusal.
 * @param {() => Promise<void>} [request.afterSave] - Runs once the design is
 *     saved, before the analyses are scheduled.
 * @param {number} [request.expectedContentRevision] - The content revision
 *     the document was edited from (#1438): a save of a design whose revision
 *     is another is refused with 409 DESIGN_CHANGED, nothing written.
 *     Undefined saves whatever the design holds.
 * @param {{ sessionId: number, expectedRevision: number }} [request.carry] -
 *     For the carry of an activity's correction (#1434), as
 *     saveDesignContent() takes it. The route never passes it.
 * @param {Object} [dependencies]
 * @param {Function} [dependencies.save] - saveDesignContent().
 * @param {Function} [dependencies.scheduleAnalyses] - scheduleDesignAnalyses().
 * @returns {Promise<{ saved: true, warnings: Object[], caseInputs: Object[],
 *     contentRevision: number|null, complete: boolean,
 *     completenessErrors: Object[] }
 *     | { saved: false, refusal: { status: number, body: Object } }
 *     | { saved: false, reason: "design-changed" }>} The last only for a
 *     carry, with nothing written.
 */
export async function updateDesign({
    designId,
    userId,
    document,
    validation,
    requestedCaseId,
    visibility,
    licenseCode,
    attributionText,
    languageCode,
    locale = null,
    afterSave = async () => {},
    expectedContentRevision = undefined,
    carry = undefined,
}, {
    save = saveDesignContent,
    scheduleAnalyses = scheduleDesignAnalyses,
} = {}) {
    const refused = refusal => ({ saved: false, refusal });
    // What the save stores, and so what GET /designs/:id answers after it.
    const completeness = completenessOfValidation(validation);

    // Fetch the design and check permissions
    const existingDesign = await rpg2.singleSQL({
        dbcon:     config.dbconnString,
        sql:       DESIGN_FOR_UPDATE_SQL,
        sqlParams: [rpg2.param("plain", designId)],
    });

    // A launched design is saved like any other (#1368, epic #1364,
    // decision D): its activities run their snapshots.
    const ownership = designUpdateRefusal(existingDesign, userId);
    if (ownership) {
        return refused(ownership);
    }

    // A new case must be one the teacher may pick; the design's current case
    // is kept (#924).
    const storedCaseId = existingDesign.case_id ?? null;
    const caseCheck = await checkDesignCase({
        requestedCaseId: requestedCaseId === undefined ? storedCaseId : requestedCaseId,
        storedCaseId,
        userId,
        designId,
    });
    if (caseCheck.refusal) {
        return refused(caseCheck.refusal);
    }
    const { caseId } = caseCheck;

    const configurationCheck = await validateServiceConfigurations(
        document,
        parseStoredDesign(existingDesign.design)
    );
    if (configurationCheck.errors.length > 0) {
        return refused(invalidConfigurationResponse(configurationCheck));
    }
    // A required case input whose analysis is not ready refuses the save,
    // also when the save changes the design's case (#1220).
    const caseInputCheck = await checkDesignCaseInputs(document, caseId);
    if (caseInputCheck.missing.length > 0) {
        return refused(missingCaseInputsResponse(caseInputCheck, configurationCheck.warnings));
    }

    const nextVisibility = normalizeVisibility(visibility,
        existingDesign.visibility || PRIVATE_VISIBILITY);
    if (nextVisibility === PUBLIC_VISIBILITY && caseId) {
        const associatedCase = await rpg2.singleSQL({
            dbcon:     config.dbconnString,
            sql:       PUBLIC_DESIGN_CASE_SQL,
            sqlParams: [rpg2.param("plain", caseId)],
        });

        if (!associatedCase || !associatedCase.license_code) {
            return refused({
                status: 400,
                body:   {
                    status:  "err",
                    message: "A public design needs an associated case with a license.",
                },
            });
        }

        if (!isPublicVisibility(associatedCase.visibility)) {
            return refused({
                status: 409,
                body:   {
                    status:  "err",
                    message: "The associated case must be public before publishing this design.",
                    code:    "CASE_VISIBILITY_REQUIRED",
                },
            });
        }
    }

    // Update the design. A design with activities keeps its case and
    // language: activities read them from the design's row (review of wave
    // 2, epic #1364); the check runs in the save's transaction. Not found
    // means it was deleted in the meantime.
    const saved = await save({
        designId,
        document,
        caseId,
        visibility:  nextVisibility,
        isPublic:    isPublicVisibility(nextVisibility),
        licenseCode: normalizeLicenseCode(licenseCode,
            existingDesign.license_code || DESIGN_DEFAULT_LICENSE),
        attributionText: attributionText ?? existingDesign.attribution_text ?? null,
        languageCode:    normalizeLanguageCode(languageCode,
            existingDesign.language_code || DEFAULT_LANGUAGE_CODE),
        complete:           completeness.complete,
        completenessErrors: completeness.completenessErrors,
        ...(expectedContentRevision !== undefined ? { expectedContentRevision } : {}),
        ...(carry ? { carry } : {}),
    });
    if (saved.reason === "design-changed") {
        return carry
            ? { saved: false, reason: "design-changed" }
            : refused(designChangedRefusal(locale, saved.contentRevision));
    }
    if (saved.reason === "case-locked") {
        return refused(designCaseLockedRefusal(locale));
    }
    if (!saved.saved) {
        return refused(designNotFoundRefusal());
    }
    await afterSave();

    // Design analyses run in the background, after the answer (#848).
    scheduleAnalyses(designId, {
        trigger: DESIGN_HOOK_TRIGGERS.UPDATED,
        userId,
    });
    return {
        saved:           true,
        warnings:        configurationCheck.warnings,
        caseInputs:      caseInputCheck.inputs,
        contentRevision: saved.contentRevision ?? null,
        ...completeness,
    };
}
