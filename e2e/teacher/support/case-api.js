// Cases through the application's own HTTP API: the cases a test starts from,
// made with a small generated PDF as the case form sends them, and the stored
// state a test checks after acting in the browser. Requests use the teacher's
// signed-in request context. The designs tests use `createCase` and `getCase`
// through support/design-api.js.
import { expect } from "@playwright/test";
import * as activityApi from "./activity-api.js";

async function json(response, label) {
    if (!response.ok()) {
        throw new Error(`${label} answered ${response.status()}: ${await response.text()}`);
    }
    return response.json();
}

/**
 * The smallest well-formed PDF with `pageCount` blank pages, so the render
 * worker has a real document to convert.
 */
export function blankPdf(pageCount = 1) {
    const pageIds = Array.from({ length: pageCount }, (_, index) => index + 3);
    const kids = pageIds.map(id => `${id} 0 R`).join(" ");
    const objects = [
        "<< /Type /Catalog /Pages 2 0 R >>",
        `<< /Type /Pages /Kids [${kids}] /Count ${pageCount} >>`,
        ...pageIds.map(() =>
            "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << >> >>"),
    ];
    let text = "%PDF-1.4\n";
    const offsets = objects.map((object, index) => {
        const offset = text.length;
        text += `${index + 1} 0 obj\n${object}\nendobj\n`;
        return offset;
    });
    const xref = text.length;
    text += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
    text += offsets.map(offset => `${String(offset).padStart(10, "0")} 00000 n \n`).join("");
    text += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
    return Buffer.from(text, "latin1");
}

/** A PDF as a file input or a multipart field takes it. */
export function pdfFile(pageCount = 1, name = "case.pdf") {
    return { name, mimeType: "application/pdf", buffer: blankPdf(pageCount) };
}

// The author the suite's cases are written by.
export const SUITE_AUTHOR = Object.freeze({
    authorFirstname: "Teacher",
    authorLastname:  "Suite",
    authorEmail:     "teacher-suite@example.com",
});

/**
 * Creates a case of the teacher's with a PDF of `pages` blank pages, as the
 * case form does; resolves with its id. By default a private case in
 * Spanish, under CC BY 4.0, the teacher's own work, by `SUITE_AUTHOR`.
 */
export async function createCase(teacher, title, {
    visibility = "private",
    languageCode = "es_CL",
    licenseCode = "CC-BY-4.0",
    rightsStatus = "own_work",
    authors = [SUITE_AUTHOR],
    tagIds = null,
    attributionText = null,
    pages = 1,
} = {}) {
    const multipart = {
        title,
        authors:       JSON.stringify(authors),
        visibility,
        license_code:  licenseCode,
        rights_status: rightsStatus,
        language_code: languageCode,
        pdf:           pdfFile(pages),
    };
    if (tagIds !== null) {
        multipart.tag_ids = JSON.stringify(tagIds);
    }
    if (attributionText !== null) {
        multipart.attribution_text = attributionText;
    }
    const body = await json(await teacher.post("/cases", { multipart }), "POST /cases");
    return body.result.id;
}

/** The stored case as GET /cases/:id answers it. */
export async function getCase(teacher, caseId) {
    const body = await json(await teacher.get(`/cases/${caseId}`), "GET /cases/:id");
    return body.result;
}

/** The status GET /cases/:id answers for the case, 404 when the teacher cannot read it. */
export async function caseStatus(teacher, caseId) {
    return (await teacher.get(`/cases/${caseId}`)).status();
}

/**
 * The teacher's cases as GET /cases lists them by `scope`: "own" (not
 * archived), "archived", or "public" (other teachers' shared cases).
 */
export async function listCases(teacher, scope = "own") {
    const body = await json(await teacher.get("/cases", { params: { scope } }), "GET /cases");
    return body.result;
}

/** The teacher's cases, in any scope of theirs, whose title is exactly `title`, newest first. */
export async function casesTitled(teacher, title) {
    const cases = [...await listCases(teacher, "own"), ...await listCases(teacher, "archived")];
    return cases.filter(caseItem => caseItem.title === title)
        .sort((left, right) => right.id - left.id);
}

/**
 * The teacher's newest own or archived case whose `field` is `sourceId`
 * ("originalCaseId", "importedFromCaseId"), once the server has it: the copy
 * an action in the browser just made.
 */
export async function newestCopyOf(teacher, sourceId, field = "originalCaseId") {
    const ownAndArchived = async () =>
        [...await listCases(teacher, "own"), ...await listCases(teacher, "archived")];
    const find = async () => (await ownAndArchived())
        .filter(caseItem => caseItem[field] === sourceId && caseItem.id !== sourceId)
        .sort((left, right) => right.id - left.id)[0] ?? null;
    await expect.poll(find).not.toBeNull();
    return find();
}

/** The case's document processing, as GET /cases/:id/document-processing answers it. */
export async function documentProcessing(teacher, caseId) {
    const body = await json(await teacher.get(`/cases/${caseId}/document-processing`),
        "GET /cases/:id/document-processing");
    return body.result.documentProcessing;
}

/**
 * Waits for the render worker to finish the case's PDF and resolves with its
 * document processing, `pageCount` pages rendered when given.
 */
export async function waitForRenderedPages(teacher, caseId, { pageCount, timeout = 60_000 } = {}) {
    await expect.poll(async () => {
        const processing = await documentProcessing(teacher, caseId);
        if (processing?.status !== "completed") {
            return processing?.status ?? null;
        }
        return pageCount === undefined || processing.pageCount === pageCount
            ? "completed"
            : `completed with ${processing.pageCount} pages`;
    }, { timeout, intervals: [500, 1000, 2000] }).toBe("completed");
    return documentProcessing(teacher, caseId);
}

/** The designs that use the case, as GET /cases/:id/uses answers it. */
export async function caseUses(teacher, caseId) {
    const body = await json(await teacher.get(`/cases/${caseId}/uses`), "GET /cases/:id/uses");
    return body.result;
}

/** Shares the case with other teachers ("public") or stops sharing it ("private"). */
export async function setCaseVisibility(teacher, caseId, visibility) {
    const body = await json(await teacher.patch(`/cases/${caseId}/visibility`, {
        data: { visibility },
    }), "PATCH /cases/:id/visibility");
    return body.result;
}

/** Archives or restores the case. */
export async function setCaseArchived(teacher, caseId, archived) {
    const body = await json(await teacher.patch(`/cases/${caseId}/archive`, {
        data: { archived },
    }), "PATCH /cases/:id/archive");
    return body.result;
}

/**
 * Saves a design of the suite (`twoPhaseDesign`) titled `title` that uses
 * the case; resolves with its id.
 */
export async function createDesignWithCase(teacher, caseId, title) {
    const body = await json(await teacher.post("/designs", {
        data: { design: activityApi.twoPhaseDesign(title), caseId },
    }), "POST /designs");
    return body.id;
}

/**
 * Puts the case in use: a design titled `title` uses it, and an activity of
 * that design is launched. Resolves with `{ designId, sessionId, code }`.
 */
export async function useCaseInLaunchedActivity(teacher, caseId, title) {
    const designId = await createDesignWithCase(teacher, caseId, title);
    const launched = await activityApi.launchActivity(teacher, {
        designId, name: title, description: `${title} activity`,
    });
    return { designId, ...launched };
}
