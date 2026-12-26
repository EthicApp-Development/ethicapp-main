import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";

import { uploadPublicPathToAbsolute } from "../../helpers/case-copy.js";
import { nameWithoutEmail } from "../takeout/content-designs.js";
import {
    IMPORT_ITEM_KINDS,
    classifyCaseTags,
    derivedItemUuid,
    legacyAuthorOf,
    planCaseAuthors,
    planCaseDocuments,
    planCaseVideos,
} from "./case-import-plan.js";
import { caseImportStatements } from "./case-import-statements.js";
import { itemOutcomeKey } from "./import-checkpoints.js";
import {
    CASE_IMPORT_OUTCOMES as OUTCOMES,
    CASE_IMPORT_REASONS as REASONS,
    caseSummaryEntry,
} from "./import-summary.js";
import { PackageReadError } from "./package-errors.js";

/**
 * The import of a package's cases (#1463, epic #1460): each case envelope
 * (takeout-case-envelope/v1) becomes a case of the importing teacher.
 *
 * Each case is one transaction, which:
 * 1. locks the teacher's account FOR SHARE and stops the whole import with
 *    TEACHER_ACCOUNT_UNAVAILABLE when it is gone or anonymized
 *    (helpers/teacher-activity-writes.js);
 * 2. decides by UUID (epic decision 4):
 *    - a case of the teacher's with the package's UUID is left untouched:
 *      `already-present`;
 *    - a case of another teacher's with it: the case is created with the
 *      UUID derivedItemUuid(teacher, "case", package UUID):
 *      `imported-as-copy`. When the teacher already has a case with that
 *      UUID, the copy an earlier import of the same package made, it is
 *      left untouched: `already-present`. When another teacher has it, the
 *      case fails with `uuid-conflict`;
 *    - otherwise the case keeps the package's UUID: `imported`;
 * 3. writes the case row (private, owned by the teacher, `archived` and the
 *    times kept, no local lineage references, a lineage author that holds
 *    an email address dropped), its authors (order as in the
 *    envelope; an author with `isTeacher` linked to the teacher through the
 *    account's own author entry, named from the account), the tags the
 *    installation has (the rest dropped and reported), the videos and the
 *    documents;
 * 4. streams the PDF out of the package into the case's upload directory
 *    (`/uploads/cases/<id>/case.pdf`, served only through the protected
 *    uploads routes), and queues its render with the case. The package's
 *    representation and rendered pages are not imported (epic decision 5);
 * 5. stores the case's summary entry and local case in
 *    takeout_imports.item_outcomes (import-checkpoints.js), also for an
 *    `already-present` case.
 *
 * A failure of one case (an unknown license, a UUID conflict, a database or
 * file error) rolls back that case only and deletes the PDF it wrote; its
 * `failed` entry is then stored on its own, and the import goes on. A
 * failure that is not about one case stops the import: the account gone or
 * anonymized, the import cancelled (`signal`, or the import row gone), or
 * the package failing as it is read again (a PackageReadError: the file
 * changed after validation).
 *
 * An import run again after its lease ended reuses the stored entry of every
 * case an earlier run finished with and skips that case, so its summary is
 * the one an uninterrupted run would have recorded.
 */

export const CASE_IMPORT_ERROR_CODES = Object.freeze({
    // The teacher's account was deleted or anonymized during the import.
    TEACHER_ACCOUNT_UNAVAILABLE: "TEACHER_ACCOUNT_UNAVAILABLE",
    // The import was deleted while it ran (forgetting the account deletes
    // it); its progress report aborted the signal.
    IMPORT_CANCELLED:            "IMPORT_CANCELLED",
});

export function importStoppedError(code) {
    return Object.assign(new Error(`The takeout import stopped: ${code}.`), { code });
}

// A failure of one case, reported with its reason.
class CaseImportFailure extends Error {
    constructor(reason) {
        super(`The case could not be imported: ${reason}.`);
        this.reason = reason;
    }
}

const UNIQUE_VIOLATION = "23505";

/** Throws IMPORT_CANCELLED once the signal is aborted. */
export function throwIfCancelled(signal) {
    if (signal?.aborted) {
        throw importStoppedError(CASE_IMPORT_ERROR_CODES.IMPORT_CANCELLED);
    }
}

function casePdfPublicPath(caseId) {
    return `/uploads/cases/${caseId}/case.pdf`;
}

function textOrNull(value) {
    return typeof value === "string" ? value : null;
}

/**
 * @param {Object} options
 * @param {() => Promise<{ connect: () => Promise<object> }>} options.getPool - The
 *     database pool; each case runs on a client of its own.
 * @param {string} options.uploadsRoot - The absolute uploads root.
 * @param {(client: object) => object} [options.statements] - The statements
 *     on a client (case-import-statements.js), or a fake.
 * @param {Object} [options.logger]
 */
export function createCaseImporter({
    getPool,
    uploadsRoot,
    statements = caseImportStatements,
    logger = console,
}) {
    if (typeof getPool !== "function") {
        throw new TypeError("createCaseImporter needs getPool.");
    }
    const root = path.resolve(uploadsRoot);

    async function removeQuietly(absolutePath) {
        try {
            await fs.promises.rm(absolutePath, { force: true });
            await fs.promises.rmdir(path.dirname(absolutePath)).catch(() => {});
        } catch (error) {
            logger.warn("[takeout-import] Could not remove a case PDF.", error?.code);
        }
    }

    // Streams the PDF entry into the case's upload directory, hashing it as
    // the render job records it.
    async function writePdf(pkg, entryPath, publicPath, written) {
        const absolutePath = uploadPublicPathToAbsolute(publicPath, root);
        if (!absolutePath || !absolutePath.startsWith(`${root}${path.sep}`)) {
            throw new CaseImportFailure(REASONS.PDF_WRITE_FAILED);
        }
        const hash = createHash("sha256");
        let byteCount = 0;
        const measure = new Transform({
            transform(chunk, encoding, callback) {
                hash.update(chunk);
                byteCount += chunk.length;
                callback(null, chunk);
            },
        });
        try {
            await fs.promises.mkdir(path.dirname(absolutePath), { recursive: true });
            written.push(absolutePath);
            await pipeline(pkg.openEntryStream(entryPath), measure,
                fs.createWriteStream(absolutePath));
        } catch (error) {
            if (error instanceof PackageReadError) {
                throw error;
            }
            throw new CaseImportFailure(REASONS.PDF_WRITE_FAILED);
        }
        return { sha256: hash.digest("hex"), byteCount };
    }

    // The author entries of the case's authors, before its row, which names
    // its legacy author.
    async function authorEntries(db, plannedAuthors, teacher) {
        const entries = [];
        for (const author of plannedAuthors) {
            entries.push({ author, ...await db.authorEntry(author, teacher) });
        }
        return entries;
    }

    // Writes one new case in the open transaction.
    async function writeCase(db, { importRequest, pkg, packageCase, teacher, uuid, written }) {
        const { envelope } = packageCase;
        const reasons = [];

        const lineageLicense = textOrNull(envelope.lineage?.sourceLicenseCode);
        const licenseCode = textOrNull(envelope.licenseCode);
        const licenses = await db.knownLicenses([licenseCode, lineageLicense]);
        if (licenseCode !== null && !licenses.has(licenseCode)) {
            throw new CaseImportFailure(REASONS.LICENSE_UNKNOWN);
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
        const { tagIds, droppedTags } = classifyCaseTags(tags, await db.matchingTags(tags));
        if (droppedTags.length > 0) {
            reasons.push(REASONS.TAGS_DROPPED);
        }

        const plannedAuthors = planCaseAuthors(envelope.authors);
        const caseId = await db.nextCaseId();
        const pdfPath = packageCase.pdfPath ? casePdfPublicPath(caseId) : "";
        if (!packageCase.pdfPath) {
            reasons.push(REASONS.PDF_MISSING);
        }

        const entries = await authorEntries(db, plannedAuthors, teacher);
        const legacyAuthor = legacyAuthorOf(plannedAuthors);
        const legacyEntry = entries.find(entry => entry.author === legacyAuthor);
        const inserted = await db.insertCase({
            id:                  caseId,
            uuid,
            title:               envelope.title,
            authorFirstname:     legacyEntry?.firstname ?? null,
            authorLastname:      legacyEntry?.lastname ?? null,
            authorEmail:         legacyEntry?.email ?? null,
            pdfPath,
            creator:             teacher.id,
            licenseCode,
            attribution:         textOrNull(envelope.attribution),
            sourceTitle:         textOrNull(envelope.lineage?.sourceTitle),
            // No author emails: a v1 envelope may carry one here.
            sourceAuthor:        nameWithoutEmail(envelope.lineage?.sourceAuthor),
            sourceLicenseCode,
            rightsStatus:        envelope.rights?.status ?? null,
            licenseNotes:        textOrNull(envelope.rights?.licenseNotes),
            permissionStatement: textOrNull(envelope.rights?.permissionStatement),
            commercialSource:    textOrNull(envelope.rights?.commercialSource),
            languageCode,
            archived:            envelope.archived === true,
            createdAt:           textOrNull(envelope.createdAt),
            updatedAt:           textOrNull(envelope.updatedAt),
        });
        if (!inserted) {
            throw new CaseImportFailure(REASONS.UUID_CONFLICT);
        }
        for (const { author, authorId } of entries) {
            await db.linkAuthor({
                caseId,
                authorId,
                userId:  author.isTeacher ? teacher.id : null,
                order:   author.order,
                primary: author.primary,
            });
        }
        await db.insertTags(caseId, tagIds, teacher.id);
        await db.insertVideos(caseId, planCaseVideos(envelope.videos));
        await db.insertDocuments(caseId, planCaseDocuments(envelope.documents));

        if (packageCase.pdfPath) {
            const file = await writePdf(pkg, packageCase.pdfPath, pdfPath, written);
            await db.queueRender({
                caseId,
                pdfPath,
                ...file,
                metadata: { reason: "takeout_import", caseUuid: uuid, importId: importRequest.id },
            });
        }
        return { caseId, reasons, droppedTags };
    }

    // Decides what to do with one case and does it, in the open transaction.
    async function decideAndWrite(db, context) {
        const { importRequest, packageCase } = context;
        const teacher = await db.lockTeacher(importRequest.userId);
        if (!teacher) {
            throw importStoppedError(CASE_IMPORT_ERROR_CODES.TEACHER_ACCOUNT_UNAVAILABLE);
        }

        const existing = await db.findCaseByUuid(packageCase.caseUuid);
        if (existing && existing.creator === teacher.id) {
            return { outcome: OUTCOMES.ALREADY_PRESENT, caseId: existing.id, uuid: existing.uuid };
        }
        let uuid = packageCase.caseUuid;
        let outcome = OUTCOMES.IMPORTED;
        if (existing) {
            uuid = derivedItemUuid({
                userId:     teacher.id,
                kind:       IMPORT_ITEM_KINDS.CASE,
                sourceUuid: packageCase.caseUuid,
            });
            outcome = OUTCOMES.IMPORTED_AS_COPY;
            const copy = await db.findCaseByUuid(uuid);
            if (copy && copy.creator === teacher.id) {
                return { outcome: OUTCOMES.ALREADY_PRESENT, caseId: copy.id, uuid: copy.uuid };
            }
            if (copy) {
                throw new CaseImportFailure(REASONS.UUID_CONFLICT);
            }
        }
        const written = await writeCase(db, { ...context, teacher, uuid });
        return { outcome, uuid, ...written };
    }

    function outcomeOf(packageCase, result) {
        return {
            entry: caseSummaryEntry({
                sourceUuid:  packageCase.caseUuid,
                uuid:        result.uuid,
                title:       packageCase.envelope.title,
                outcome:     result.outcome,
                reasons:     result.reasons,
                droppedTags: result.droppedTags,
            }),
            local: result.outcome === OUTCOMES.FAILED
                ? null
                : { id: result.caseId, uuid: result.uuid },
        };
    }

    async function storeOutcome(db, importId, packageCase, outcome) {
        const key = itemOutcomeKey(IMPORT_ITEM_KINDS.CASE, packageCase.caseUuid);
        if (!await db.recordOutcome(importId, key, outcome)) {
            throw importStoppedError(CASE_IMPORT_ERROR_CODES.IMPORT_CANCELLED);
        }
    }

    // Stores a failed case's outcome after its rollback, on its own.
    async function storeFailure(pool, importRequest, packageCase, reason) {
        const outcome = outcomeOf(packageCase, { outcome: OUTCOMES.FAILED, reasons: [reason] });
        const client = await pool.connect();
        try {
            await storeOutcome(statements(client), importRequest.id, packageCase, outcome);
        } finally {
            client.release();
        }
        return outcome;
    }

    function isImportLevel(error) {
        return error instanceof PackageReadError || (typeof error?.code === "string"
            && Object.values(CASE_IMPORT_ERROR_CODES).includes(error.code));
    }

    // Imports one case and stores its outcome; resolves to that outcome.
    async function importOneCase(pool, { importRequest, pkg, packageCase }) {
        const written = [];
        const client = await pool.connect();
        let broken = false;
        let reason;
        try {
            await client.query("BEGIN");
            const db = statements(client);
            const outcome = outcomeOf(packageCase, await decideAndWrite(db,
                { importRequest, pkg, packageCase, written }));
            await storeOutcome(db, importRequest.id, packageCase, outcome);
            await client.query("COMMIT");
            return outcome;
        } catch (error) {
            try {
                await client.query("ROLLBACK");
            } catch {
                broken = true;
            }
            for (const absolutePath of written) {
                await removeQuietly(absolutePath);
            }
            if (isImportLevel(error)) {
                throw error;
            }
            if (error instanceof CaseImportFailure) {
                reason = error.reason;
            } else {
                reason = error?.code === UNIQUE_VIOLATION
                    && error?.constraint === "idx_ethical_cases_case_uuid"
                    ? REASONS.UUID_CONFLICT
                    : REASONS.WRITE_FAILED;
                // The code only: a database message may quote the case's values.
                logger.warn(`[takeout-import] A case of import ${importRequest.id} failed: `
                    + `${reason} (${error?.code ?? "no code"}).`);
            }
        } finally {
            client.release(broken);
        }
        return storeFailure(pool, importRequest, packageCase, reason);
    }

    /**
     * Imports the package's cases, in the package's order. A case whose
     * outcome an earlier run of the import stored is not imported again:
     * its stored outcome is reused.
     * @param {Object} options
     * @param {{ id: string, userId: number }} options.importRequest
     * @param {Object} options.pkg - readTakeoutPackage()'s result.
     * @param {AbortSignal} [options.signal]
     * @param {(entry: object) => Promise<void>} [options.onCaseDone] - Called
     *     after each case, stored ones included, with its summary entry (the
     *     pipeline reports progress there).
     * @returns {Promise<{
     *   entries: Array<object>,
     *   localCases: Map<string, { id: number, uuid: string, outcome: string }>,
     * }>} The summary entries, and the local case of each package case UUID
     *   that is not `failed`, for the designs step (#1464) to reconnect
     *   designs by `caseUuid`.
     */
    async function importCases({ importRequest, pkg, signal, onCaseDone = async () => {} }) {
        const pool = await getPool();
        const stored = await loadStoredOutcomes(pool, importRequest.id);
        const entries = [];
        const localCases = new Map();
        for (const packageCase of pkg.cases) {
            throwIfCancelled(signal);
            const key = itemOutcomeKey(IMPORT_ITEM_KINDS.CASE, packageCase.caseUuid);
            const { entry, local } = stored.get(key)
                ?? await importOneCase(pool, { importRequest, pkg, packageCase });
            entries.push(entry);
            if (local) {
                localCases.set(packageCase.caseUuid, {
                    id:      Number(local.id),
                    uuid:    local.uuid,
                    outcome: entry.outcome,
                });
            }
            await onCaseDone(entry);
        }
        return { entries, localCases };
    }

    async function loadStoredOutcomes(pool, importId) {
        const client = await pool.connect();
        try {
            const stored = await statements(client).loadOutcomes(importId);
            if (!stored) {
                throw importStoppedError(CASE_IMPORT_ERROR_CODES.IMPORT_CANCELLED);
            }
            return stored;
        } finally {
            client.release();
        }
    }

    return { importCases };
}
