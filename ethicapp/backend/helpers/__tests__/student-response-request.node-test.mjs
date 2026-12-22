// The request of POST /activities/:id/response and the localized refusals of
// invalid responses (#1372): the `{ itemInstanceId, body }` request, the only
// one since #1380 removed the v1 body, and the mapping of the item type
// registry's errors to one message per locale, with no schema report.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
    RESPONSE_REQUEST_CODES,
    parseResponseRequest,
    responseMessageLocale,
    responseRefusal,
} from "../student-response-request.js";
import { validateResponse } from "../../services/item-types/index.js";

const DEFINITION = Object.freeze({
    q_text:                                "Q",
    l_pole:                                "L",
    r_pole:                                "R",
    points:                                7,
    just_required:                         true,
    justification_minimum_length_required: true,
    min_just_length:                       4,
});

function refusalOf(body, locale) {
    const { errors } = validateResponse({
        itemType:   "semantic-differential",
        definition: DEFINITION,
        body,
    });
    return responseRefusal(errors, { definition: DEFINITION, locale });
}

describe("parseResponseRequest", () => {
    it("reads the new body and passes the response body untouched", () => {
        const body = { value: "3", justification: null };

        assert.deepEqual(parseResponseRequest({ itemInstanceId: 12, body }), {
            ok:             true,
            itemInstanceId: 12,
            phaseId:        undefined,
            body,
        });
        assert.equal(parseResponseRequest({ itemInstanceId: "12", body, phaseId: 4 }).phaseId, 4);
    });

    it("refuses the new body without a positive itemInstanceId, in the request's locale", () => {
        for (const itemInstanceId of [undefined, 0, -1, "x", 1.5, ""]) {
            assert.deepEqual(parseResponseRequest({ itemInstanceId, body: {} }, "es_CL"), {
                ok:     false,
                status: 400,
                code:   RESPONSE_REQUEST_CODES.INVALID_REQUEST,
                error:  "Falta itemInstanceId o no es válido.",
            }, String(itemInstanceId));
        }
    });

    it("refuses a former v1 body, and a body that is not an object, as a missing item instance", () => {
        for (const payload of [
            { phaseId: 4, questionId: 12, value: 5, justification: "Because" },
            { questionId: 1 },
            { value: 1 },
            null,
            "x",
        ]) {
            assert.deepEqual(parseResponseRequest(payload), {
                ok:     false,
                status: 400,
                code:   RESPONSE_REQUEST_CODES.INVALID_REQUEST,
                error:  "Missing or invalid itemInstanceId.",
            }, JSON.stringify(payload));
        }
    });
});

describe("responseMessageLocale", () => {
    it("is es_CL only for a first language that is Spanish", () => {
        assert.equal(responseMessageLocale(["es-AR", "en"]), "es_CL");
        assert.equal(responseMessageLocale(["es"]), "es_CL");
        assert.equal(responseMessageLocale(["*", "es_CL"]), "es_CL");
        assert.equal(responseMessageLocale(["en-US", "es"]), "en_US");
        assert.equal(responseMessageLocale(["fr"]), "en_US");
        assert.equal(responseMessageLocale([]), "en_US");
        assert.equal(responseMessageLocale(undefined), "en_US");
    });
});

describe("responseRefusal", () => {
    it("gives a value of 0 and a value above the scale the same message", () => {
        for (const locale of ["en_US", "es_CL"]) {
            const below = refusalOf({ value: 0, justification: "one two three four" }, locale);
            const above = refusalOf({ value: 8, justification: "one two three four" }, locale);
            const missing = refusalOf({ justification: "one two three four" }, locale);
            const notInteger = refusalOf({ value: 2.5, justification: "one two three four" }, locale);
            assert.deepEqual(below, above);
            assert.deepEqual(below, missing);
            assert.deepEqual(below, notInteger);
        }
        assert.deepEqual(refusalOf({ value: 0 }, "en_US"), {
            status: 400,
            code:   RESPONSE_REQUEST_CODES.INVALID_RESPONSE,
            error:  "The value must be an integer between 1 and 7.",
        });
        assert.equal(refusalOf({ value: 8 }, "es_CL").error,
            "El valor debe ser un número entero entre 1 y 7.");
    });

    it("localizes the justification rules", () => {
        assert.equal(refusalOf({ value: 2 }, "en_US").error, "This item requires a justification.");
        assert.equal(refusalOf({ value: 2, justification: "  " }, "es_CL").error,
            "Este ítem requiere una justificación.");
        assert.equal(refusalOf({ value: 2, justification: "two words" }, "en_US").error,
            "The justification must contain at least 4 words.");
        assert.equal(refusalOf({ value: 2, justification: "two words" }, "es_CL").error,
            "La justificación debe tener al menos 4 palabras.");
    });

    it("gives every other schema violation a format message, without the report", () => {
        for (const body of [null, [], { value: 2, justification: null }, { value: 2, other: 1 }]) {
            const refused = refusalOf(body, "en_US");
            assert.deepEqual(refused, {
                status: 400,
                code:   RESPONSE_REQUEST_CODES.INVALID_RESPONSE,
                error:  "The response does not have the expected format.",
            }, JSON.stringify(body));
        }
    });

    it("answers the item instance's own problems as ITEM_NOT_ANSWERABLE", () => {
        const unavailable = validateResponse({
            itemType: "rankable-list", definition: {}, body: {},
        });
        const invalidDefinition = validateResponse({
            itemType: "semantic-differential", definition: { points: 3 }, body: { value: 1 },
        });
        for (const { errors } of [unavailable, invalidDefinition, { errors: [] }]) {
            assert.deepEqual(responseRefusal(errors, { locale: "es_CL" }), {
                status: 400,
                code:   RESPONSE_REQUEST_CODES.ITEM_NOT_ANSWERABLE,
                error:  "Este ítem no acepta respuestas.",
            });
        }
    });

    it("falls back to the format message when the scale is unknown", () => {
        assert.equal(responseRefusal([{ code: "schema-violation", path: "body.value" }]).error,
            "The response does not have the expected format.");
    });
});
