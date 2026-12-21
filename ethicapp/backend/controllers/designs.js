"use strict";

import express from "express";
import * as config from "../config/database.config.js";
import * as rpg2 from "../db/rest-pg-2.js";
import { requireLaunchableDesign } from "../helpers/activity-owner-helper.js";
import { checkDesignServicesBeforeLaunch } from "../helpers/ai-service-launch-notice.js";
import { requireRole } from "../helpers/auth-helper.js";
import { buildDesignCopyDocument } from "../helpers/design-copy.js";
import { withoutRowDerivedFields } from "../helpers/design-document.js";
import {
    caseVideosJsonSql,
    normalizeCaseVideoSummaries,
} from "../helpers/case-videos.js";
import {
    caseDocumentsJsonSql,
    normalizeCaseDocumentSummaries,
} from "../helpers/case-documents.js";
import { copyReadyCaseAnalyses } from "../helpers/case-analyses-helper.js";
import {
    buildCaseCopyInsert,
    CASE_COPY_SOURCE_COLUMNS_SQL,
    copyCasePdfIfPresent,
    copyCaseRelatedRows,
} from "../helpers/case-copy.js";
import { requestCaseCopyAnalyses } from "../helpers/case-lifecycle-helper.js";
import { copyReadyDesignAnalyses } from "../helpers/design-analyses-helper.js";
import { checkDesignCase } from "../helpers/design-case-association.js";
import { isCaseCopyableBy, isListedDesignImportableBy } from "../helpers/design-import.js";
import { designCreatedAt, designUsesAiServices } from "../helpers/design-list-fields.js";
import {
    designCompleteness,
    invalidDesignDocumentRefusal,
    validateDesign,
} from "../helpers/design-validation.js";
import { scheduleDesignAnalyses } from "../helpers/design-analyses-lifecycle-helper.js";
import { DESIGN_HOOK_TRIGGERS } from "../helpers/design-analysis-hooks.js";
import {
    designLockedRefusal,
    designUpdateRefusal,
    UPDATE_UNLOCKED_DESIGN_SQL,
} from "../helpers/design-update.js";
import { ensureCasePdfRenderJob } from "../helpers/pdf-render-jobs-helper.js";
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
    CASE_DEFAULT_LICENSE,
    DEFAULT_LANGUAGE_CODE,
    DESIGN_DEFAULT_LICENSE,
    PRIVATE_VISIBILITY,
    PUBLIC_VISIBILITY,
    buildAttributionText,
    buildLocalizedCopyTitle,
    getDesignAuthorName,
    getDesignTitle,
    isPublicVisibility,
    normalizeLicenseCode,
    normalizeLanguageCode,
    normalizeVisibility,
} from "../helpers/sharing-policy-helper.js";

const router = express.Router();
// What a case copied with a design requests once it is committed: its render
// (#1088) and the analyses it did not inherit (#1038). Tests replace them with
// fakes.
export const designCaseCopyServices = {
    ensureRenderJob:     ensureCasePdfRenderJob,
    requestCopyAnalyses: requestCaseCopyAnalyses,
};
const MAX_SEMANTIC_TAGS = 5;
const DESIGN_IN_USE_CODE = "DESIGN_IN_USE";

function sameId(left, right) {
    return Number(left) === Number(right);
}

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

// Validates the design's external service configurations against the services'
// capability descriptors (#731). Problems already present in `storedDesign`
// come back as warnings, and so do enabled services that the current AI
// service policy version does not allow (`not_allowed`, #815): the design keeps
// them, they just will not run.
async function validateServiceConfigurations(design, storedDesign = null) {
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

// The case inputs the design's services require under their stored
// configurations, and which of them the case's analyses do not provide
// (#1220), under the current AI service policy version. Run after
// validateServiceConfigurations(), which initializes the registry.
async function checkDesignCaseInputs(design, caseId) {
    return checkCaseInputsWithRegistry({
        design,
        caseId,
        registry: externalServicesRegistry,
    });
}

function parseTagIds(value) {
    if (!value) {
        return [];
    }

    const parsed = Array.isArray(value) ? value : [];
    return Array.from(new Set(parsed.map(tagId => Number(tagId)).filter(Number.isSafeInteger)));
}

function areTagIdsValid(tagIds) {
    return tagIds.length <= MAX_SEMANTIC_TAGS;
}

async function replaceDesignTags(designId, tagIds, assignedBy, client = null) {
    const db = client ? null : await rpg2.getDBInstance(config.dbconnString);
    const localClient = client || await db.connect();

    try {
        if (!client) {
            await localClient.query("BEGIN");
        }

        await localClient.query("DELETE FROM designs_tags WHERE design_id = $1;", [designId]);
        for (const tagId of tagIds) {
            await localClient.query(`
                INSERT INTO designs_tags (design_id, tag_id, assigned_by)
                VALUES ($1, $2, $3)
                ON CONFLICT (design_id, tag_id) DO UPDATE
                SET assigned_by = EXCLUDED.assigned_by;
            `, [designId, tagId, assignedBy]);
        }

        if (!client) {
            await localClient.query("COMMIT");
        }
    } catch (error) {
        if (!client) {
            await localClient.query("ROLLBACK");
        }
        throw error;
    } finally {
        if (!client) {
            localClient.release();
        }
    }
}

router.get("/licenses", async (req, res) => {
    if (!requireRole(req, res, ["P", "A"])) {
        return;
    }

    try {
        const licenses = await rpg2.execSQL({
            dbcon: config.dbconnString,
            sql: `
                SELECT code, name, url, allows_derivatives, requires_attribution,
                       share_alike, non_commercial
                FROM licenses
                ORDER BY code;
            `,
        });

        return res.status(200).json({ status: "ok", result: licenses });
    } catch (error) {
        console.error("Error loading licenses:", error);
        return res.status(500).json({ status: "err", message: "Failed to load licenses." });
    }
});

router.get("/languages", async (req, res) => {
    if (!requireRole(req, res, ["P", "A"])) {
        return;
    }

    try {
        const languages = await rpg2.execSQL({
            dbcon: config.dbconnString,
            sql: `
                SELECT code, name, native_name, sort_order
                FROM languages
                ORDER BY sort_order, native_name;
            `,
        });

        return res.status(200).json({ status: "ok", result: languages });
    } catch (error) {
        console.error("Error loading languages:", error);
        return res.status(500).json({ status: "err", message: "Failed to load languages." });
    }
});

function normalizeDesignRow(row) {
    const creatorName = getDesignAuthorName(row, row.design);
    const visibility = normalizeVisibility(row.visibility, row.public ? PUBLIC_VISIBILITY : PRIVATE_VISIBILITY);
    const design = {
        ...row.design,
        id: row.id,
        public: isPublicVisibility(visibility),
        visibility,
        locked: row.locked,
        archived: row.archived === true,
        licenseCode: row.license_code || DESIGN_DEFAULT_LICENSE,
        languageCode: row.language_code || DEFAULT_LANGUAGE_CODE,
        attributionText: row.attribution_text,
        originalDesignId: row.original_design_id,
        importedFromDesignId: row.imported_from_design_id,
        sourceDesignTitle: row.source_design_title,
        sourceDesignAuthor: row.source_design_author,
        sourceDesignLicenseCode: row.source_design_license_code,
        isEditableCopy: row.is_editable_copy !== false,
        caseId: row.case_id,
        tags: Array.isArray(row.tags) ? row.tags : [],
        associatedCase: row.case_id ? {
            id: row.case_id,
            title: row.case_title,
            authorFirstname: row.case_author_firstname,
            authorLastname: row.case_author_lastname,
            authorEmail: row.case_author_email,
            visibility: row.case_visibility || PRIVATE_VISIBILITY,
            licenseCode: row.case_license_code || CASE_DEFAULT_LICENSE,
            languageCode: row.case_language_code || DEFAULT_LANGUAGE_CODE,
            archived: row.case_archived === true,
            attributionText: row.case_attribution_text,
            originalCaseId: row.case_original_case_id,
            importedFromCaseId: row.case_imported_from_case_id,
            sourceCaseTitle: row.case_source_case_title,
            sourceCaseAuthor: row.case_source_case_author,
            sourceCaseLicenseCode: row.case_source_case_license_code,
            isEditableCopy: row.case_is_editable_copy !== false,
            rightsStatus: row.case_rights_status,
            licenseNotes: row.case_license_notes,
            permissionStatement: row.case_permission_statement,
            commercialSource: row.case_commercial_source,
        } : null,
        userOwned: row.user_owned,

        // For the launch wizard's list (#967).
        createdAt:      designCreatedAt(row.created_at),
        usesAiServices: designUsesAiServices(row.design),

        // The design's stable UUID (#1297), which the takeout export uses.
        uuid: row.design_uuid,

        // The stored completeness (#1325): null until the design is saved
        // as a v2 document.
        complete: row.complete ?? null,
    };

    if (!row.user_owned && creatorName) {
        // An anonymized creator's address names no one, so none is shown.
        const email = row.creator_anonymized === true
            ? design.metainfo?.email
            : row.creator_email || design.metainfo?.email;
        design.metainfo = {
            ...(design.metainfo || {}),
            authorName: creatorName,
            email,
        };
        if (!email) {
            delete design.metainfo.email;
        }
    }

    return design;
}

async function getUniqueDesignCopyTitle(client, userId, baseTitle, languageCode) {
    for (let copyIndex = 0; copyIndex < 1000; copyIndex += 1) {
        const candidateTitle = buildLocalizedCopyTitle(baseTitle, languageCode, copyIndex);
        const existingResult = await client.query(`
            SELECT id
            FROM designs
            WHERE creator = $1
              AND COALESCE(design #>> '{metainfo,title}', design ->> 'title') = $2
            LIMIT 1;
        `, [userId, candidateTitle]);

        if (!existingResult.rows[0]) {
            return candidateTitle;
        }
    }

    return buildLocalizedCopyTitle(baseTitle, languageCode, Date.now());
}

// The helpers' query signature over a transaction's client.
function transactionQuery(client) {
    return ({ sql, sqlParams }) => client.query(sql, sqlParams).then(({ rows }) => rows);
}

/**
 * Gives the teacher a copy of a case, inside the caller's transaction. A copy
 * the teacher already has of the case (or of its original) is reused. Returns
 * null when the teacher may not copy the case, and otherwise
 * `{ caseId, copy }`: `copy` is
 * `{ sourceCaseId, copiedCase }` when a new copy was made, which holds the
 * source's ready analyses (#1038), and null when an existing one is reused.
 */
async function copyCaseForUser(client, sourceCaseId, userId, visibility = PRIVATE_VISIBILITY) {
    if (!sourceCaseId) {
        return null;
    }

    const sourceResult = await client.query(`
        SELECT ${CASE_COPY_SOURCE_COLUMNS_SQL}, archived
        FROM ethical_cases
        WHERE id = $1
          AND (
            creator = $2
            OR visibility = 'public'
            OR EXISTS (
                SELECT 1
                FROM designs d
                WHERE d.case_id = ethical_cases.id
                  AND (d.creator = $2 OR d.visibility = 'public')
            )
          )
        LIMIT 1;
    `, [sourceCaseId, userId]);
    const sourceCase = sourceResult.rows[0];
    // GET /designs flags `importable` with this same rule (#974).
    if (!isCaseCopyableBy(sourceCase, userId)) {
        return null;
    }

    const rootCaseId = sourceCase.original_case_id || sourceCase.id;
    const existingResult = await client.query(`
        SELECT id
        FROM ethical_cases
        WHERE creator = $1
          AND (id = $2 OR original_case_id = $3)
        ORDER BY CASE WHEN id = $2 THEN 0 ELSE 1 END, id DESC
        LIMIT 1;
    `, [userId, sourceCase.id, rootCaseId]);
    if (existingResult.rows[0]?.id) {
        return { caseId: existingResult.rows[0].id, copy: null };
    }

    const nextIdResult = await client.query("SELECT nextval(pg_get_serial_sequence('ethical_cases', 'id')) AS id;");
    const caseId = Number(nextIdResult.rows[0].id);
    const destinationPdfPath = `/uploads/cases/${caseId}/case.pdf`;
    const pdfCopied = await copyCasePdfIfPresent(sourceCase.pdf_path, destinationPdfPath);
    // The copy keeps the source's license and rights details, as an import
    // from Casos does (#1085).
    const caseInsert = buildCaseCopyInsert({
        caseId,
        sourceCase,
        title:   sourceCase.title,
        pdfPath: pdfCopied ? destinationPdfPath : sourceCase.pdf_path,
        creator: userId,
        visibility,
    });
    const inserted = await client.query(caseInsert.sql, caseInsert.params);

    await copyCaseRelatedRows(client, {
        sourceCaseId: sourceCase.id,
        targetCaseId: caseId,
        assignedBy:   userId,
    });
    // The copy keeps the source's ready analyses (#1038).
    await copyReadyCaseAnalyses(
        { sourceCaseId: sourceCase.id, targetCaseId: caseId },
        transactionQuery(client)
    );

    const copiedCase = inserted.rows[0];
    return { caseId: copiedCase.id, copy: { sourceCaseId: sourceCase.id, copiedCase } };
}

// The designs a teacher may read: their own and the public ones, with the
// teacher's id as $2. GET /designs/:id and GET /designs/:id/valid share it, so
// a design the teacher may not read is answered as if it did not exist (#929).
const READABLE_DESIGN_CONDITION = "(creator = $2 OR visibility = 'public')";

// The answer for a missing design, also given for a design the caller may not
// see or act on, so it does not reveal that the design exists (#929).
function designNotFoundResponse(res) {
    return res.status(404).json({ status: "err", message: "Design not found" });
}

// The answer for deleting a design an activity uses (#963).
function designInUseResponse(res) {
    return res.status(409).json({
        status:  "err",
        code:    DESIGN_IN_USE_CODE,
        message: "This design is used by an activity and cannot be deleted.",
    });
}

/**
 * After a case copied with a design is committed (`caseCopy` from
 * copyCaseForUser): the case is rendered when it has a PDF path and no render
 * yet, so analyses and screens get its text, and a new copy then requests the
 * case analyses it did not inherit (#1038). A reused copy that already has a
 * render gets no second one. A case imported or duplicated from Casos follows
 * the same rule (#1088), but the case routes wait for it before answering;
 * this runs in the background, after the answer, since the answer is the
 * design.
 */
function scheduleCaseCopyFollowUp(caseCopy, userId, reason) {
    const { caseId, copy } = caseCopy;
    Promise.resolve()
        .then(() => designCaseCopyServices.ensureRenderJob(caseId, { metadata: { reason } }))
        .catch(error => {
            console.error("Unable to queue PDF render job for a copied case:", { caseId, error });
            return null;
        })
        .then(renderJob => copy && designCaseCopyServices.requestCopyAnalyses({
            sourceCaseId:   copy.sourceCaseId,
            copiedCase:     copy.copiedCase,
            userId,
            pdfRenderJobId: renderJob?.pdf_render_job_id ?? null,
        }))
        .catch(error => console.error("Unable to request the analyses of a copied case:", {
            caseId,
            error,
        }));
}

// After a design copy is committed (#848): its case follows up as above, and
// the copy, a new design, requests the analyses it did not inherit
// (design-created). Both run in the background, after the answer.
function scheduleCopyFollowUp(designId, caseCopy, userId) {
    if (caseCopy) {
        scheduleCaseCopyFollowUp(caseCopy, userId, "design_copied");
    }
    scheduleDesignAnalyses(designId, { trigger: DESIGN_HOOK_TRIGGERS.CREATED, userId });
}

router.get("/designs/:id", async (req, res) => {
    if (!requireRole(req, res, "P")) {
        return;
    }

    try {
        // Extract the design ID from request parameters
        const designId = req.params.id;

        // Validate input
        if (!designId) {
            return res.status(400).json({ status: "err", message: "Design ID is required" });
        }

        // Execute the SQL query to fetch the design
        const result = await rpg2.singleSQL({
            dbcon: config.dbconnString,
            sql: `
                SELECT design, complete, completeness_errors
                FROM designs
                WHERE id = $1
                  AND ${READABLE_DESIGN_CONDITION}
            `,
            sqlParams: [
                rpg2.param("plain", designId),
                rpg2.param("plain", req.session?.uid || null),
            ],
        });

        // Check if the design was found
        if (result && result.design) {
            // The stored completeness (#1325) comes beside the document.
            return res.json({
                status:             "ok",
                result:             JSON.stringify(result.design),
                complete:           result.complete ?? null,
                completenessErrors: result.completeness_errors ?? null,
            });
        } else {
            return res.status(404).json({ status: "err", message: "Design not found" });
        }
    } catch (err) {
        console.error("Error fetching design:", err);
        return res.status(500).json({ status: "err", message: "Internal Server Error" });
    }
});

router.post("/designs", async (req, res) => {
    if (!requireRole(req, res, "P")) {
        return;
    }

    try {
        const sessionUid = req.session?.uid;
        const {
            design,
            caseId: requestedCaseId = null,
            visibility,
            licenseCode,
            license_code: licenseCodeSnake,
            attributionText,
            attribution_text: attributionTextSnake,
            languageCode,
            language_code: languageCodeSnake,
            tagIds = [],
            tag_ids: tagIdsSnake = [],
        } = req.body;

        // Validate session
        if (!sessionUid) {
            return res.status(403).json({ status: "err", message: "Forbidden: You must be logged in to create a design." });
        }

        // Validate input
        if (!design) {
            return res.status(400).json({ status: "err", message: "Invalid input: Design data is required." });
        }

        // The document to store is refused when malformed, before anything
        // is read or written; a well-formed one is saved with its
        // completeness (#1325).
        const validation = validateDesign(withoutRowDerivedFields(design));
        if (validation.shapeErrors.length > 0) {
            const invalid = invalidDesignDocumentRefusal(validation.shapeErrors);
            return res.status(invalid.status).json(invalid.body);
        }

        const parsedTagIds = parseTagIds(tagIdsSnake.length ? tagIdsSnake : tagIds);
        if (!areTagIdsValid(parsedTagIds)) {
            return res.status(400).json({ status: "err", message: "A design can have at most five semantic tags." });
        }

        // The case must be one the teacher may pick (#924).
        const caseCheck = await checkDesignCase({ requestedCaseId, userId: sessionUid });
        if (caseCheck.refusal) {
            return res.status(caseCheck.refusal.status).json(caseCheck.refusal.body);
        }
        const { caseId } = caseCheck;

        const designNoId = withoutRowDerivedFields(design);
        const configurationCheck = await validateServiceConfigurations(designNoId);
        if (configurationCheck.errors.length > 0) {
            const invalid = invalidConfigurationResponse(configurationCheck);
            return res.status(invalid.status).json(invalid.body);
        }
        // A required case input whose analysis is not ready refuses the save (#1220).
        const caseInputCheck = await checkDesignCaseInputs(designNoId, caseId);
        if (caseInputCheck.missing.length > 0) {
            const refused = missingCaseInputsResponse(caseInputCheck, configurationCheck.warnings);
            return res.status(refused.status).json(refused.body);
        }

        const nextVisibility = normalizeVisibility(visibility);
        if (nextVisibility === PUBLIC_VISIBILITY && caseId) {
            const associatedCase = await rpg2.singleSQL({
                dbcon: config.dbconnString,
                sql: `
                    SELECT id, creator, visibility, license_code
                    FROM ethical_cases
                    WHERE id = $1;
                `,
                sqlParams: [rpg2.param("plain", caseId)],
            });

            if (!associatedCase || !associatedCase.license_code) {
                return res.status(400).json({ status: "err", message: "A public design needs an associated case with a license." });
            }

            if (!isPublicVisibility(associatedCase.visibility)) {
                return res.status(409).json({
                    status:  "err",
                    message: "The associated case must be public before publishing this design.",
                    code:    "CASE_VISIBILITY_REQUIRED",
                });
            }
        }

        // Insert the new design into the database
        const result = await rpg2.singleSQL({
            dbcon: config.dbconnString,
            sql: `
                INSERT INTO designs (creator, design, case_id, visibility, public, license_code,
                                     attribution_text, language_code, complete, completeness_errors)
                VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
                RETURNING id
            `,
            sqlParams: [
                rpg2.param("plain", sessionUid), // Pass the session user ID as creator
                rpg2.param("plain", JSON.stringify(designNoId)), // Serialize the design object
                rpg2.param("plain", caseId),
                rpg2.param("plain", nextVisibility),
                rpg2.param("plain", isPublicVisibility(nextVisibility)),
                rpg2.param("plain", normalizeLicenseCode(licenseCode ?? licenseCodeSnake, DESIGN_DEFAULT_LICENSE)),
                rpg2.param("plain", attributionText ?? attributionTextSnake ?? null),
                rpg2.param("plain", normalizeLanguageCode(languageCode ?? languageCodeSnake)),
                rpg2.param("plain", validation.completenessErrors.length === 0),
                rpg2.param("plain", JSON.stringify(validation.completenessErrors)),
            ],
        });

        // Check if the design was successfully created
        if (result && result.id) {
            await replaceDesignTags(result.id, parsedTagIds, sessionUid);
            const response = res.json({
                status:     "ok",
                id:         result.id,
                warnings:   configurationCheck.warnings,
                caseInputs: caseInputCheck.inputs,
            });
            // Design analyses run in the background, after the answer (#848).
            scheduleDesignAnalyses(result.id, {
                trigger: DESIGN_HOOK_TRIGGERS.CREATED,
                userId:  sessionUid,
            });
            return response;
        } else {
            return res.status(500).json({ status: "err", message: "Failed to create design." });
        }
    } catch (err) {
        console.error("Error in POST /designs:", err);
        return res.status(500).json({ status: "err", message: "Internal Server Error" });
    }
});

router.patch("/designs/:id", async (req, res) => {
    if (!requireRole(req, res, "P")) {
        return;
    }

    try {
        const sessionUid = req.session?.uid;
        const designId = parseInt(req.params.id, 10); // Convert designId to an integer
        const {
            design,
            caseId: requestedCaseId = null,
            visibility,
            licenseCode,
            license_code: licenseCodeSnake,
            attributionText,
            attribution_text: attributionTextSnake,
            languageCode,
            language_code: languageCodeSnake,
            tagIds = [],
            tag_ids: tagIdsSnake = [],
        } = req.body;

        // Validate session
        if (!sessionUid) {
            return res.status(401).json({ status: "err", message: "Unauthorized" });
        }

        // Validate input
        if (!designId || !design) {
            return res.status(400).json({ status: "err", message: "Invalid input" });
        }

        // The document to store is refused when malformed, before anything
        // is read or written; a well-formed one is saved with its
        // completeness (#1325).
        const validation = validateDesign(withoutRowDerivedFields(design));
        if (validation.shapeErrors.length > 0) {
            const invalid = invalidDesignDocumentRefusal(validation.shapeErrors);
            return res.status(invalid.status).json(invalid.body);
        }

        const parsedTagIds = parseTagIds(tagIdsSnake.length ? tagIdsSnake : tagIds);
        if (!areTagIdsValid(parsedTagIds)) {
            return res.status(400).json({ status: "err", message: "A design can have at most five semantic tags." });
        }

        // Fetch the design and check permissions
        const existingDesign = await rpg2.singleSQL({
            dbcon: config.dbconnString,
            sql: `
                SELECT id, creator, locked, design, visibility, license_code,
                       attribution_text, language_code, case_id
                FROM designs
                WHERE id = $1
            `,
            sqlParams: [rpg2.param("plain", designId)],
        });

        const refusal = designUpdateRefusal(existingDesign, sessionUid);
        if (refusal) {
            return res.status(refusal.status).json(refusal.body);
        }

        // A new case must be one the teacher may pick; the design's current
        // case is kept (#924).
        const caseCheck = await checkDesignCase({
            requestedCaseId,
            storedCaseId: existingDesign.case_id ?? null,
            userId:       sessionUid,
            designId,
        });
        if (caseCheck.refusal) {
            return res.status(caseCheck.refusal.status).json(caseCheck.refusal.body);
        }
        const { caseId } = caseCheck;

        const configurationCheck = await validateServiceConfigurations(
            design,
            parseStoredDesign(existingDesign.design)
        );
        if (configurationCheck.errors.length > 0) {
            const invalid = invalidConfigurationResponse(configurationCheck);
            return res.status(invalid.status).json(invalid.body);
        }
        // A required case input whose analysis is not ready refuses the save,
        // also when the save changes the design's case (#1220).
        const caseInputCheck = await checkDesignCaseInputs(design, caseId);
        if (caseInputCheck.missing.length > 0) {
            const refused = missingCaseInputsResponse(caseInputCheck, configurationCheck.warnings);
            return res.status(refused.status).json(refused.body);
        }

        const designNoId = JSON.stringify(withoutRowDerivedFields(design));
        const nextVisibility = normalizeVisibility(visibility, existingDesign.visibility || PRIVATE_VISIBILITY);
        if (nextVisibility === PUBLIC_VISIBILITY && caseId) {
            const associatedCase = await rpg2.singleSQL({
                dbcon: config.dbconnString,
                sql: `
                    SELECT id, visibility, license_code
                    FROM ethical_cases
                    WHERE id = $1;
                `,
                sqlParams: [rpg2.param("plain", caseId)],
            });

            if (!associatedCase || !associatedCase.license_code) {
                return res.status(400).json({ status: "err", message: "A public design needs an associated case with a license." });
            }

            if (!isPublicVisibility(associatedCase.visibility)) {
                return res.status(409).json({
                    status:  "err",
                    message: "The associated case must be public before publishing this design.",
                    code:    "CASE_VISIBILITY_REQUIRED",
                });
            }
        }

        // Update the design unless it was locked in the meantime
        const updated = await rpg2.singleSQL({
            dbcon: config.dbconnString,
            sql: UPDATE_UNLOCKED_DESIGN_SQL,
            sqlParams: [
                rpg2.param("plain", designNoId),
                rpg2.param("plain", caseId),
                rpg2.param("plain", designId),
                rpg2.param("plain", nextVisibility),
                rpg2.param("plain", isPublicVisibility(nextVisibility)),
                rpg2.param("plain", normalizeLicenseCode(licenseCode ?? licenseCodeSnake, existingDesign.license_code || DESIGN_DEFAULT_LICENSE)),
                rpg2.param("plain", attributionText ?? attributionTextSnake ?? existingDesign.attribution_text ?? null),
                rpg2.param("plain", normalizeLanguageCode(languageCode ?? languageCodeSnake, existingDesign.language_code || DEFAULT_LANGUAGE_CODE)),
                rpg2.param("plain", validation.completenessErrors.length === 0),
                rpg2.param("plain", JSON.stringify(validation.completenessErrors)),
            ],
        });
        if (!updated?.id) {
            const locked = designLockedRefusal();
            return res.status(locked.status).json(locked.body);
        }
        await replaceDesignTags(designId, parsedTagIds, sessionUid);

        const response = res.json({
            status:     "ok",
            message:    "Design updated successfully",
            warnings:   configurationCheck.warnings,
            caseInputs: caseInputCheck.inputs,
        });
        // Design analyses run in the background, after the answer (#848).
        scheduleDesignAnalyses(designId, {
            trigger: DESIGN_HOOK_TRIGGERS.UPDATED,
            userId:  sessionUid,
        });
        return response;
    } catch (err) {
        console.error("Error in /designs/:id PATCH:", err);
        return res.status(500).json({ status: "err", message: "Internal Server Error" });
    }
});

// $1 design id, $2 teacher id. The case of a design the teacher created.
export const OWN_DESIGN_CASE_SQL = `
    SELECT case_id
    FROM designs
    WHERE id = $1
      AND creator = $2
`;

/**
 * @route POST /designs/case-inputs
 * @description The case inputs the services of a design being edited require
 *   under their configurations, and which of them the case's analyses do not
 *   provide (#1220), as saving the design would check them. The editor shows
 *   the result next to each service's configuration; it computes nothing.
 * @body {{ design: Object, caseId: number|null, designId?: number }} The
 *   design as edited and its case. The case must be one the teacher may
 *   associate (#924), or the one `designId`, a design of theirs, already has.
 * @returns 200 `{ status: "ok", result: { inputs, missing, unchecked } }`
 *   (services/case-input-validation.service.js); 404 CASE_NOT_AVAILABLE.
 */
router.post("/designs/case-inputs", async (req, res) => {
    if (!requireRole(req, res, "P")) {
        return;
    }

    try {
        const sessionUid = req.session?.uid;
        const { design, caseId: requestedCaseId = null, designId = null } = req.body ?? {};
        if (!design || typeof design !== "object" || Array.isArray(design)) {
            return res.status(400).json({
                status:  "err",
                message: "Invalid input: Design data is required.",
            });
        }

        const ownDesignId = Number.isSafeInteger(Number(designId)) && Number(designId) > 0
            ? Number(designId)
            : null;
        const stored = ownDesignId === null ? null : await rpg2.singleSQL({
            dbcon:     config.dbconnString,
            sql:       OWN_DESIGN_CASE_SQL,
            sqlParams: [
                rpg2.param("plain", ownDesignId),
                rpg2.param("plain", sessionUid),
            ],
        });
        const caseCheck = await checkDesignCase({
            requestedCaseId,
            storedCaseId: stored?.case_id ?? null,
            userId:       sessionUid,
            designId:     ownDesignId,
        });
        if (caseCheck.refusal) {
            return res.status(caseCheck.refusal.status).json(caseCheck.refusal.body);
        }

        await externalServicesRegistry.initialize();
        const result = await checkDesignCaseInputs(design, caseCheck.caseId);
        return res.json({ status: "ok", result });
    } catch (err) {
        console.error("Error in POST /designs/case-inputs:", err);
        return res.status(500).json({ status: "err", message: "Internal Server Error" });
    }
});

router.get("/designs", async (req, res) => {
    if (!requireRole(req, res, "P")) {
        return;
    }

    try {
        // Validate session
        const sessionUid = req.session?.uid;
        if (!sessionUid) {
            return res.status(401).json({ status: "err", message: "Unauthorized" });
        }

        // Execute SQL query to fetch designs
        const rows = await rpg2.execSQL({
            dbcon: config.dbconnString,
            sql: `
                SELECT DISTINCT ON (d.id) d.id, d.design, d.public, d.visibility, d.locked, d.archived, d.license_code,
                       d.language_code,
                       d.design_uuid,
                       d.complete,
                       d.attribution_text, d.original_design_id, d.imported_from_design_id,
                       d.source_design_title, d.source_design_author, d.source_design_license_code,
                       d.is_editable_copy,
                       d.case_id,
                       d.created_at,
                       c.id IS NOT NULL AS case_found,
                       c.creator AS case_creator,
                       c.title AS case_title,
                       c.author_firstname AS case_author_firstname,
                       c.author_lastname AS case_author_lastname,
                       c.author_email AS case_author_email,
                       c.visibility AS case_visibility,
                       c.license_code AS case_license_code,
                       c.language_code AS case_language_code,
                       c.archived AS case_archived,
                       c.attribution_text AS case_attribution_text,
                       c.original_case_id AS case_original_case_id,
                       c.imported_from_case_id AS case_imported_from_case_id,
                       c.source_case_title AS case_source_case_title,
                       c.source_case_author AS case_source_case_author,
                       c.source_case_license_code AS case_source_case_license_code,
                       c.is_editable_copy AS case_is_editable_copy,
                       c.rights_status AS case_rights_status,
                       c.license_notes AS case_license_notes,
                       c.permission_statement AS case_permission_statement,
                       c.commercial_source AS case_commercial_source,
                       COALESCE((
                           SELECT json_agg(json_build_object(
                               'id', t.id,
                               'code', t.code,
                               'label', COALESCE(tt.label, fallback_tt.label, t.code),
                               'description', COALESCE(tt.description, fallback_tt.description),
                               'categoryCode', tc.code,
                               'categoryLabel', COALESCE(tct.label, fallback_tct.label, tc.code)
                           ) ORDER BY tc.sort_order, t.sort_order, t.id)
                           FROM designs_tags dt
                           INNER JOIN tags t ON t.id = dt.tag_id
                           INNER JOIN tag_categories tc ON tc.id = t.category_id
                           LEFT JOIN tag_translations tt
                               ON tt.tag_id = t.id
                              AND tt.locale = d.language_code
                           LEFT JOIN tag_translations fallback_tt
                               ON fallback_tt.tag_id = t.id
                              AND fallback_tt.locale = 'en_US'
                           LEFT JOIN tag_category_translations tct
                               ON tct.category_id = tc.id
                              AND tct.locale = d.language_code
                           LEFT JOIN tag_category_translations fallback_tct
                               ON fallback_tct.category_id = tc.id
                              AND fallback_tct.locale = 'en_US'
                           WHERE dt.design_id = d.id
                       ), '[]'::json) AS tags,
                       u.firstname AS creator_firstname,
                       u.lastname AS creator_lastname,
                       u.name AS creator_name,
                       u.mail AS creator_email,
                       u.anonymized_at IS NOT NULL AS creator_anonymized,
                       CASE WHEN d.creator = $1 THEN TRUE ELSE FALSE END AS user_owned
                FROM designs d
                LEFT JOIN ethical_cases c ON c.id = d.case_id
                LEFT JOIN users u ON u.id = d.creator
                WHERE d.creator = $1 OR (d.visibility = 'public' AND COALESCE(d.archived, false) = false)
                ORDER BY d.id DESC, user_owned DESC;
            `,
            sqlParams: [sessionUid], // Pass session user ID as the parameter
        });

        // Process the rows to map to the desired structure. Another teacher's
        // design says whether importing it would pass the case check of
        // POST /designs/:id/duplicate (#974); the teacher's own designs carry
        // no `importable`.
        const designs = rows.map((row) => {
            const design = normalizeDesignRow(row);
            if (!row.user_owned) {
                design.importable = isListedDesignImportableBy(row, sessionUid);
            }
            return design;
        });

        // Respond with the processed designs
        return res.json({ status: "ok", result: designs });
    } catch (err) {
        console.error("Error in /designs query:", err);
        return res.status(500).json({ status: "err", message: "Internal Server Error" });
    }
});

router.patch("/designs/:id/toggle_public", async (req, res) => {
    if (!requireRole(req, res, "P")) {
        return;
    }

    try {
        const sessionUid = req.session?.uid;
        const designId = parseInt(req.params.id, 10);

        if (!sessionUid) {
            return res.status(401).json({ status: "err", message: "Unauthorized" });
        }

        // Validate input
        if (!designId) {
            return res.status(400).json({ status: "err", message: "Design ID is required" });
        }

        const db = await rpg2.getDBInstance(config.dbconnString);
        const client = await db.connect();
        try {
            await client.query("BEGIN");

            const result = await client.query(`
                SELECT d.id, d.creator, d.visibility, d.license_code, d.case_id,
                       c.visibility AS case_visibility, c.license_code AS case_license_code
                FROM designs d
                LEFT JOIN ethical_cases c ON c.id = d.case_id
                WHERE d.id = $1
                FOR UPDATE OF d;
            `, [designId]);
            const design = result.rows[0];
            // Another teacher's design is answered as a missing one (#929).
            if (!design || !sameId(sessionUid, design.creator)) {
                await client.query("ROLLBACK");
                return designNotFoundResponse(res);
            }

            const nextVisibility = isPublicVisibility(design.visibility) ? PRIVATE_VISIBILITY : PUBLIC_VISIBILITY;

            if (nextVisibility === PUBLIC_VISIBILITY) {
                if (!design.license_code) {
                    await client.query("ROLLBACK");
                    return res.status(400).json({ status: "err", message: "A license is required before publishing a design." });
                }

                if (design.case_id) {
                    if (!design.case_license_code) {
                        await client.query("ROLLBACK");
                        return res.status(400).json({ status: "err", message: "The associated case needs a license before the design can be published." });
                    }

                    // The route never publishes the case: that is left to the
                    // case endpoints and their rules, and the client publishes
                    // the case there first (#1009).
                    if (!isPublicVisibility(design.case_visibility)) {
                        await client.query("ROLLBACK");
                        return res.status(409).json({
                            status:  "err",
                            message: "The associated case must be public before publishing this design.",
                            code:    "CASE_VISIBILITY_REQUIRED",
                        });
                    }
                }
            }

            // Only the design's visibility changes, never its case or content.
            await client.query(`
                UPDATE designs
                SET visibility = $1,
                    public = $2
                WHERE id = $3;
            `, [nextVisibility, nextVisibility === PUBLIC_VISIBILITY, designId]);
            await client.query("COMMIT");

            return res.json({
                status: "ok",
                result: {
                    id:         designId,
                    visibility: nextVisibility,
                    public:     nextVisibility === PUBLIC_VISIBILITY,
                    caseId:     design.case_id,
                },
            });
        } catch (error) {
            await client.query("ROLLBACK");
            throw error;
        } finally {
            client.release();
        }

    } catch (err) {
        console.error("Error in /designs/:id/toggle_public:", err);
        return res.status(500).json({ status: "err", message: "Internal Server Error" });
    }
});

router.patch("/designs/:id/lock", async (req, res) => {
    if (!requireRole(req, res, "P")) {
        return;
    }

    try {
        const sessionUid = req.session.uid;
        const designId = parseInt(req.params.id, 10);

        // Validate input
        if (!designId) {
            return res.status(400).json({ status: "err", message: "Design ID is required" });
        }

        const design = await rpg2.singleSQL({
            dbcon: config.dbconnString,
            sql: `
                SELECT id, creator
                FROM designs
                WHERE id = $1;
            `,
            sqlParams: [rpg2.param("plain", designId)],
        });

        // singleSQL returns {} when no row matches. Another teacher's design
        // is answered as a missing one (#929).
        if (!design?.id || !sameId(sessionUid, design.creator)) {
            return designNotFoundResponse(res);
        }

        await rpg2.execSQL({
            dbcon: config.dbconnString,
            sql: `
                UPDATE designs
                SET locked = true
                WHERE id = $1;
            `,
            sqlParams: [rpg2.param("plain", designId)],
        });

        return res.json({ status: "ok", message: "Design locked successfully" });
    } catch (err) {
        console.error("Error in /designs/:id/lock:", err);
        return res.status(500).json({ status: "err", message: "Internal Server Error" });
    }
});

router.patch("/designs/:id/archive", async (req, res) => {
    if (!requireRole(req, res, "P")) {
        return;
    }

    try {
        const sessionUid = req.session?.uid;
        const designId = parseInt(req.params.id, 10);

        if (!sessionUid) {
            return res.status(401).json({ status: "err", message: "Unauthorized" });
        }

        if (!designId) {
            return res.status(400).json({ status: "err", message: "Design ID is required" });
        }

        const design = await rpg2.singleSQL({
            dbcon: config.dbconnString,
            sql: `
                SELECT id, creator
                FROM designs
                WHERE id = $1;
            `,
            sqlParams: [rpg2.param("plain", designId)],
        });

        // singleSQL returns {} when no row matches. Another teacher's design
        // is answered as a missing one (#929).
        if (!design?.id || !sameId(sessionUid, design.creator)) {
            return designNotFoundResponse(res);
        }

        const archived = req.body?.archived === true;
        const updated = await rpg2.singleSQL({
            dbcon: config.dbconnString,
            sql: `
                UPDATE designs
                SET archived = $1
                WHERE id = $2
                RETURNING id, archived;
            `,
            sqlParams: [
                rpg2.param("plain", archived),
                rpg2.param("plain", designId),
            ],
        });

        return res.json({
            status: "ok",
            result: {
                id: updated.id,
                archived: updated.archived === true,
            },
        });
    } catch (err) {
        console.error("Error in /designs/:id/archive:", err);
        return res.status(500).json({ status: "err", message: "Internal Server Error" });
    }
});

router.post("/designs/:id/duplicate", async (req, res) => {
    if (!requireRole(req, res, "P")) {
        return;
    }

    try {
        const sessionUid = req.session?.uid;
        const designId = parseInt(req.params.id, 10); // Convert designId to an integer

        if (!sessionUid) {
            return res.status(401).json({ status: "err", message: "Unauthorized" });
        }

        if (!designId) {
            return res.status(400).json({ status: "err", message: "Design ID is required" });
        }

        console.log(`[/designs/:id/duplicate] designId: '${designId}'`);

        const db = await rpg2.getDBInstance(config.dbconnString);
        const client = await db.connect();
        try {
            await client.query("BEGIN");
            const designResult = await client.query(`
                SELECT d.id, d.creator, d.design, d.visibility, d.license_code, d.attribution_text,
                       d.language_code, d.archived,
                       d.case_id, d.original_design_id,
                       c.language_code AS case_language_code,
                       u.firstname AS creator_firstname, u.lastname AS creator_lastname,
                       u.name AS creator_name, u.mail AS creator_email,
                       u.anonymized_at IS NOT NULL AS creator_anonymized
                FROM designs d
                LEFT JOIN ethical_cases c ON c.id = d.case_id
                LEFT JOIN users u ON u.id = d.creator
                WHERE d.id = $1
                LIMIT 1;
            `, [designId]);
            const design = designResult.rows[0];

            // Another teacher's private or archived design is answered as a
            // missing one (#929); a public, non-archived design stays duplicable.
            const duplicable = design && (
                sameId(sessionUid, design.creator)
                || (isPublicVisibility(design.visibility) && design.archived !== true)
            );
            if (!duplicable) {
                await client.query("ROLLBACK");
                return designNotFoundResponse(res);
            }

            const designNoId = buildDesignCopyDocument(design.design, {
                title: await getUniqueDesignCopyTitle(
                    client,
                    sessionUid,
                    getDesignTitle(design.design),
                    design.case_language_code || design.language_code
                ),
            });

            const caseCopy = design.case_id
                ? await copyCaseForUser(client, design.case_id, sessionUid, PRIVATE_VISIBILITY)
                : null;
            const copiedCaseId = caseCopy?.caseId ?? null;
            if (design.case_id && !copiedCaseId) {
                await client.query("ROLLBACK");
                return res.status(409).json({
                    status:  "err",
                    message: "This design cannot be imported because its associated case is no longer publicly shareable.",
                    code:    "DESIGN_CASE_NOT_IMPORTABLE",
                });
            }

            // The copy's completeness is its own document's (#1325).
            const copyCompleteness = designCompleteness(designNoId);
            const sourceTitle = getDesignTitle(design.design);
            const sourceAuthor = getDesignAuthorName(design, design.design);
            const sourceLicenseCode = design.license_code || DESIGN_DEFAULT_LICENSE;
            const result = await client.query(`
                INSERT INTO designs
                    (creator, design, case_id, visibility, public, locked, license_code, attribution_text,
                     original_design_id, imported_from_design_id, source_design_title,
                     source_design_author, source_design_license_code, is_editable_copy, language_code,
                     archived, complete, completeness_errors)
                VALUES
                    ($1, $2, $3, 'private', false, false, $4, COALESCE($5, $6),
                     $7, $8, $9, $10, $11, true, $12,
                     false, $13, $14)
                RETURNING id;
            `, [
                sessionUid,
                designNoId,
                copiedCaseId,
                DESIGN_DEFAULT_LICENSE,
                design.attribution_text,
                buildAttributionText({
                    title:       sourceTitle,
                    author:      sourceAuthor,
                    licenseCode: sourceLicenseCode,
                }),
                design.original_design_id || design.id,
                design.id,
                sourceTitle,
                sourceAuthor,
                sourceLicenseCode,
                normalizeLanguageCode(design.language_code),
                copyCompleteness.complete,
                copyCompleteness.completenessErrors && JSON.stringify(copyCompleteness.completenessErrors),
            ]);

            await client.query(`
                INSERT INTO designs_tags (design_id, tag_id, assigned_by)
                SELECT $1, dt.tag_id, $3
                FROM designs_tags dt
                WHERE dt.design_id = $2
                ON CONFLICT (design_id, tag_id) DO UPDATE
                SET assigned_by = EXCLUDED.assigned_by;
            `, [result.rows[0].id, design.id, sessionUid]);

            // The copy keeps the source's ready analyses (#848).
            await copyReadyDesignAnalyses(
                { sourceDesignId: design.id, targetDesignId: result.rows[0].id },
                ({ sql, sqlParams }) => client.query(sql, sqlParams).then(({ rows }) => rows)
            );
            await client.query("COMMIT");

            if (result.rows[0]?.id) {
                const copyId = result.rows[0].id;
                const response = res.json({ status: "ok", id: copyId, caseId: copiedCaseId });
                scheduleCopyFollowUp(copyId, caseCopy, sessionUid);
                return response;
            }

            return res.status(500).json({ status: "err", message: "Failed to duplicate design" });
        } catch (error) {
            await client.query("ROLLBACK");
            throw error;
        } finally {
            client.release();
        }
    } catch (err) {
        console.error("Error in /designs/:id/duplicate:", err);
        return res.status(500).json({ status: "err", message: "Internal Server Error" });
    }
});

router.delete("/designs/:id", async (req, res) => {
    if (!requireRole(req, res, "P")) {
        return;
    }

    try {
        const sessionUid = req.session?.uid;
        const designId = parseInt(req.params.id, 10); // Convert designId to an integer

        // Validate session
        if (!sessionUid) {
            return res.status(401).json({ status: "err", message: "Unauthorized" });
        }

        // Validate input
        if (!designId) {
            return res.status(400).json({ status: "err", message: "Design ID is required" });
        }

        // Fetch the design, and whether an activity uses it
        const design = await rpg2.singleSQL({
            dbcon: config.dbconnString,
            sql: `
                SELECT id, creator,
                       EXISTS (
                           SELECT 1 FROM activity a WHERE a.design = designs.id
                       ) AS in_use
                FROM designs
                WHERE id = $1
            `,
            sqlParams: [rpg2.param("plain", designId)],
        });

        // singleSQL returns {} when no row matches. Another teacher's design
        // is answered as a missing one (#929).
        if (!design?.id || !sameId(sessionUid, design.creator)) {
            return designNotFoundResponse(res);
        }

        // An activity's design must not disappear (activity_design_fkey).
        if (design.in_use === true) {
            return designInUseResponse(res);
        }

        // Delete the design. The NOT EXISTS repeats the check inside the
        // DELETE, so a design launched after the check is kept; no returned
        // row means it is now in use. Its copies stay, and lose only their
        // link to it (#963).
        const deleted = await rpg2.singleSQL({
            dbcon: config.dbconnString,
            sql: `
                DELETE FROM designs
                WHERE id = $1
                  AND NOT EXISTS (SELECT 1 FROM activity a WHERE a.design = $1)
                RETURNING id
            `,
            sqlParams: [rpg2.param("plain", designId)],
        });
        if (!deleted?.id) {
            return designInUseResponse(res);
        }

        // Return success response
        return res.json({ status: "ok", message: "Design deleted successfully" });
    } catch (err) {
        console.error("Error in /designs/:id DELETE:", err);
        return res.status(500).json({ status: "err", message: "Internal Server Error" });
    }
});

// Endpoint to check the validity of a design. It answers only for a design
// the teacher may read under GET /designs/:id's rule; any other design gets
// the same 404 as a missing one (#929).
router.get('/designs/:id/valid', async (req, res) => {
    if (!requireRole(req, res, "P")) {
        return;
    }

    try {
        const designId = parseInt(req.params.id, 10);

        // Validate input
        if (isNaN(designId)) {
            return res.status(400).json({ status: 'err', message: 'Invalid design ID' });
        }

        // The design's stored completeness (#1325). A design not yet
        // converted to v2 has none, and is not valid.
        const result = await rpg2.singleSQL({
            dbcon: config.dbconnString,
            sql: `
                SELECT id, complete
                FROM designs
                WHERE id = $1
                  AND ${READABLE_DESIGN_CONDITION}
            `,
            sqlParams: [
                rpg2.param("plain", designId),
                rpg2.param("plain", req.session.uid),
            ],
        });

        // A missing design and one the teacher may not read get the same
        // answer. singleSQL resolves to {} when no row matches.
        if (!result?.id) {
            return designNotFoundResponse(res);
        }

        return res.status(200).json({ status: 'ok', valid: result.complete === true });

    } catch (err) {
        console.error('Error in GET /designs/:id/valid:', err);
        return res.status(500).json({ status: 'err', message: 'Internal Server Error' });
    }
});

// The AI services the design enables, by phase, and whether each can run in an
// activity launched now (#969), for the launch wizard's step 2. It answers only
// for a design the teacher may launch, under POST /activities' rule
// (requireLaunchableDesign: their own design); any other design gets the same
// 404 as a missing one (#923, #929). Completeness is not required: an
// incomplete design of the teacher's still exists for them,
// GET /designs/:id/valid reports it, and the launch refuses it (#1325).
router.get("/designs/:id/ai-services", async (req, res) => {
    try {
        const launchable = await requireLaunchableDesign(req, res, req.params.id, {
            requireComplete: false,
        });
        if (!launchable) {
            return;
        }

        const result = await rpg2.singleSQL({
            dbcon: config.dbconnString,
            sql:   `
                SELECT design
                FROM designs
                WHERE id = $1
            `,
            sqlParams: [rpg2.param("plain", launchable.designId)],
        });

        return res.json({
            status:   "ok",
            services: await checkDesignServicesBeforeLaunch(result?.design ?? null),
        });
    } catch (err) {
        console.error("Error in GET /designs/:id/ai-services:", err);
        return res.status(500).json({ status: "err", message: "Internal Server Error" });
    }
});

router.get("/designs/:id/case", async (req, res) => {
    if (!requireRole(req, res, ["P", "A"])) {
        return;
    }

    try {
        const designId = parseInt(req.params.id, 10);
        if (isNaN(designId)) {
            return res.status(400).json({ status: "err", message: "Invalid design ID" });
        }

        const result = await rpg2.singleSQL({
            dbcon: config.dbconnString,
            sql: `
                SELECT d.id AS design_id,
                       c.id,
                       c.title,
                       c.author_firstname,
                       c.author_lastname,
                       c.author_email,
                       c.visibility,
                       c.license_code,
                       c.attribution_text,
                       c.rights_status,
                       c.license_notes,
                       c.permission_statement,
                       c.commercial_source,
                       c.language_code,
                       ${caseVideosJsonSql("c")} AS videos,
                       ${caseDocumentsJsonSql("c")} AS documents
                FROM designs d
                LEFT JOIN ethical_cases c ON c.id = d.case_id
                WHERE d.id = $1
                  AND (
                    d.creator = $2
                    OR d.visibility = 'public'
                    OR EXISTS (
                        SELECT 1
                        FROM activity a
                        INNER JOIN sessions s ON s.id = a.session
                        WHERE a.design = d.id
                          AND (
                            s.creator = $2
                            OR EXISTS (
                                SELECT 1
                                FROM sesusers su
                                WHERE su.sesid = s.id
                                  AND su.uid = $2
                            )
                          )
                    )
                  );
            `,
            sqlParams: [
                rpg2.param("plain", designId),
                rpg2.param("plain", req.session.uid),
            ],
        });

        if (!result || !result.design_id) {
            return res.status(404).json({ status: "err", message: "Design not found" });
        }

        if (!result.id) {
            return res.status(200).json({ status: "ok", result: null });
        }

        const videos = normalizeCaseVideoSummaries(result.videos);
        const documents = normalizeCaseDocumentSummaries(result.documents);

        return res.status(200).json({
            status: "ok",
            result: {
                id: result.id,
                title: result.title,
                authorFirstname: result.author_firstname,
                authorLastname: result.author_lastname,
                authorEmail: result.author_email,
                visibility: result.visibility || PRIVATE_VISIBILITY,
                licenseCode: result.license_code || CASE_DEFAULT_LICENSE,
                attributionText: result.attribution_text,
                rightsStatus: result.rights_status,
                licenseNotes: result.license_notes,
                permissionStatement: result.permission_statement,
                commercialSource: result.commercial_source,
                videos,
                documents,
            },
        });
    } catch (err) {
        console.error("Error in GET /designs/:id/case:", err);
        return res.status(500).json({ status: "err", message: "Internal Server Error" });
    }
});

export default router;
