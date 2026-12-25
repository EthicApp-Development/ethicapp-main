import crypto from "crypto";
import fs from "fs";

import { caseDocumentAuthor } from "../helpers/case-document-author.js";

/**
 * The pure parts of a PDF render (#1317): the digest of a file and the
 * case-document-representation/v1 manifest the worker writes. Apart from
 * the worker, which connects to the database and starts polling when it is
 * loaded, so that they can be tested.
 */

/**
 * The SHA-256 (hex) and byte count of a file, read as a stream so a large PDF
 * is never held in memory whole.
 * @param {string} filePath
 * @returns {Promise<{ sha256: string, byteCount: number }>}
 */
export async function digestFile(filePath) {
    const hash = crypto.createHash("sha256");
    let byteCount = 0;

    for await (const chunk of fs.createReadStream(filePath)) {
        hash.update(chunk);
        byteCount += chunk.length;
    }

    return { sha256: hash.digest("hex"), byteCount };
}

function isoTimestamp(value) {
    return value?.toISOString?.() || new Date(value).toISOString();
}

/**
 * The manifest of a rendered case PDF. Its source hash and byte count are the
 * digest of the file the worker rendered, never the job row's columns, which
 * may be null (jobs queued before the columns were filled, or queued again
 * when an author's email is erased) or stale. The author's names and email
 * are written only when they hold text (helpers/case-document-author.js,
 * #1455).
 * @param {object} input
 * @param {object} input.caseObj The `ethical_cases` row.
 * @param {object} input.job The claimed `pdf_render_jobs` row.
 * @param {{ sha256: string, byteCount: number }} input.source digestFile() of the rendered PDF.
 * @param {number} input.pageCount
 * @param {string} input.textContent
 * @param {Array<object>} input.images
 * @param {number} input.dpi
 * @param {Date} [input.now]
 * @returns {object}
 */
export function buildCaseDocumentManifest({
    caseObj,
    job,
    source,
    pageCount,
    textContent,
    images,
    dpi,
    now = new Date(),
}) {
    const generatedAt = now.toISOString();
    const textSha256 = crypto.createHash("sha256").update(textContent).digest("hex");

    return {
        schemaVersion: "case-document-representation/v1",
        kind:          "ethical_case_document",
        metadata:      {
            caseUuid: caseObj.case_uuid,
            title:    caseObj.title,
            author:   caseDocumentAuthor({
                firstname: caseObj.author_firstname,
                lastname:  caseObj.author_lastname,
                email:     caseObj.author_email,
            }),
            createdAt: isoTimestamp(caseObj.created_at),
            updatedAt: isoTimestamp(caseObj.updated_at),
            source:    {
                format:      "pdf",
                contentType: "application/pdf",
                sha256:      source.sha256,
                byteCount:   source.byteCount,
                pageCount,
                storagePath: job.source_path,
                packagePath: "source/case.pdf",
            },
            imageRepresentation: {
                status:     "completed",
                format:     "png",
                resolution: {
                    dpi,
                    unit: "dpi",
                },
                generatedAt,
                renderer: "poppler-utils pdftoppm",
            },
        },
        content: {
            text: {
                contentType: "text/plain",
                content:     textContent,
                extractedAt: generatedAt,
                extractor:   "poppler-utils pdftotext -layout",
                sha256:      textSha256,
            },
            images,
        },
    };
}
