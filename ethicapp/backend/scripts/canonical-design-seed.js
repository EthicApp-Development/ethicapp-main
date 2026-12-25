// The designs of the canonical activity seed (epic #1321, #1328): the checks
// a manifest passes before anything is written, and the insert or update of
// each design with its completeness.
//
// - The manifest is version 2, and each design is an `ethicapp-design/v2`
//   document without shape errors (helpers/design-validation.js). A manifest
//   that fails is refused as a whole, before the seed writes anything.
// - A design is stored as the manifest holds it, keys included, with its
//   completeness (`designs.complete` and `designs.completeness_errors`, V54).
// - An existing design is found by its design UUID (`designUuid`, V51) when
//   the manifest gives one, else by owner and title. A design found by title
//   takes the manifest's UUID, so later seeds find it by UUID.
// - The title of a stored design is its root title once it is v2. A v1
//   design, which the seed may meet because the ethicapp entrypoint runs it
//   before the cutover script converts stored designs, is matched by the
//   title the conversion gives it: `metainfo.title` when it is not empty,
//   else its root title (upgradeDesignV1ToV2). A v1 seed row left by an
//   earlier seed, whose UUID is V51's random default, is thus replaced by the
//   manifest's v2 document instead of being seeded a second time.
// - An update never changes the creator. It writes only when a stored value
//   differs from the manifest's, so a reseed of an unchanged manifest changes
//   no row. It raises the content revision only when the document differs.
import { designCompleteness, validateDesign } from "../helpers/design-validation.js";
import {
    DESIGN_DEFAULT_LICENSE,
    DEFAULT_LANGUAGE_CODE,
    PRIVATE_VISIBILITY,
    PUBLIC_VISIBILITY,
    normalizeLanguageCode,
    normalizeLicenseCode,
    normalizeVisibility,
} from "../helpers/sharing-policy-helper.js";

export const SEED_MANIFEST_VERSION = 2;

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

export const FIND_DESIGN_BY_UUID_SQL = `
    SELECT id
    FROM designs
    WHERE design_uuid = $1::uuid
`;

export const FIND_DESIGN_BY_TITLE_SQL = `
    SELECT id
    FROM designs
    WHERE creator = $1
      AND CASE
              WHEN design ->> 'schemaVersion' = 'ethicapp-design/v2'
                  THEN COALESCE(design ->> 'title', '')
              ELSE COALESCE(NULLIF(design #>> '{metainfo,title}', ''), design ->> 'title', '')
          END = $2
    ORDER BY id
    LIMIT 1
`;

// $3 is the manifest's design UUID, or null to keep the stored one. The row
// comparison makes the update a no-op when nothing differs; jsonb compares
// documents by value, so key order does not matter. The content revision
// (V60, #1438) rises by one when the document differs from the manifest's,
// as with every write of a design's document (helpers/design-update.js), so
// an editor or an activity that read the document before the seed reverted
// it does not take the reverted one for the one it read (#1458). The SET
// expression reads the row as it was.
export const UPDATE_DESIGN_SQL = `
    UPDATE designs
    SET design = $2::jsonb,
        content_revision = content_revision
            + CASE WHEN design IS DISTINCT FROM $2::jsonb THEN 1 ELSE 0 END,
        design_uuid = COALESCE($3::uuid, design_uuid),
        public = $4,
        visibility = $5,
        case_id = $6,
        license_code = $7,
        attribution_text = $8,
        language_code = $9,
        archived = false,
        complete = $10,
        completeness_errors = $11::jsonb
    WHERE id = $1
      AND (design, design_uuid, public, visibility, case_id, license_code,
           attribution_text, language_code, archived, complete, completeness_errors)
          IS DISTINCT FROM
          ($2::jsonb, COALESCE($3::uuid, design_uuid), $4, $5, $6, $7,
           $8, $9, false, $10, $11::jsonb)
    RETURNING id
`;

// $2 is the manifest's design UUID, or null for a new one (V51's default).
export const INSERT_DESIGN_SQL = `
    INSERT INTO designs
        (creator, design_uuid, design, public, visibility, case_id,
         license_code, attribution_text, language_code, archived,
         complete, completeness_errors)
    VALUES
        ($1, COALESCE($2::uuid, gen_random_uuid()), $3::jsonb, $4, $5, $6,
         $7, $8, $9, false,
         $10, $11::jsonb)
    RETURNING id
`;

export class SeedManifestError extends Error {
    constructor(message, problems = []) {
        super(problems.length > 0 ? `${message}\n${problems.join("\n")}` : message);
        this.name = "SeedManifestError";
        this.problems = problems;
    }
}

function describeError(error) {
    return `${error.path || "/"} ${error.code}${error.message ? ` (${error.message})` : ""}`;
}

/**
 * Refuses a manifest the seed cannot store: not version 2, without an
 * activities array, or with a design that has shape errors or a malformed
 * `designUuid`. A design that is only incomplete passes; it is stored with
 * its completeness.
 * @param {object} manifest
 * @param {{ validate?: Function }} [options] `validate` is validateDesign.
 * @throws {SeedManifestError} listing every problem found.
 */
export function checkSeedManifest(manifest, { validate = validateDesign } = {}) {
    if (manifest?.version !== SEED_MANIFEST_VERSION) {
        throw new SeedManifestError(
            `Canonical activity manifest must be version ${SEED_MANIFEST_VERSION}, `
            + `found ${JSON.stringify(manifest?.version)}.`,
        );
    }
    if (!Array.isArray(manifest.activities)) {
        throw new SeedManifestError(
            "Canonical activity manifest must contain an activities array.",
        );
    }

    const problems = [];
    const seenUuids = new Set();
    manifest.activities.forEach((activity, index) => {
        const label = `activities[${index}] (${activity?.key ?? "no key"})`;
        const { designUuid } = activity ?? {};
        if (designUuid !== undefined && designUuid !== null) {
            if (typeof designUuid !== "string" || !UUID_PATTERN.test(designUuid)) {
                problems.push(`${label}: designUuid is not a lowercase UUID`);
            } else if (seenUuids.has(designUuid)) {
                problems.push(`${label}: designUuid is repeated`);
            }
            seenUuids.add(designUuid);
        }
        const { shapeErrors } = validate(activity?.design);
        for (const error of shapeErrors) {
            problems.push(`${label}: design ${describeError(error)}`);
        }
    });
    if (problems.length > 0) {
        throw new SeedManifestError(
            "Canonical activity manifest has designs the seed cannot store:",
            problems,
        );
    }
}

function visibilityOf(activity) {
    return normalizeVisibility(
        activity.visibility,
        activity.public === true ? PUBLIC_VISIBILITY : PRIVATE_VISIBILITY,
    );
}

/**
 * The row values of a manifest design. The language falls back to the
 * case's, as the v1 seed did.
 * @param {object} activity A manifest entry that passed checkSeedManifest.
 * @param {{ completeness?: Function }} [options] `completeness` is designCompleteness.
 */
export function seedDesignValues(activity, { completeness = designCompleteness } = {}) {
    const { complete, completenessErrors } = completeness(activity.design);
    if (complete === null) {
        // checkSeedManifest refuses such a design before anything is written.
        throw new SeedManifestError(`The design of "${activity.key}" has shape errors.`);
    }
    const visibility = visibilityOf(activity);
    return {
        designUuid:  activity.designUuid ?? null,
        title:       activity.design.title,
        document:    activity.design,
        public:      visibility === PUBLIC_VISIBILITY,
        visibility,
        licenseCode: normalizeLicenseCode(
            activity.licenseCode || activity.license_code,
            DESIGN_DEFAULT_LICENSE,
        ),
        attributionText: activity.attributionText || activity.attribution_text || null,
        languageCode:    normalizeLanguageCode(
            activity.languageCode || activity.language_code
                || activity.case?.languageCode || activity.case?.language_code,
            DEFAULT_LANGUAGE_CODE,
        ),
        complete,
        completenessErrors,
    };
}

async function findExistingDesign(client, values, ownerId) {
    if (values.designUuid) {
        const byUuid = await client.query(FIND_DESIGN_BY_UUID_SQL, [values.designUuid]);
        if (byUuid.rowCount > 0) {
            return byUuid.rows[0].id;
        }
    }
    const byTitle = await client.query(FIND_DESIGN_BY_TITLE_SQL, [ownerId, values.title]);
    return byTitle.rowCount > 0 ? byTitle.rows[0].id : null;
}

/**
 * Inserts or updates the design of a manifest entry.
 * @param {{ query: Function }} client A pg Pool or client.
 * @param {object} activity A manifest entry that passed checkSeedManifest.
 * @param {number} ownerId The seed owner's user id.
 * @param {number|null} caseId The seeded case's id.
 * @param {object} [options] as for seedDesignValues
 * @returns {Promise<{ id: number, action: "inserted"|"updated"|"unchanged" }>}
 */
export async function upsertSeedDesign(client, activity, ownerId, caseId, options) {
    const values = seedDesignValues(activity, options);
    const document = JSON.stringify(values.document);
    const errors = JSON.stringify(values.completenessErrors);
    const existingId = await findExistingDesign(client, values, ownerId);

    if (existingId !== null) {
        const updated = await client.query(UPDATE_DESIGN_SQL, [
            existingId,
            document,
            values.designUuid,
            values.public,
            values.visibility,
            caseId,
            values.licenseCode,
            values.attributionText,
            values.languageCode,
            values.complete,
            errors,
        ]);
        return { id: existingId, action: updated.rowCount > 0 ? "updated" : "unchanged" };
    }

    const inserted = await client.query(INSERT_DESIGN_SQL, [
        ownerId,
        values.designUuid,
        document,
        values.public,
        values.visibility,
        caseId,
        values.licenseCode,
        values.attributionText,
        values.languageCode,
        values.complete,
        errors,
    ]);
    return { id: inserted.rows[0].id, action: "inserted" };
}
