// Readers of v1 fields for the upgrade. Each one returns a value the v2 shape
// accepts and records a warning when it had to fill in or repair the field.
import { UPGRADE_WARNING_CODES as CODES } from "./upgrade-warnings.js";

export function isPlainObject(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function isAbsent(source, field) {
    return !Object.hasOwn(source, field) || source[field] === undefined;
}

function settle({ source, field, path, log, fallback, accept }) {
    const value = source[field];
    if (isAbsent(source, field)) {
        log.add(CODES.FIELD_DEFAULTED, [...path, field], { value: fallback });
        return fallback;
    }
    const accepted = accept(value);
    if (accepted.ok) {
        if (accepted.value !== value) {
            log.add(CODES.FIELD_REPAIRED, [...path, field], {
                value,
                replacement: accepted.value,
            });
        }
        return accepted.value;
    }
    log.add(CODES.FIELD_REPAIRED, [...path, field], { value, replacement: fallback });
    return fallback;
}

/**
 * A string field. Anything else becomes `fallback`.
 */
export function readString(source, field, path, log, fallback = "") {
    return settle({
        source, field, path, log, fallback,
        accept: value => ({ ok: typeof value === "string", value }),
    });
}

/**
 * A boolean field. Anything else becomes `fallback`.
 */
export function readBoolean(source, field, path, log, fallback = false) {
    return settle({
        source, field, path, log, fallback,
        accept: value => ({ ok: typeof value === "boolean", value }),
    });
}

/**
 * An integer field within [min, max]. A string holding such an integer is
 * read as the number, with a warning, as the runtime's `Number(...)` reads it.
 */
export function readInteger(source, field, path, log, {
    fallback,
    min = Number.MIN_SAFE_INTEGER,
    max = Number.MAX_SAFE_INTEGER,
}) {
    return settle({
        source, field, path, log, fallback,
        accept: value => {
            const number = typeof value === "string" && /^\s*-?\d+\s*$/u.test(value)
                ? Number(value)
                : value;
            const ok = Number.isSafeInteger(number) && number >= min && number <= max;
            return { ok, value: number };
        },
    });
}

/**
 * A field that holds one of `allowed`.
 */
export function readEnum(source, field, path, log, allowed, fallback) {
    return settle({
        source, field, path, log, fallback,
        accept: value => ({ ok: allowed.includes(value), value }),
    });
}

/**
 * Records a FIELD_DROPPED warning for each field of `source` that is neither
 * in `known` nor in `silent`.
 * @param {object} source
 * @param {Iterable<string>} known Fields the conversion reads.
 * @param {Iterable<string>} silent Fields dropped without a warning.
 */
export function warnUnknownFields(source, known, silent, path, log) {
    const expected = new Set([...known, ...silent]);
    for (const field of Object.keys(source)) {
        if (!expected.has(field)) {
            log.add(CODES.FIELD_DROPPED, [...path, field], { value: source[field] });
        }
    }
}
