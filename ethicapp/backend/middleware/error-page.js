// The backend's last handlers (#1623): a request no route answered becomes a
// 404, and every error ends on views/error.ejs, a page of its own with no
// layout and no script, translated on the server from the teacher catalogs
// in the request's language. It answers every request with HTML, as the
// handler it replaced did, whatever the request accepts.
import { resolveRequestLocale } from "../helpers/request-locale.js";
import { teacherTranslator } from "../helpers/teacher-catalogs.js";

/** The catalog key of each status's message. */
export const ERROR_MESSAGE_KEYS = Object.freeze({
    400: "400_bad_request",
    401: "401_unauthorized",
    403: "403_forbidden",
    404: "404_not_found",
    500: "500_internal_server_error",
});

/** The message of any other status. */
export const UNKNOWN_ERROR_MESSAGE_KEY = "xxx_unknown_error";

/** The keys of the page's links, to sign in and to register. */
export const ERROR_PAGE_LINK_KEYS = Object.freeze({ signIn: "login", register: "register" });

const HTML_LANGUAGES = Object.freeze({ es_CL: "es-CL", en_US: "en-US" });

/** The error's HTTP status when it is an error status, else 500. */
export function errorStatus(error) {
    const status = Number(error?.status ?? error?.statusCode);
    return Number.isInteger(status) && status >= 400 && status <= 599 ? status : 500;
}

/** Turns a request no route answered into a 404 for the error handler. */
export function notFound(req, res, next) {
    console.log(`[404 error] Request path: '${req.path}'`);
    const error = new Error("Not Found");
    error.status = 404;
    next(error);
}

/**
 * The error handler. `resolveLocale(req)` gives "es_CL" or "en_US", and
 * `translatorFor(locale)` the catalog's `t(key)`; both are replaceable for
 * tests.
 */
export function createErrorPageHandler({
    resolveLocale = resolveRequestLocale,
    translatorFor = teacherTranslator,
} = {}) {
    // Express knows an error handler by its four parameters.
    return async function errorPage(error, req, res, next) {
        const status = errorStatus(error);
        console.error(`GENERIC ERROR HANDLER: Status ${status}, Message: ${
            error?.message || "No message available"}`);

        if (res.headersSent) {
            return next(error);
        }

        let locale = "en_US";
        try {
            locale = await resolveLocale(req);
        } catch (localeError) {
            console.warn("[error-page] Could not resolve the request's locale.",
                localeError?.message);
        }

        const t = translatorFor(locale);
        res.status(status)
            .set("Content-Language", HTML_LANGUAGES[locale])
            .render("error", {
                layout:        false,
                lang:          HTML_LANGUAGES[locale],
                message:       t(ERROR_MESSAGE_KEYS[status] ?? UNKNOWN_ERROR_MESSAGE_KEY),
                signInLabel:   t(ERROR_PAGE_LINK_KEYS.signIn),
                registerLabel: t(ERROR_PAGE_LINK_KEYS.register),
            });
    };
}

export const errorPage = createErrorPageHandler();
