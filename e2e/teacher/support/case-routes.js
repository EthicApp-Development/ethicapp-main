// Answers the cases pages' requests that the Compose stack cannot answer as a
// test needs, with `page.route`, at the HTTP level: whichever page sends
// them, AngularJS or React, gets the same answers.
//
// - YouTube and Google are never reached: video and document support, their
//   previews, and the saves that would check videos or documents on them.
// - A case of the teacher's is shown as another teacher's shared case: the
//   development seed has a single teacher (auth-backend/scripts/seed-users.js),
//   and the server refuses to import a teacher's own case.
// - A case's PDF is shown as still being rendered, without stopping the
//   render worker.
// - A case is shown with videos and documents, which the stack could only
//   store after checking them on YouTube and Google.
//
// Every other request, and everything else in an answer, is the server's.

// Pages and their routed transforms of GET /cases/:id and GET /cases.
const caseTransforms = new WeakMap();
const listTransforms = new WeakMap();

function pathOf(request) {
    return new URL(request.url()).pathname;
}

function isGet(request) {
    return request.method() === "GET";
}

// Fetches the server's answer and fulfills it as `change` leaves its JSON
// body. A request that cannot be fetched any more (the test ended, the page
// left) is dropped.
async function fulfillChanged(route, change) {
    let response;
    let body;
    try {
        response = await route.fetch();
        body = await response.json();
    } catch {
        return;
    }
    await route.fulfill({ response, json: (await change(body)) ?? body });
}

/**
 * Changes what GET /cases/:id answers for case `caseId`: `transform(result)`
 * returns the case the page receives (or changes it in place). Several
 * transforms of one case run in the order they were added.
 */
export async function routeCase(page, caseId, transform) {
    let transforms = caseTransforms.get(page);
    if (!transforms) {
        transforms = new Map();
        caseTransforms.set(page, transforms);
        await page.route(/\/cases\/\d+(\?.*)?$/, async route => {
            const request = route.request();
            const match = pathOf(request).match(/^\/cases\/(\d+)$/);
            const changes = match ? transforms.get(Number(match[1])) : null;
            if (!isGet(request) || !changes) {
                await route.fallback();
                return;
            }
            await fulfillChanged(route, body => {
                if (body?.result) {
                    for (const change of changes) {
                        body.result = change(body.result) ?? body.result;
                    }
                }
                return body;
            });
        });
    }
    transforms.set(caseId, [...transforms.get(caseId) ?? [], transform]);
}

/**
 * Changes what GET /cases answers for `scope` ("own", "archived",
 * "public"): `transform(cases)` returns the list the page receives.
 */
export async function routeCaseList(page, scope, transform) {
    let transforms = listTransforms.get(page);
    if (!transforms) {
        transforms = new Map();
        listTransforms.set(page, transforms);
        await page.route(/\/cases(\?.*)?$/, async route => {
            const request = route.request();
            const url = new URL(request.url());
            const listScope = url.searchParams.get("scope") || "own";
            const changes = transforms.get(listScope);
            if (!isGet(request) || url.pathname !== "/cases" || !changes) {
                await route.fallback();
                return;
            }
            await fulfillChanged(route, async body => {
                let cases = Array.isArray(body?.result) ? body.result : [];
                for (const change of changes) {
                    cases = (await change(cases)) ?? cases;
                }
                return { ...body, result: cases };
            });
        });
    }
    transforms.set(scope, [...transforms.get(scope) ?? [], transform]);
}

// Another teacher

/**
 * Shows the teacher's public case `caseId` as one another teacher, named
 * `author`, shares: "Shared by others" lists it, and its view takes the
 * teacher for a reader, not its author. Importing it makes a real copy on
 * the server through POST /cases/:id/duplicate, recorded as an import of the
 * case: the copy's `importedFromCaseId` is `caseId` wherever the page reads
 * it. Resolves with `{ copies }`, the ids of the copies imported so far.
 */
export async function routeCaseAsSharedByAnotherTeacher(page, { caseId, author }) {
    const [authorFirstname, ...lastNames] = author.split(" ");
    const authorLastname = lastNames.join(" ");
    const copies = new Set();
    const asAnotherTeachers = caseItem => ({
        ...caseItem,
        // No teacher of the stack has this id.
        creator:     -1,
        authorFirstname,
        authorLastname,
        authorEmail: "another-teacher@example.com",
        authors:     [{
            authorFirstname, authorLastname, authorEmail: "another-teacher@example.com",
            authorOrder: 1, isPrimary:   true,
        }],
    });
    const markCopies = cases => cases.map(caseItem => (copies.has(caseItem.id)
        ? { ...caseItem, importedFromCaseId: caseId }
        : caseItem));

    await routeCase(page, caseId, asAnotherTeachers);
    await routeCaseList(page, "public", async cases => {
        const response = await page.request.get(`/cases/${caseId}`);
        const shared = (await response.json()).result;
        return [asAnotherTeachers(shared), ...cases.filter(item => item.id !== caseId)];
    });
    await routeCaseList(page, "own", markCopies);
    await routeCaseList(page, "archived", markCopies);
    await page.route(new RegExp(`/cases/${caseId}/import$`), async route => {
        const request = route.request();
        if (request.method() !== "POST") {
            await route.fallback();
            return;
        }
        let response;
        let body;
        try {
            response = await route.fetch({ url: request.url().replace(/\/import$/, "/duplicate") });
            body = await response.json();
        } catch {
            return;
        }
        if (response.ok() && body?.result?.id) {
            copies.add(body.result.id);
            body.result.importedFromCaseId = caseId;
        }
        await route.fulfill({ response, json: body });
    });
    return { copies };
}

// Document processing

/**
 * Shows case `caseId`'s PDF as still waiting to be rendered: GET /cases/:id
 * answers a pending render job and no rendered pages, and so does
 * GET /cases/:id/document-processing, which the pages poll.
 */
export async function routeCaseRenderPending(page, caseId) {
    const pending = processing => ({
        ...(processing ?? {}),
        status:      "pending",
        startedAt:   null,
        completedAt: null,
        pageCount:   null,
    });
    await routeCase(page, caseId, caseItem => ({
        ...caseItem,
        documentProcessing: pending(caseItem.documentProcessing),
        representations:    (caseItem.representations ?? [])
            .filter(representation => representation.rel !== "rendered-image"),
    }));
    await page.route(new RegExp(`/cases/${caseId}/document-processing$`), async route => {
        if (!isGet(route.request())) {
            await route.fallback();
            return;
        }
        await fulfillChanged(route, body => {
            if (body?.result) {
                body.result.documentProcessing = pending(body.result.documentProcessing);
            }
            return body;
        });
    });
}

// Videos and documents

/** A YouTube video id of the suite's: eleven characters, as YouTube's are. */
export function youtubeId(number) {
    return `E2Evideo${String(number).padStart(3, "0")}`;
}

/** The watch URL of a YouTube video id. */
export function youtubeUrl(videoId) {
    return `https://www.youtube.com/watch?v=${videoId}`;
}

/**
 * What POST /cases/videos/preview answers for an available, embeddable
 * video (controllers/case-videos.js).
 */
export function videoPreview(videoId, {
    title, channelTitle = "E2E Channel", durationSeconds = 125,
} = {}) {
    return {
        youtubeVideoId: videoId,
        url:            youtubeUrl(videoId),
        metadata:       {
            title:       title ?? `Video ${videoId}`,
            description: `Description of ${title ?? videoId}.`,
            channelTitle,
            durationSeconds,
        },
        availability: "available",
    };
}

/** A video of a case, as GET /cases/:id lists it with its metadata. */
export function caseVideo(videoId, position, options = {}) {
    const preview = videoPreview(videoId, options);
    return {
        youtubeVideoId: videoId,
        position,
        url:            preview.url,
        metadata:       { ...preview.metadata, availability: "available" },
    };
}

/** A Google Docs file id of the suite's, as Drive ids are (20 to 128 characters). */
export function googleDocumentId(number) {
    return `E2Edocument${String(number).padStart(12, "0")}`;
}

/** The URL a teacher pastes for a Google Docs document. */
export function googleDocumentUrl(documentId) {
    return `https://docs.google.com/document/d/${documentId}/edit`;
}

/**
 * The URL ethicapp keeps for a Google Docs document, which opens it:
 * `canonicalGoogleDocumentUrl` (ethicapp/common/modules/google-document-urls.js).
 */
export function googleDocumentOpeningUrl(documentId) {
    return `https://docs.google.com/document/d/${documentId}/preview`;
}

/**
 * What POST /cases/documents/preview answers for an available Google Docs
 * document (controllers/case-documents.js).
 */
export function documentPreview(documentId, { name } = {}) {
    return {
        kind:         "drive_file",
        product:      "document",
        id:           documentId,
        resourceKey:  null,
        url:          googleDocumentOpeningUrl(documentId),
        name:         name ?? `Document ${documentId}`,
        mimeType:     "application/vnd.google-apps.document",
        modifiedTime: "2026-11-02T15:04:05.000Z",
    };
}

/** A document of a case, as GET /cases/:id lists it with its availability. */
export function caseDocument(documentId, position, options = {}) {
    const preview = documentPreview(documentId, options);
    return {
        kind:         preview.kind,
        product:      preview.product,
        id:           preview.id,
        resourceKey:  null,
        position,
        url:          preview.url,
        availability: {
            status:       "available",
            name:         preview.name,
            mimeType:     preview.mimeType,
            modifiedTime: preview.modifiedTime,
        },
    };
}

/**
 * Shows case `caseId` with `videos` and `documents` (`caseVideo`,
 * `caseDocument`) as its material.
 */
export async function routeCaseMaterial(page, caseId, { videos = [], documents = [] } = {}) {
    await routeCase(page, caseId, caseItem => ({ ...caseItem, videos, documents }));
}

/**
 * Answers whether this installation can look videos up on YouTube
 * (GET /cases/videos/support) and documents up on Google
 * (GET /cases/documents/support).
 */
export async function routeMaterialSupport(page, { videos = true, documents = true } = {}) {
    await page.route(/\/cases\/videos\/support$/, route =>
        route.fulfill({ json: { enabled: videos } }));
    await page.route(/\/cases\/documents\/support$/, route =>
        route.fulfill({ json: { enabled: documents } }));
}

// The previews' error answers, by code, as the server sends them.
const PREVIEW_ERROR_STATUS = Object.freeze({
    invalid_url:    400,
    not_found:      404,
    private:        422,
    not_embeddable: 422,
    not_configured: 503,
    unavailable:    503,
    throttled:      429,
});

// Routes POST `path`, answering each pasted URL with its entry of `answers`:
// a preview body, or `{ error: code }`. Any other URL is "not_found".
async function routePreviews(page, path, answers) {
    const requested = [];
    await page.route(new RegExp(`${path}$`), async route => {
        const request = route.request();
        if (request.method() !== "POST") {
            await route.fallback();
            return;
        }
        const url = request.postDataJSON()?.url;
        requested.push(url);
        const answer = answers[url] ?? { error: "not_found" };
        if (answer.error) {
            await route.fulfill({
                status: PREVIEW_ERROR_STATUS[answer.error],
                json:   { status: "err", code: answer.error, message: answer.error },
            });
            return;
        }
        await route.fulfill({ json: answer });
    });
    return requested;
}

/**
 * Answers POST /cases/videos/preview from `answers`: pasted URL → a
 * `videoPreview` or `{ error: "not_found" }`. Resolves with the URLs the page
 * asked about, in order.
 */
export function routeVideoPreviews(page, answers) {
    return routePreviews(page, "/cases/videos/preview", answers);
}

/** Answers POST /cases/documents/preview, as `routeVideoPreviews` does. */
export function routeDocumentPreviews(page, answers) {
    return routePreviews(page, "/cases/documents/preview", answers);
}

// The thumbnails the video facades show come from YouTube: a blank image.
const BLANK_PNG = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
    "base64");

/** Answers every request to YouTube's and Google's hosts without reaching them. */
export async function routeOutsideHosts(page) {
    const hosts = "ytimg|youtube|youtube-nocookie|google|googleapis|gstatic";
    const outsideHosts = new RegExp(`^https://([a-z0-9-]+\\.)*(${hosts})\\.com/`);
    await page.route(outsideHosts,
        route => route.fulfill({ contentType: "image/png", body: BLANK_PNG }));
}

// Saves

/**
 * The fields of a multipart request, by name: a text field's value, or a
 * file's `{ filename, contentType, size }`.
 */
export function multipartFields(request) {
    const contentType = request.headers()["content-type"] ?? "";
    const boundary = contentType.match(/boundary=(?:"([^"]+)"|([^;]+))/);
    const body = request.postDataBuffer();
    if (!boundary || !body) {
        return {};
    }
    const fields = {};
    const delimiter = `--${boundary[1] ?? boundary[2]}`;
    for (const part of body.toString("latin1").split(delimiter).slice(1, -1)) {
        const separator = part.indexOf("\r\n\r\n");
        const headers = part.slice(0, separator);
        const content = part.slice(separator + 4, -2);
        const name = headers.match(/name="([^"]*)"/)?.[1];
        const filename = headers.match(/filename="([^"]*)"/)?.[1];
        if (name === undefined) {
            continue;
        }
        fields[name] = filename === undefined
            ? Buffer.from(content, "latin1").toString("utf8")
            : {
                filename,
                contentType: headers.match(/Content-Type:\s*([^\r\n]+)/i)?.[1] ?? null,
                size:        content.length,
            };
    }
    return fields;
}

/**
 * Answers the case form's saves itself, so a save with videos or documents
 * never reaches the server, which would check them on YouTube and Google:
 * POST /cases (a new case, answered as case `answerId`) and PATCH /cases/:id
 * (answered with the case as the server has it, with the saved title).
 * Resolves with the list of saves sent, each `{ method, path, fields }`
 * (`multipartFields`).
 */
export async function stubCaseSaves(page, { answerId = 0 } = {}) {
    const saves = [];
    await page.route(/\/cases(\/\d+)?$/, async route => {
        const request = route.request();
        const path = pathOf(request);
        const isCreate = request.method() === "POST" && path === "/cases";
        const isUpdate = request.method() === "PATCH" && /^\/cases\/\d+$/.test(path);
        if (!isCreate && !isUpdate) {
            await route.fallback();
            return;
        }
        const fields = multipartFields(request);
        // A save is listed once answered, so a test that waits for it ends
        // after its answer.
        if (isCreate) {
            await route.fulfill({
                status: 201,
                json:   {
                    status: "ok",
                    result: { id: answerId, title: fields.title, videos: [], documents: [] },
                },
            });
        } else {
            const stored = await page.request.get(path);
            const result = { ...(await stored.json()).result, title: fields.title };
            await route.fulfill({
                json: {
                    status: "ok",
                    result: { ...result, affectedDesignIds: [], designsKeepingAccess: 0 },
                },
            });
        }
        saves.push({ method: request.method(), path, fields });
    });
    return saves;
}
