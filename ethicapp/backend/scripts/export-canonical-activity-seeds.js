import fs from "fs/promises";
import path from "path";
import {
    copyFileIfExists,
    createPool,
    defaultManifestPath,
    getDesignTitle,
    parseArgs,
    parseIdList,
    publicUploadPathToFilePath,
    slugify,
} from "./canonical-activity-seed-utils.js";
import {
    caseDocumentsJsonSql,
    normalizeCaseDocumentSummaries,
} from "../helpers/case-documents.js";
import { validateDesign } from "../helpers/design-validation.js";
import { SEED_MANIFEST_VERSION, SeedManifestError } from "./canonical-design-seed.js";

export async function fetchCanonicalDesigns(pool, designIds) {
    if (designIds.length === 0) {
        throw new Error("Provide at least one design id with --design-ids=1,2,3.");
    }

    const result = await pool.query(
        `
            SELECT d.id AS design_id,
                   d.design_uuid::text AS design_uuid,
                   d.creator,
                   d.design,
                   (d.visibility = 'public') AS public,
                   d.visibility,
                   d.locked,
                   d.license_code AS design_license_code,
                   d.attribution_text AS design_attribution_text,
                   d.language_code AS design_language_code,
                   COALESCE(d.archived, false) AS design_archived,
                   u.mail AS owner_email,
                   c.id AS case_id,
                   c.title AS case_title,
                   c.author_firstname,
                   c.author_lastname,
                   c.author_email,
                   c.pdf_path,
                   c.visibility AS case_visibility,
                   c.license_code AS case_license_code,
                   c.attribution_text AS case_attribution_text,
                   c.rights_status AS case_rights_status,
                   c.license_notes AS case_license_notes,
                   c.permission_statement AS case_permission_statement,
                   c.commercial_source AS case_commercial_source,
                   c.language_code AS case_language_code,
                   COALESCE(c.archived, false) AS case_archived,
                   COALESCE((
                       SELECT array_agg(ecv.youtube_video_id ORDER BY ecv.position)
                       FROM ethical_case_videos AS ecv
                       WHERE ecv.case_id = c.id
                   ), '{}') AS case_video_ids,
                   ${caseDocumentsJsonSql("c")} AS case_documents
            FROM designs AS d
            INNER JOIN users AS u
                ON u.id = d.creator
            LEFT JOIN ethical_cases AS c
                ON c.id = d.case_id
            WHERE d.id = ANY($1::integer[])
            ORDER BY d.id ASC
        `,
        [designIds]
    );

    return result.rows;
}

/**
 * Refuses to export a design the seed would refuse: a document that is not
 * `ethicapp-design/v2` (a v1 design the cutover has not converted) or that
 * has shape errors. An incomplete design is exported, with a warning.
 * @param {{ design_id: number, design: unknown }} row
 * @throws {SeedManifestError}
 */
export function checkExportedDesign(row, { validate = validateDesign } = {}) {
    const { shapeErrors, completenessErrors } = validate(row.design);
    if (shapeErrors.length > 0) {
        throw new SeedManifestError(
            `Design ${row.design_id} is not a valid ethicapp-design/v2 document `
            + "and cannot be exported:",
            shapeErrors.map(error => `${error.path || "/"} ${error.code}`),
        );
    }
    if (completenessErrors.length > 0) {
        const count = completenessErrors.length;
        console.warn(`Design ${row.design_id} is incomplete (${count} error(s)); `
            + "the seed stores it as incomplete.");
    }
}

export async function buildActivityEntry(row, usedKeys, assetsDir) {
    const title = getDesignTitle(row.design, `design-${row.design_id}`);
    const baseKey = slugify(title, `design-${row.design_id}`);
    let key = baseKey;
    let suffix = 2;

    while (usedKeys.has(key)) {
        key = `${baseKey}-${suffix}`;
        suffix += 1;
    }

    usedKeys.add(key);

    const activity = {
        key,
        sourceDesignId:  row.design_id,
        designUuid:      row.design_uuid,
        ownerEmail:      row.owner_email,
        title,
        public:          row.public === true,
        visibility:      row.visibility || (row.public === true ? "public" : "private"),
        locked:          row.locked === true,
        licenseCode:     row.design_license_code || "CC-BY-SA-4.0",
        attributionText: row.design_attribution_text || null,
        languageCode:    row.design_language_code || row.case_language_code || "es_CL",
        archived:        row.design_archived === true,
        design:          row.design,
    };

    if (row.case_id) {
        const assetName = `${key}.pdf`;
        const sourcePath = publicUploadPathToFilePath(row.pdf_path);
        const destinationPath = path.join(assetsDir, assetName);
        const copied = sourcePath
            ? await copyFileIfExists(sourcePath, destinationPath)
            : false;

        if (!copied) {
            console.warn(`PDF asset could not be copied for "${title}" from ${row.pdf_path}.`);
        }

        activity.case = {
            sourceCaseId:        row.case_id,
            title:               row.case_title,
            authorFirstname:     row.author_firstname,
            authorLastname:      row.author_lastname,
            authorEmail:         row.author_email,
            pdfAsset:            copied ? `assets/${assetName}` : null,
            sourcePdfPath:       row.pdf_path,
            visibility:          row.case_visibility || (row.public === true ? "public" : "private"),
            licenseCode:         row.case_license_code || "CC-BY-NC-SA-4.0",
            attributionText:     row.case_attribution_text || null,
            rightsStatus:        row.case_rights_status || "open_license",
            licenseNotes:        row.case_license_notes || null,
            permissionStatement: row.case_permission_statement || null,
            commercialSource:    row.case_commercial_source || null,
            languageCode:        row.case_language_code || "es_CL",
            archived:            row.case_archived === true,
        };

        // Optional: the case's YouTube video ids, in order (#781).
        if (Array.isArray(row.case_video_ids) && row.case_video_ids.length > 0) {
            activity.case.videos = row.case_video_ids;
        }

        // Optional: the case's Google documents, in order, as the canonical
        // URLs the case API's `documents` field takes (#792).
        const documentUrls = normalizeCaseDocumentSummaries(row.case_documents)
            .map(document => document.url);
        if (documentUrls.length > 0) {
            activity.case.documents = documentUrls;
        }
    }

    return activity;
}

/**
 * The manifest the seed reads (database/seeds/canonical-activities/README.md):
 * version 2, whose designs are ethicapp-design/v2 documents (epic #1321).
 * @param {Array<object>} activities from buildActivityEntry
 * @param {Date} [now]
 */
export function buildManifest(activities, now = new Date()) {
    return {
        version:    SEED_MANIFEST_VERSION,
        exportedAt: now.toISOString(),
        activities,
    };
}

async function main() {
    const args = parseArgs(process.argv.slice(2));
    const designIds = parseIdList(args["design-ids"] || args.designIds);
    const manifestPath = args.out ? path.resolve(String(args.out)) : defaultManifestPath;
    const seedDir = path.dirname(manifestPath);
    const assetsDir = path.join(seedDir, "assets");
    const pool = createPool();

    try {
        const rows = await fetchCanonicalDesigns(pool, designIds);
        const foundDesignIds = new Set(rows.map(row => Number(row.design_id)));
        const missingDesignIds = designIds.filter(designId => !foundDesignIds.has(designId));

        if (missingDesignIds.length > 0) {
            throw new Error(`Design id(s) not found: ${missingDesignIds.join(", ")}`);
        }

        // Every design is checked before any file is written.
        for (const row of rows) {
            checkExportedDesign(row);
        }

        const usedKeys = new Set();
        const activities = [];

        await fs.mkdir(seedDir, { recursive: true });
        await fs.mkdir(assetsDir, { recursive: true });

        for (const row of rows) {
            activities.push(await buildActivityEntry(row, usedKeys, assetsDir));
        }

        const manifest = buildManifest(activities);

        await fs.writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
        console.info(`Exported ${activities.length} canonical activity seed(s) to ${manifestPath}.`);
    } finally {
        await pool.end();
    }
}

if (import.meta.main) {
    main().catch(error => {
        console.error(error);
        process.exit(1);
    });
}
