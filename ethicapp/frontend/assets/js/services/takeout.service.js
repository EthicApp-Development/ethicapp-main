// The teacher UI's client for the takeout package of the teacher's own
// cases, designs and activities (#1303, epic #1296), and for the import of
// such a package (#1466, epic #1460). The APIs act on the session's account
// only (backend/controllers/takeout.js and takeout-imports.js); the
// download is served by #1302.

import { takeoutDownloadUrl } from "../helpers/takeout.js";

export const IMPERSONATION_NOT_ALLOWED = "IMPERSONATION_NOT_ALLOWED";

function requestOf(response, description) {
    const data = response?.data;
    if (data && typeof data === "object" && "request" in data) {
        return data.request ?? null;
    }
    throw new Error(`Unexpected ${description} response format.`);
}

// The multipart field the import route reads the package from.
export const TAKEOUT_IMPORT_FIELD = "package";

function latestImportOf(response) {
    const data = response?.data;
    if (data && typeof data === "object" && "import" in data) {
        const maxBytes = Number(data.maxBytes);
        return {
            import:   data.import ?? null,
            maxBytes: Number.isFinite(maxBytes) && maxBytes > 0 ? maxBytes : null,
        };
    }
    throw new Error("Unexpected takeout import status response format.");
}

export function TakeoutService($http) {
    return {
        // The teacher's latest request, whatever its status, or null.
        async getLatest() {
            return requestOf(await $http.get("/takeout"), "takeout status");
        },

        /**
         * Asks for a package. Resolves with `{ outcome, request }`:
         * "created" for a new request, "in_progress" for the one already
         * being built, and "impersonation" with no request when an
         * administrator viewing the account asked (403
         * IMPERSONATION_NOT_ALLOWED). Other failures reject with the HTTP
         * response.
         */
        async requestPackage() {
            try {
                const response = await $http.post("/takeout");
                return {
                    outcome: response?.data?.created === false ? "in_progress" : "created",
                    request: requestOf(response, "takeout request"),
                };
            } catch (error) {
                if (error?.status === 403 && error?.data?.code === IMPERSONATION_NOT_ALLOWED) {
                    return { outcome: "impersonation", request: null };
                }
                throw error;
            }
        },

        downloadUrl(id) {
            return takeoutDownloadUrl(id);
        },

        // The teacher's latest import, whatever its status, or null, and
        // the package size limit in bytes.
        async getLatestImport() {
            return latestImportOf(await $http.get("/takeout/imports/latest"));
        },

        /**
         * Uploads a package for an import. Resolves with the import the
         * server recorded; rejects with the HTTP response otherwise (see
         * takeoutImportUploadFailure in helpers/takeout-import.js).
         * `onProgress` receives the upload's progress events, outside the
         * digest. The browser sets the multipart Content-Type; the request
         * is same-origin, as the write check of teacher POSTs expects.
         * @param {File} file
         * @param {{ onProgress?: (event: ProgressEvent) => void }} [options]
         */
        async uploadImport(file, { onProgress } = {}) {
            const body = new FormData();
            body.append(TAKEOUT_IMPORT_FIELD, file, file?.name);
            const response = await $http.post("/takeout/imports", body, {
                headers:             { "Content-Type": undefined },
                transformRequest:    data => data,
                uploadEventHandlers: onProgress ? { progress: onProgress } : {},
            });
            const created = response?.data?.import;
            if (!created || typeof created !== "object") {
                throw new Error("Unexpected takeout import response format.");
            }
            return created;
        },
    };
}
