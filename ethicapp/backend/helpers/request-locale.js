// The language the server answers a request in, by the canonical locale rule
// of AGENTS.md (section 9): Spanish only when the locale is Spanish, English
// otherwise. The external services listing (#728, #745) and the error page
// (#1623) take their language from here.
import * as config from "../config/database.config.js";
import { execSQL, param } from "../db/rest-pg-2.js";
import { describeError } from "./log-safety.js";

/** "es_CL" for `es`, `es-*` and `es_*` in any letter case; "en_US" otherwise. */
export function normalizeLocale(value) {
    return /^es(?:[-_]|$)/iu.test(String(value || "").trim()) ? "es_CL" : "en_US";
}

function hasText(value) {
    return typeof value === "string" && value.trim().length > 0;
}

/**
 * The first of these that is given, normalized: the `requestedLocale` a page
 * sends with the language it is showing, the user's stored
 * `preferredLocale`, or the first language of Accept-Language other than `*`.
 */
export function resolveLocale({ requestedLocale, preferredLocale, acceptedLanguages = [] }) {
    if (hasText(requestedLocale)) {
        return normalizeLocale(requestedLocale);
    }
    if (hasText(preferredLocale)) {
        return normalizeLocale(preferredLocale);
    }

    return normalizeLocale(acceptedLanguages.find(language => language !== "*"));
}

/**
 * The user's stored `preferred_locale`, or null when there is none or it
 * cannot be read: the caller then falls back to Accept-Language. The session
 * holds the user id only, so the locale is read from `users`.
 */
export async function loadPreferredLocale(userId) {
    try {
        const rows = await execSQL({
            dbcon:     config.dbconnString,
            sql:       "SELECT preferred_locale FROM users WHERE id = $1 LIMIT 1",
            sqlParams: [param("plain", userId)],
        });
        return rows[0]?.preferred_locale ?? null;
    } catch (error) {
        console.warn("[request-locale] Could not read the user's preferred locale.",
            describeError(error));
        return null;
    }
}

/**
 * The language of a request without a page locale: the signed-in user's
 * stored `preferred_locale`, whatever the role, else Accept-Language.
 * @param {import("express").Request} req
 * @param {{ loadPreferredLocale?: (userId: number) => Promise<string | null> }} [options]
 */
export async function resolveRequestLocale(req, {
    loadPreferredLocale: load = loadPreferredLocale,
} = {}) {
    const userId = req.session?.uid;
    return resolveLocale({
        preferredLocale:   userId == null ? null : await load(userId),
        acceptedLanguages: req.acceptsLanguages(),
    });
}
