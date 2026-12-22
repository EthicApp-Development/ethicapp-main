import { RESPONSE_ERROR_CODES } from "../services/item-types/item-type-errors.js";

// The request of POST /activities/:id/response (#1372, epic #1364) and the
// localized messages of the responses it refuses.
//
// The request body is `{ itemInstanceId, body }`: the item instance answered
// and the response body, whose schema the item's type implies (for a
// semantic differential, `semantic-differential-response/v1`). The body is
// passed to the item type registry untouched (validateResponse), so a value
// sent as a string or a justification sent as null is refused, as the
// schema says. An optional `phaseId` names the phase the participant loaded,
// as before (student-response-policy.js).
//
// Legacy adapter (#1377 removes it). Until the student app renders items by
// type, it posts the v1 body `{ phaseId, questionId, value, justification }`,
// where `questionId` is now the item instance id (the task id of its state,
// student-item-state.js). A body without `itemInstanceId` and `body` is read
// that way: `value` and `justification` become the response body, and an
// empty justification (missing, null or "") is dropped, so the strict schema
// accepts the app's empty field. Anything else is passed as it came.

export const RESPONSE_REQUEST_CODES = Object.freeze({
    // The request names no item instance.
    INVALID_REQUEST:     "INVALID_REQUEST",
    // The participant's response does not meet the item's schema or rules.
    INVALID_RESPONSE:    "INVALID_RESPONSE",
    // The item instance cannot take responses: its type is not available, or
    // its definition is not valid. Not the participant's doing.
    ITEM_NOT_ANSWERABLE: "ITEM_NOT_ANSWERABLE",
});

export const SUPPORTED_LOCALES = Object.freeze(["es_CL", "en_US"]);

const MESSAGES = Object.freeze({
    en_US: Object.freeze({
        missingItemInstance: "Missing or invalid itemInstanceId.",
        missingQuestion:     "Missing or invalid questionId.",
        invalidValue:        ({ maximum }) =>
            `The value must be an integer between 1 and ${maximum}.`,
        justificationRequired: "This item requires a justification.",
        justificationTooShort: ({ minimum }) =>
            `The justification must contain at least ${minimum} words.`,
        invalidFormat: "The response does not have the expected format.",
        notAnswerable: "This item does not accept responses.",
    }),
    es_CL: Object.freeze({
        missingItemInstance: "Falta itemInstanceId o no es válido.",
        missingQuestion:     "Falta questionId o no es válido.",
        invalidValue:        ({ maximum }) =>
            `El valor debe ser un número entero entre 1 y ${maximum}.`,
        justificationRequired: "Este ítem requiere una justificación.",
        justificationTooShort: ({ minimum }) =>
            `La justificación debe tener al menos ${minimum} palabras.`,
        invalidFormat: "La respuesta no tiene el formato esperado.",
        notAnswerable: "Este ítem no acepta respuestas.",
    }),
});

// The registry's codes that come from the item instance, not from the
// participant (item-type-errors.js).
const ITEM_PROBLEM_CODES = new Set([
    RESPONSE_ERROR_CODES.UNKNOWN_TYPE,
    RESPONSE_ERROR_CODES.UNAVAILABLE_TYPE,
    RESPONSE_ERROR_CODES.RESPONSE_SCHEMA_MISMATCH,
    RESPONSE_ERROR_CODES.INVALID_DEFINITION,
]);

function positiveInteger(value) {
    const number = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
    return Number.isSafeInteger(number) && number > 0 ? number : null;
}

/**
 * The locale of the messages for a request, by the canonical rule
 * (AGENTS.md): Spanish (`es`, `es-*`, `es_*`) is `es_CL`, anything else
 * `en_US`, from the first language the request accepts.
 * @param {string[]} acceptedLanguages - `req.acceptsLanguages()`.
 * @returns {"es_CL"|"en_US"}
 */
export function responseMessageLocale(acceptedLanguages = []) {
    const first = (Array.isArray(acceptedLanguages) ? acceptedLanguages : [])
        .find(language => typeof language === "string" && language !== "*");
    return /^es(?:[-_]|$)/iu.test(String(first ?? "").trim()) ? "es_CL" : "en_US";
}

function messagesOf(locale) {
    return MESSAGES[locale] ?? MESSAGES.en_US;
}

// Legacy: the response body of a v1 request (#1377 removes it).
function legacyResponseBody(payload) {
    const body = {};
    if (payload.value !== undefined) {
        body.value = payload.value;
    }
    const { justification } = payload;
    if (justification !== undefined && justification !== null && justification !== "") {
        body.justification = justification;
    }
    return body;
}

/**
 * Reads a request body of POST /activities/:id/response.
 *
 * @param {unknown} payload - `req.body`.
 * @param {"es_CL"|"en_US"} [locale="en_US"]
 * @returns {{ ok: true, itemInstanceId: number, phaseId: unknown, body: unknown,
 *     legacy: boolean } | { ok: false, status: 400, code: string, error: string }}
 *     `phaseId` is passed to the response policy as it came.
 */
export function parseResponseRequest(payload, locale = "en_US") {
    const messages = messagesOf(locale);
    const request = payload && typeof payload === "object" ? payload : {};
    const refused = error => ({
        ok:     false,
        status: 400,
        code:   RESPONSE_REQUEST_CODES.INVALID_REQUEST,
        error,
    });

    if (Object.hasOwn(request, "itemInstanceId") || Object.hasOwn(request, "body")) {
        const itemInstanceId = positiveInteger(request.itemInstanceId);
        if (itemInstanceId === null) {
            return refused(messages.missingItemInstance);
        }
        return {
            ok:      true,
            itemInstanceId,
            phaseId: request.phaseId,
            body:    request.body,
            legacy:  false,
        };
    }

    // Legacy adapter (#1377 removes it): `questionId` is the item instance id.
    const itemInstanceId = positiveInteger(request.questionId);
    if (itemInstanceId === null) {
        return refused(messages.missingQuestion);
    }
    return {
        ok:      true,
        itemInstanceId,
        phaseId: request.phaseId,
        body:    legacyResponseBody(request),
        legacy:  true,
    };
}

function scaleMaximum(error, definition) {
    const maximum = Number(error.maximum ?? definition?.points);
    return Number.isSafeInteger(maximum) && maximum >= 1 ? maximum : null;
}

/**
 * The refusal of a response the item type registry did not accept
 * (validateResponse), with one localized message and no schema report.
 *
 * A value below the scale (a `schema-violation` of the schema's minimum) and
 * one above it (`value-out-of-scale`) get the same message, as do a missing
 * value and one that is not an integer. Errors that come from the item
 * instance are ITEM_NOT_ANSWERABLE; every other error is INVALID_RESPONSE,
 * with the message of the first error.
 *
 * @param {Array<{code: string, path: string, minimum?: number, maximum?: number}>} errors
 * @param {Object} options
 * @param {Object} [options.definition] - The item instance's definition.
 * @param {"es_CL"|"en_US"} [options.locale="en_US"]
 * @returns {{ status: 400, code: string, error: string }}
 */
export function responseRefusal(errors, { definition, locale = "en_US" } = {}) {
    const messages = messagesOf(locale);
    const list = Array.isArray(errors) ? errors : [];

    if (list.length === 0 || list.some(error => ITEM_PROBLEM_CODES.has(error?.code))) {
        return {
            status: 400,
            code:   RESPONSE_REQUEST_CODES.ITEM_NOT_ANSWERABLE,
            error:  messages.notAnswerable,
        };
    }

    const [first] = list;
    const invalid = error => ({
        status: 400,
        code:   RESPONSE_REQUEST_CODES.INVALID_RESPONSE,
        error,
    });

    if (first.code === RESPONSE_ERROR_CODES.VALUE_OUT_OF_SCALE || first.path === "body.value") {
        const maximum = scaleMaximum(first, definition);
        return invalid(maximum === null
            ? messages.invalidFormat
            : messages.invalidValue({ maximum }));
    }
    if (first.code === RESPONSE_ERROR_CODES.JUSTIFICATION_REQUIRED) {
        return invalid(messages.justificationRequired);
    }
    if (first.code === RESPONSE_ERROR_CODES.JUSTIFICATION_TOO_SHORT) {
        return invalid(messages.justificationTooShort({ minimum: first.minimum }));
    }
    return invalid(messages.invalidFormat);
}
