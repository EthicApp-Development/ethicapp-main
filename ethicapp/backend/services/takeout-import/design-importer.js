import { nameWithoutEmail } from "../takeout/content-designs.js";
import {
    IMPORT_ITEM_KINDS,
    classifyTags,
    derivedItemUuid,
} from "./case-import-plan.js";
import {
    CASE_IMPORT_ERROR_CODES as IMPORT_ERROR_CODES,
    importStoppedError,
    throwIfCancelled,
} from "./case-importer.js";
import {
    designCaseReference,
    designTitle,
    prepareDesignDocument,
    unregisteredServiceIds,
} from "./design-import-plan.js";
import { designImportStatements } from "./design-import-statements.js";
import { itemOutcomeKey } from "./import-checkpoints.js";
import {
    DESIGN_IMPORT_OUTCOMES as OUTCOMES,
    DESIGN_IMPORT_REASONS as REASONS,
    designSummaryEntry,
    leftOutDesignEntry,
} from "./import-summary.js";

/**
 * The import of a package's designs (#1464, epic #1460): each design
 * envelope (takeout-design-envelope/v1 or v2) and its document become a
 * design of the importing teacher. It runs after the cases step
 * (case-importer.js), whose `localCases` it links designs to.
 *
 * Each design is one transaction, which:
 * 1. locks the teacher's account FOR SHARE and stops the whole import with
 *    TEACHER_ACCOUNT_UNAVAILABLE when it is gone or anonymized, as the case
 *    import does;
 * 2. decides by UUID, as the case import does (epic decisions 4 and 7):
 *    `already-present` (left untouched) for a design of the teacher's with
 *    the package's UUID or with the UUID derivedItemUuid(teacher, "design",
 *    package UUID); `imported-as-copy` under that derived UUID when another
 *    teacher has the package's UUID; `uuid-conflict` when another teacher
 *    has the derived one; otherwise `imported` with the package's UUID;
 * 3. prepares the document (design-import-plan.js): an ethicapp-v1 document
 *    is converted to ethicapp-design/v2 and its warnings reported; a v2
 *    document is validated with this installation's registry. A document
 *    with shape errors leaves the design out; completeness errors are
 *    stored with it and reported;
 * 4. links the design's case (designs.case_id is the only reference to a
 *    case: an ethicapp-design/v2 document holds none, and the export drops
 *    a v1 document's stale `caseId`):
 *    - an included case maps to the local case the cases step imported or
 *      found (`localCases`), if it still exists;
 *    - a referenced case (`included: false`) maps to a case with that UUID
 *      the teacher may link: their own or public, not archived;
 *    - otherwise the design is imported without a case and reported with
 *      `case-missing`, naming the package's case by title;
 * 5. writes the row: private, owned by the teacher, with the envelope's
 *    language, license, attribution, `archived`, lineage text snapshots (a
 *    lineage author that holds an email address dropped, as the export's
 *    nameWithoutEmail does) and creation time, the document's completeness, and the tags this
 *    installation has and allows on designs (the rest dropped and listed).
 *    The envelope's author is not stored: the author is the teacher. The
 *    enabled AI service ids are kept as they are; those this installation
 *    does not register are listed;
 * 6. stores the design's summary entry and local design in
 *    takeout_imports.item_outcomes (import-checkpoints.js), also for an
 *    `already-present` design.
 *
 * A failure of one design rolls back that design only; its `failed` entry is
 * then stored on its own, and the import goes on. The account gone or
 * anonymized and the import cancelled stop the import. An import run again
 * after its lease ended reuses each stored entry. Design analyses are not
 * requested: the package carries none, and the teacher asks for them on
 * this installation.
 *
 * The designs the export left out (`exported: false` in a v2 manifest) are
 * reported after the package's designs as `left-out`, with the manifest's
 * errors. Nothing is written for them.
 */

// A failure of one design, reported with its reason and findings.
class DesignImportFailure extends Error {
    constructor(reason, { documentErrors = [] } = {}) {
        super(`The design could not be imported: ${reason}.`);
        this.reason = reason;
        this.documentErrors = documentErrors;
    }
}

const UNIQUE_VIOLATION = "23505";

function textOrNull(value) {
    return typeof value === "string" ? value : null;
}

/**
 * @param {Object} options
 * @param {() => Promise<{ connect: () => Promise<object> }>} options.getPool - The
 *     database pool; each design runs on a client of its own.
 * @param {() => Promise<Iterable<string>>} options.registeredServiceIds - The ids
 *     of the AI services this installation registers (registry.listServices(),
 *     as GET /external-services/registered-ids lists them). Called once per
 *     import, before the first design that is not stored yet.
 * @param {(client: object) => object} [options.statements] - The statements
 *     on a client (design-import-statements.js), or a fake.
 * @param {Object} [options.documentOptions] - prepareDesignDocument's
 *     options (`newKey`, `validate`), for tests.
 * @param {Object} [options.logger]
 */
export function createDesignImporter({
    getPool,
    registeredServiceIds,
    statements = designImportStatements,
    documentOptions = {},
    logger = console,
}) {
    if (typeof getPool !== "function") {
        throw new TypeError("createDesignImporter needs getPool.");
    }
    if (typeof registeredServiceIds !== "function") {
        throw new TypeError("createDesignImporter needs registeredServiceIds.");
    }

    // The case a design is linked to, or the package's case it misses.
    async function linkCase(db, { reference, localCases, teacher }) {
        if (!reference) {
            return { caseRow: null, missingCase: null };
        }
        let caseRow;
        if (reference.included) {
            const local = localCases.get(reference.caseUuid);
            caseRow = local ? await db.ownCase(local.id, teacher.id) : null;
        } else {
            caseRow = await db.readableCaseByUuid(reference.caseUuid, teacher.id);
        }
        return caseRow ? { caseRow, missingCase: null } : { caseRow: null, missingCase: reference };
    }

    // Writes one new design in the open transaction.
    async function writeDesign(db, context) {
        const { packageDesign, teacher, uuid, localCases, packageCases, registeredIds } = context;
        const { envelope } = packageDesign;
        const prepared = prepareDesignDocument(packageDesign, documentOptions);
        if (prepared.failure) {
            throw new DesignImportFailure(prepared.failure, prepared);
        }
        const { document } = prepared;
        const reasons = [];

        const lineageLicense = textOrNull(envelope.lineage?.sourceLicenseCode);
        const licenseCode = textOrNull(envelope.licenseCode);
        const licenses = await db.knownLicenses([licenseCode, lineageLicense]);
        if (licenseCode !== null && !licenses.has(licenseCode)) {
            throw new DesignImportFailure(REASONS.LICENSE_UNKNOWN);
        }
        let sourceLicenseCode = lineageLicense;
        if (lineageLicense !== null && !licenses.has(lineageLicense)) {
            sourceLicenseCode = null;
            reasons.push(REASONS.SOURCE_LICENSE_UNKNOWN);
        }

        let languageCode = textOrNull(envelope.languageCode);
        if (languageCode !== null && !(await db.knownLanguages([languageCode])).has(languageCode)) {
            languageCode = null;
            reasons.push(REASONS.LANGUAGE_UNKNOWN);
        }

        const tags = Array.isArray(envelope.tags) ? envelope.tags : [];
        const { tagIds, droppedTags } = classifyTags(tags, await db.matchingTags(tags),
            IMPORT_ITEM_KINDS.DESIGN);
        if (droppedTags.length > 0) {
            reasons.push(REASONS.TAGS_DROPPED);
        }

        const { caseRow, missingCase } = await linkCase(db, {
            reference: designCaseReference(envelope, packageCases),
            localCases,
            teacher,
        });
        if (missingCase) {
            reasons.push(REASONS.CASE_MISSING);
        }
        if (prepared.upgradeWarnings.length > 0) {
            reasons.push(REASONS.UPGRADE_WARNINGS);
        }
        if (prepared.completenessErrors.length > 0) {
            reasons.push(REASONS.INCOMPLETE);
        }
        const unregistered = unregisteredServiceIds(document, registeredIds);
        if (unregistered.length > 0) {
            reasons.push(REASONS.SERVICES_UNREGISTERED);
        }

        const designId = await db.insertDesign({
            uuid,
            creator:            teacher.id,
            document,
            caseId:             caseRow?.id ?? null,
            licenseCode,
            attribution:        textOrNull(envelope.attribution),
            sourceTitle:        textOrNull(envelope.lineage?.sourceTitle),
            // No author emails: a v1 envelope may carry one here.
            sourceAuthor:       nameWithoutEmail(envelope.lineage?.sourceAuthor),
            sourceLicenseCode,
            languageCode,
            archived:           envelope.archived === true,
            complete:           prepared.completenessErrors.length === 0,
            completenessErrors: prepared.completenessErrors,
            createdAt:          textOrNull(envelope.createdAt),
        });
        if (designId === null) {
            throw new DesignImportFailure(REASONS.UUID_CONFLICT);
        }
        await db.insertTags(designId, tagIds, teacher.id);
        return {
            designId,
            title:                  designTitle(envelope, document),
            reasons,
            droppedTags,
            caseUuid:               caseRow?.uuid ?? null,
            missingCase,
            upgradeWarnings:        prepared.upgradeWarnings,
            completenessErrors:     prepared.completenessErrors,
            unregisteredServiceIds: unregistered,
        };
    }

    // Decides what to do with one design and does it, in the open transaction.
    async function decideAndWrite(db, context) {
        const { importRequest, packageDesign } = context;
        const teacher = await db.lockTeacher(importRequest.userId);
        if (!teacher) {
            throw importStoppedError(IMPORT_ERROR_CODES.TEACHER_ACCOUNT_UNAVAILABLE);
        }

        const existing = await db.findDesignByUuid(packageDesign.designUuid);
        if (existing && existing.creator === teacher.id) {
            return {
                outcome:  OUTCOMES.ALREADY_PRESENT,
                designId: existing.id,
                uuid:     existing.uuid,
            };
        }
        let uuid = packageDesign.designUuid;
        let outcome = OUTCOMES.IMPORTED;
        if (existing) {
            uuid = derivedItemUuid({
                userId:     teacher.id,
                kind:       IMPORT_ITEM_KINDS.DESIGN,
                sourceUuid: packageDesign.designUuid,
            });
            outcome = OUTCOMES.IMPORTED_AS_COPY;
            const copy = await db.findDesignByUuid(uuid);
            if (copy && copy.creator === teacher.id) {
                return { outcome: OUTCOMES.ALREADY_PRESENT, designId: copy.id, uuid: copy.uuid };
            }
            if (copy) {
                throw new DesignImportFailure(REASONS.UUID_CONFLICT);
            }
        }
        const written = await writeDesign(db, { ...context, teacher, uuid });
        return { outcome, uuid, ...written };
    }

    function outcomeOf(packageDesign, result) {
        return {
            entry: designSummaryEntry({
                ...result,
                sourceUuid: packageDesign.designUuid,
                title:      result.title
                    ?? designTitle(packageDesign.envelope, packageDesign.document),
            }),
            local: result.outcome === OUTCOMES.FAILED
                ? null
                : { id: result.designId, uuid: result.uuid },
        };
    }

    async function storeOutcome(db, importId, packageDesign, outcome) {
        const key = itemOutcomeKey(IMPORT_ITEM_KINDS.DESIGN, packageDesign.designUuid);
        if (!await db.recordOutcome(importId, key, outcome)) {
            throw importStoppedError(IMPORT_ERROR_CODES.IMPORT_CANCELLED);
        }
    }

    // Stores a failed design's outcome after its rollback, on its own.
    async function storeFailure(pool, importRequest, packageDesign, failure) {
        const outcome = outcomeOf(packageDesign, {
            outcome:        OUTCOMES.FAILED,
            uuid:           null,
            reasons:        [failure.reason],
            documentErrors: failure.documentErrors,
        });
        const client = await pool.connect();
        try {
            await storeOutcome(statements(client), importRequest.id, packageDesign, outcome);
        } finally {
            client.release();
        }
        return outcome;
    }

    function isImportLevel(error) {
        return typeof error?.code === "string"
            && Object.values(IMPORT_ERROR_CODES).includes(error.code);
    }

    // Imports one design and stores its outcome; resolves to that outcome.
    async function importOneDesign(pool, context) {
        const { importRequest, packageDesign } = context;
        const client = await pool.connect();
        let broken = false;
        let failure;
        try {
            await client.query("BEGIN");
            const db = statements(client);
            const outcome = outcomeOf(packageDesign, await decideAndWrite(db, context));
            await storeOutcome(db, importRequest.id, packageDesign, outcome);
            await client.query("COMMIT");
            return outcome;
        } catch (error) {
            try {
                await client.query("ROLLBACK");
            } catch {
                broken = true;
            }
            if (isImportLevel(error)) {
                throw error;
            }
            if (error instanceof DesignImportFailure) {
                failure = error;
            } else {
                const reason = error?.code === UNIQUE_VIOLATION
                    && error?.constraint === "idx_designs_design_uuid"
                    ? REASONS.UUID_CONFLICT
                    : REASONS.WRITE_FAILED;
                failure = new DesignImportFailure(reason);
                // The code only: a database message may quote the design's values.
                logger.warn(`[takeout-import] A design of import ${importRequest.id} failed: `
                    + `${reason} (${error?.code ?? "no code"}).`);
            }
        } finally {
            client.release(broken);
        }
        return storeFailure(pool, importRequest, packageDesign, failure);
    }

    async function loadStoredOutcomes(pool, importId) {
        const client = await pool.connect();
        try {
            const stored = await statements(client).loadOutcomes(importId);
            if (!stored) {
                throw importStoppedError(IMPORT_ERROR_CODES.IMPORT_CANCELLED);
            }
            return stored;
        } finally {
            client.release();
        }
    }

    /**
     * Imports the package's designs, in the package's order, then lists the
     * designs the export left out. A design whose outcome an earlier run of
     * the import stored is not imported again: its stored outcome is reused.
     * @param {Object} options
     * @param {{ id: string, userId: number }} options.importRequest
     * @param {Object} options.pkg - readTakeoutPackage()'s result.
     * @param {Map<string, { id: number, uuid: string }>} options.localCases - The
     *     cases step's local case of each package case UUID.
     * @param {AbortSignal} [options.signal]
     * @param {(entry: object) => Promise<void>} [options.onDesignDone] - Called
     *     after each package design, stored ones included, with its summary
     *     entry (the pipeline reports progress there). Not called for the
     *     designs the export left out.
     * @returns {Promise<{ entries: Array<object> }>} The summary entries.
     */
    async function importDesigns({
        importRequest, pkg, localCases = new Map(), signal, onDesignDone = async () => {},
    }) {
        const pool = await getPool();
        const stored = await loadStoredOutcomes(pool, importRequest.id);
        const packageCases = new Map((pkg.cases ?? []).map(item => [item.caseUuid, item]));
        let registered = null;
        const serviceIds = async () => {
            registered ??= new Set(await registeredServiceIds());
            return registered;
        };
        const entries = [];
        for (const packageDesign of pkg.designs ?? []) {
            throwIfCancelled(signal);
            const key = itemOutcomeKey(IMPORT_ITEM_KINDS.DESIGN, packageDesign.designUuid);
            let outcome = stored.get(key);
            if (!outcome) {
                // Read before the design's transaction: a registry that
                // cannot be read fails the import, not each design.
                const registeredIds = await serviceIds();
                outcome = await importOneDesign(pool, {
                    importRequest, packageDesign, localCases, packageCases, registeredIds,
                });
            }
            const { entry } = outcome;
            entries.push(entry);
            await onDesignDone(entry);
        }
        for (const result of pkg.leftOutDesigns ?? []) {
            entries.push(leftOutDesignEntry(result));
        }
        return { entries };
    }

    return { importDesigns };
}
