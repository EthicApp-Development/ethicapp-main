// The teacher UI's client for the takeout package of the teacher's own
// cases, designs and activities (#1303, epic #1296). The API acts on the
// session's account only (backend/controllers/takeout.js); the download is
// served by #1302.

import { takeoutDownloadUrl } from "../helpers/takeout.js";

export const IMPERSONATION_NOT_ALLOWED = "IMPERSONATION_NOT_ALLOWED";

function requestOf(response, description) {
    const data = response?.data;
    if (data && typeof data === "object" && "request" in data) {
        return data.request ?? null;
    }
    throw new Error(`Unexpected ${description} response format.`);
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
    };
}
