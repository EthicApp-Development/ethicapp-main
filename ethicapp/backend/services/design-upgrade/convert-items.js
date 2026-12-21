// The items of a v2 phase built from a v1 phase: one semantic-differential/v1
// item per question, and one rankable-list/v1 item per ranking phase, whose
// elements are the phase's roles.
import { TEXT_CONTENT_TYPES } from "../../../common/modules/text-content-types.js";
import {
    RANKABLE_LIST_SCHEMA,
    RANKABLE_LIST_TYPE,
    SEMANTIC_DIFFERENTIAL_SCHEMA,
    SEMANTIC_DIFFERENTIAL_TYPE,
    DEFAULT_SCALE_POINTS,
} from "./design-v2-contract.js";
import {
    asBoolean,
    isAbsent,
    isPlainObject,
    readBoolean,
    readInteger,
    readString,
    warnUnknownFields,
} from "./field-readers.js";
import { UPGRADE_WARNING_CODES as CODES } from "./upgrade-warnings.js";

const QUESTION_FIELDS = ["q_text", "q_text_content_type", "ans_format"];
const ANSWER_FORMAT_FIELDS = [
    "l_pole",
    "r_pole",
    "values",
    "just_required",
    "justification_minimum_length_required",
    "min_just_length",
];
const ROLE_FIELDS = [
    "name",
    "type",
    "wc",
    "justification_required",
    "justification_minimum_length_required",
];
const ROLE_TYPES = ["role", "order"];

/**
 * The minimum justification length of a question. Without a justification
 * the runtime never applied it, so a minimum there is cleared, with a
 * warning: the v1 editor accepted it, and the v2 rules would call the design
 * incomplete for it (`minimum-length-without-justification`).
 * @param {boolean} justRequired
 * @param {{ justification_minimum_length_required: boolean, min_just_length: number }} minimum
 * @returns {{ justification_minimum_length_required: boolean, min_just_length: number }}
 */
function justificationMinimum(justRequired, minimum, path, log) {
    if (justRequired) {
        return minimum;
    }
    const cleared = { justification_minimum_length_required: false, min_just_length: 0 };
    for (const [field, replacement] of Object.entries(cleared)) {
        if (minimum[field] !== replacement) {
            log.add(CODES.JUSTIFICATION_MINIMUM_CLEARED, [...path, field], {
                value: minimum[field],
                replacement,
            });
        }
    }
    return cleared;
}

function answerFormatOf(question, path, log) {
    if (isPlainObject(question.ans_format)) {
        return question.ans_format;
    }
    if (!isAbsent(question, "ans_format")) {
        log.add(CODES.FIELD_REPAIRED, [...path, "ans_format"], {
            value:       question.ans_format,
            replacement: {},
        });
    }
    return {};
}

/**
 * A semantic-differential/v1 item from a v1 question. The scale size
 * (`values`) becomes `points`; the other fields keep their v1 names.
 *
 * @param {object} question A v1 question (`phase.questions[n]`).
 * @param {Array<string|number>} path The question's path in the input.
 * @param {{ newKey: () => string, log: object }} context
 */
export function semanticDifferentialItem(question, path, { newKey, log }) {
    warnUnknownFields(question, QUESTION_FIELDS, [], path, log);
    const formatPath = [...path, "ans_format"];
    const format = answerFormatOf(question, path, log);
    warnUnknownFields(format, ANSWER_FORMAT_FIELDS, [], formatPath, log);

    const definition = { q_text: readString(question, "q_text", path, log) };
    if (TEXT_CONTENT_TYPES.includes(question.q_text_content_type)) {
        definition.q_text_content_type = question.q_text_content_type;
    } else if (!isAbsent(question, "q_text_content_type")) {
        // Optional in v2; an unknown value is read as text/plain at runtime.
        log.add(CODES.FIELD_DROPPED, [...path, "q_text_content_type"], {
            value: question.q_text_content_type,
        });
    }
    definition.l_pole = readString(format, "l_pole", formatPath, log);
    definition.r_pole = readString(format, "r_pole", formatPath, log);
    definition.points = readInteger(format, "values", formatPath, log, {
        fallback: DEFAULT_SCALE_POINTS,
        min:      0,
    });
    const justRequired = readBoolean(format, "just_required", formatPath, log);
    const minJustLength = readInteger(format, "min_just_length", formatPath, log, {
        fallback: 0,
        min:      0,
    });
    const minimumRequired = readBoolean(
        format,
        "justification_minimum_length_required",
        formatPath,
        log,
        justRequired && minJustLength > 0,
    );
    definition.just_required = justRequired;
    Object.assign(definition, justificationMinimum(justRequired, {
        justification_minimum_length_required: minimumRequired,
        min_just_length:                       minJustLength,
    }, formatPath, log));

    return {
        key:              newKey(),
        type:             SEMANTIC_DIFFERENTIAL_TYPE,
        definitionSchema: SEMANTIC_DIFFERENTIAL_SCHEMA,
        definition,
    };
}

/**
 * An element of a rankable list from a v1 role, with the justification the
 * v1 runtime applied (rankingItems in helpers/phase-items-helper.js, until
 * #1371): a
 * role with a `type` is justified, in order when the type is "order", with
 * `wc` as the minimum length. `justification_required` and
 * `justification_minimum_length_required` are not read at runtime; a warning
 * records each one that disagrees with what is kept, a string read as
 * PostgreSQL reads a boolean (asBoolean).
 */
function rankableElement(role, path, { newKey, log }) {
    warnUnknownFields(role, ROLE_FIELDS, [], path, log);
    const roleType = role.type ?? null;
    if (roleType !== null && !ROLE_TYPES.includes(roleType)) {
        log.add(CODES.RANKING_ROLE_TYPE_UNKNOWN, [...path, "type"], { value: roleType });
    }
    const justRequired = roleType !== null;
    const minJustLength = readInteger(role, "wc", path, log, { fallback: 0, min: 0 });

    const flags = {
        justification_required:                justRequired,
        justification_minimum_length_required: justRequired && minJustLength > 0,
    };
    for (const [field, kept] of Object.entries(flags)) {
        const stored = asBoolean(role[field]);
        if (stored !== null && stored !== kept) {
            log.add(CODES.RANKING_JUSTIFICATION_IGNORED, [...path, field], {
                value: role[field],
                kept,
            });
        }
    }

    return {
        key:             newKey(),
        name:            readString(role, "name", path, log),
        just_required:   justRequired,
        justify_order:   roleType === "order",
        min_just_length: minJustLength,
    };
}

/**
 * The rankable-list/v1 item of a ranking phase.
 *
 * @param {Array<unknown>} roles The roles to convert.
 * @param {Array<string|number>} rolesPath Their path in the input.
 * @param {{ newKey: () => string, log: object }} context
 * @param {{ q_text?: string, q_text_content_type?: string }} [prompt] The
 *   phase's question, shown above the list.
 */
export function rankableListItem(roles, rolesPath, context, prompt = {}) {
    const key = context.newKey();
    const elements = [];
    roles.forEach((role, index) => {
        if (!isPlainObject(role)) {
            context.log.add(CODES.ITEM_DROPPED, [...rolesPath, index], { value: role });
            return;
        }
        elements.push(rankableElement(role, [...rolesPath, index], context));
    });
    return {
        key,
        type:             RANKABLE_LIST_TYPE,
        definitionSchema: RANKABLE_LIST_SCHEMA,
        definition:       { ...prompt, elements },
    };
}
