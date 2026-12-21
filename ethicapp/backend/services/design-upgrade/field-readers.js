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

// The spellings PostgreSQL's boolean input accepts (boolin), each with the
// shortest prefix it also accepts: "t", "tr" and "tru" read as true, but "o"
// is neither "on" nor "off".
const POSTGRES_BOOLEAN_WORDS = Object.freeze([
    { word: "true", shortest: 1, value: true },
    { word: "yes", shortest: 1, value: true },
    { word: "on", shortest: 2, value: true },
    { word: "1", shortest: 1, value: true },
    { word: "false", shortest: 1, value: false },
    { word: "no", shortest: 1, value: false },
    { word: "off", shortest: 2, value: false },
    { word: "0", shortest: 1, value: false },
]);

// The whitespace boolin skips around the value (C's isspace).
const ASCII_SPACE_AROUND = /^[ \t\n\v\f\r]+|[ \t\n\v\f\r]+$/gu;

/**
 * A string read as PostgreSQL reads it as a boolean, which is how the v1
 * runtime read a design's booleans: the phase's `anon` and `chat` columns and
 * the items' `justify` column take the design's value as sent
 * (helpers/phase-start-helper.js, helpers/phase-items-helper.js). Surrounding
 * ASCII whitespace is ignored and case does not matter; `true`, `yes`, `on`, `1`
 * and their unique prefixes are true, `false`, `no`, `off`, `0` and theirs
 * are false.
 * @param {string} text
 * @returns {boolean|null} null when PostgreSQL refuses the string.
 */
export function parsePostgresBoolean(text) {
    const trimmed = text.replace(ASCII_SPACE_AROUND, "").toLowerCase();
    const match = POSTGRES_BOOLEAN_WORDS.find(({ word, shortest }) => trimmed.length >= shortest
        && word.startsWith(trimmed));
    return match === undefined ? null : match.value;
}

/**
 * A value as a boolean: itself when it is one, a string as PostgreSQL reads
 * it (parsePostgresBoolean), and null for anything else.
 * @param {unknown} value
 * @returns {boolean|null}
 */
export function asBoolean(value) {
    if (typeof value === "boolean") {
        return value;
    }
    return typeof value === "string" ? parsePostgresBoolean(value) : null;
}

/**
 * A field read as a boolean: a boolean, or a string PostgreSQL reads as one
 * (asBoolean), with a warning. Anything else becomes `fallback`.
 */
export function readBoolean(source, field, path, log, fallback = false) {
    return settle({
        source, field, path, log, fallback,
        accept: value => {
            const boolean = asBoolean(value);
            return { ok: boolean !== null, value: boolean };
        },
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
