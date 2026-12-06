// A guard for `$translate.instant`, which the `translate` filter calls.
//
// Translation ids are names and never contain interpolation markup. An id
// that carries the start symbol is not a name, so it is returned as it is,
// as plain text, without reaching angular-translate.

function isMarkup(translationId, startSymbol) {
    return typeof translationId === "string" && translationId.includes(startSymbol);
}

// `instant` wrapped so that ids with the interpolation start symbol are not
// interpolated. Arrays of ids keep angular-translate's result shape: an
// object of id to translation.
export function guardTranslationInstant(instant, startSymbol = "{{") {
    return function guardedInstant(translationId, ...rest) {
        if (Array.isArray(translationId)) {
            const results = {};
            for (const id of translationId) {
                results[id] = guardedInstant.call(this, id, ...rest);
            }
            return results;
        }
        if (isMarkup(translationId, startSymbol)) {
            return translationId;
        }
        return instant.call(this, translationId, ...rest);
    };
}
