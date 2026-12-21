// A v2 phase from a v1 phase: its settings, its items, the earlier phases
// whose responses it shows (as phase keys), and its AI service configuration
// with every item of the phase as context.
import { isValidPhaseDuration } from "../../helpers/phase-duration.js";
import { TEXT_CONTENT_TYPES } from "../../../common/modules/text-content-types.js";
import { rankableListItem, semanticDifferentialItem } from "./convert-items.js";
import {
    DEFAULT_TEAM_SIZE,
    GROUPING_ALGORITHMS,
    PHASE_MODES,
    V1_RANKING,
    V1_SEMANTIC_DIFFERENTIAL,
} from "./design-v2-contract.js";
import {
    asBoolean,
    isAbsent,
    isPlainObject,
    readBoolean,
    readEnum,
    readInteger,
    readString,
    warnUnknownFields,
} from "./field-readers.js";
import { UPGRADE_WARNING_CODES as CODES } from "./upgrade-warnings.js";

const PHASE_FIELDS = [
    "mode",
    "chat",
    "anonymous",
    "stdntAmount",
    "grouping_algorithm",
    "instructions",
    "instructionsContentType",
    "durationMinutes",
    "prevPhasesResponse",
    "externalServices",
    "questions",
    "roles",
    "q_text",
    "q_text_content_type",
    "randomize_item_order",
];
const EXTERNAL_SERVICES_FIELDS = ["enabledServiceIds", "configurations"];

function isEmptyArray(value) {
    return Array.isArray(value) && value.length === 0;
}

/**
 * The settings every v2 phase holds, individual phases included. The v1
 * editor deletes `chat`, `anonymous`, `stdntAmount` and `grouping_algorithm`
 * from an individual phase (phase-edition-helpers.js, updatePhaseType); they
 * are filled with values that read as the runtime reads the absent fields
 * (phaseColumns in helpers/phase-start-helper.js), with a warning.
 */
function phaseSettings(phase, path, log) {
    const mode = readEnum(phase, "mode", path, log, PHASE_MODES, "individual");
    const chat = readBoolean(phase, "chat", path, log);
    const anonymous = readBoolean(phase, "anonymous", path, log);
    const stdntAmount = readInteger(phase, "stdntAmount", path, log, {
        fallback: DEFAULT_TEAM_SIZE,
        min:      1,
    });
    const grouping = readEnum(phase, "grouping_algorithm", path, log, GROUPING_ALGORITHMS, null);
    return { mode, chat, anonymous, stdntAmount, grouping_algorithm: grouping };
}

/**
 * An optional text content type: kept when it is a known one, dropped with a
 * warning otherwise. A missing content type means text/plain.
 */
function optionalContentType(source, field, path, log) {
    if (isAbsent(source, field)) {
        return undefined;
    }
    if (TEXT_CONTENT_TYPES.includes(source[field])) {
        return source[field];
    }
    log.add(CODES.FIELD_DROPPED, [...path, field], { value: source[field] });
    return undefined;
}

/**
 * The instructions and their content type. A semantic differential phase
 * without instructions shows its legacy question (`q_text`) at runtime, as
 * text/plain (phaseInstructions in common/modules/text-content-types.js), so
 * that question becomes the instructions. A ranking phase's `q_text` is the
 * prompt of its rankable list instead (rankingPrompt).
 */
function phaseInstructions(phase, path, log, questionIsPrompt) {
    const question = !questionIsPrompt && typeof phase.q_text === "string" ? phase.q_text : "";
    if (!questionIsPrompt && !isAbsent(phase, "q_text") && typeof phase.q_text !== "string") {
        log.add(CODES.FIELD_DROPPED, [...path, "q_text"], { value: phase.q_text });
    }
    const result = {};
    if (typeof phase.instructions !== "string" && question !== "") {
        log.add(CODES.INSTRUCTIONS_FROM_QUESTION, [...path, "q_text"], { value: question });
        if (!isAbsent(phase, "instructions")) {
            log.add(CODES.FIELD_DROPPED, [...path, "instructions"], { value: phase.instructions });
        }
        if (!isAbsent(phase, "instructionsContentType")) {
            log.add(CODES.FIELD_DROPPED, [...path, "instructionsContentType"], {
                value: phase.instructionsContentType,
            });
        }
        result.instructions = question;
        return result;
    }
    if (question !== "") {
        log.add(CODES.FIELD_DROPPED, [...path, "q_text"], { value: question });
    }
    result.instructions = readString(phase, "instructions", path, log);
    const contentType = optionalContentType(phase, "instructionsContentType", path, log);
    if (contentType !== undefined) {
        result.instructionsContentType = contentType;
    }
    return result;
}

/**
 * A ranking phase's question (`q_text`, with its content type if it has one),
 * shown above the list: the prompt of its rankable list.
 */
function rankingPrompt(phase, path, log) {
    const prompt = {};
    if (typeof phase.q_text === "string") {
        prompt.q_text = phase.q_text;
        const contentType = optionalContentType(phase, "q_text_content_type", path, log);
        if (contentType !== undefined) {
            prompt.q_text_content_type = contentType;
        }
    } else {
        if (!isAbsent(phase, "q_text")) {
            log.add(CODES.FIELD_DROPPED, [...path, "q_text"], { value: phase.q_text });
        }
        if (!isAbsent(phase, "q_text_content_type")) {
            log.add(CODES.FIELD_DROPPED, [...path, "q_text_content_type"], {
                value: phase.q_text_content_type,
            });
        }
    }
    return prompt;
}

/**
 * `prevPhasesResponse` as phase keys. In v1 it holds phase numbers, counted
 * from 1: the editor offers phases 1 to n-1 for phase n
 * (frontend/assets/js/components/previous-phases-selector.component.js), and
 * the runtime matches them against `stages.number`, which is the phase's
 * position plus one (helpers/phase-start-helper.js;
 * normalizePhaseNumberList in helpers/student-activity-state-helper.js).
 *
 * @param {number} index The phase's position in the input.
 * @param {Array<string|null>} phaseKeys The key of each input phase, null for
 *   a phase that was dropped.
 */
function previousPhaseKeys(phase, path, log, index, phaseKeys) {
    if (isAbsent(phase, "prevPhasesResponse")) {
        log.add(CODES.FIELD_DEFAULTED, [...path, "prevPhasesResponse"], { value: [] });
        return [];
    }
    if (!Array.isArray(phase.prevPhasesResponse)) {
        log.add(CODES.FIELD_REPAIRED, [...path, "prevPhasesResponse"], {
            value:       phase.prevPhasesResponse,
            replacement: [],
        });
        return [];
    }
    const keys = [];
    const seen = new Set();
    phase.prevPhasesResponse.forEach((entry, position) => {
        const entryPath = [...path, "prevPhasesResponse", position];
        let number = entry;
        if (typeof entry === "string" && /^\s*\d+\s*$/u.test(entry)) {
            number = Number(entry);
            log.add(CODES.FIELD_REPAIRED, entryPath, { value: entry, replacement: number });
        }
        if (!Number.isSafeInteger(number)) {
            log.add(CODES.PREV_PHASE_INVALID, entryPath, { value: entry });
        } else if (number < 1 || number > phaseKeys.length || phaseKeys[number - 1] === null) {
            log.add(CODES.PREV_PHASE_MISSING, entryPath, { value: entry });
        } else if (number > index) {
            log.add(CODES.PREV_PHASE_NOT_EARLIER, entryPath, { value: entry });
        } else if (seen.has(number)) {
            log.add(CODES.PREV_PHASE_DUPLICATE, entryPath, { value: entry });
        } else {
            seen.add(number);
            keys.push(phaseKeys[number - 1]);
        }
    });
    return keys;
}

function enabledServiceIds(services, path, log) {
    const stored = services.enabledServiceIds;
    if (!Array.isArray(stored)) {
        const replacement = [];
        if (isAbsent(services, "enabledServiceIds")) {
            log.add(CODES.FIELD_DEFAULTED, [...path, "enabledServiceIds"], { value: replacement });
        } else {
            log.add(CODES.FIELD_REPAIRED, [...path, "enabledServiceIds"], {
                value: stored,
                replacement,
            });
        }
        return replacement;
    }
    // Trimmed and de-duplicated, as the runtime reads them
    // (unionEnabledServiceIds in helpers/phase-external-services.js).
    const ids = [];
    for (const id of stored) {
        const trimmed = typeof id === "string" ? id.trim() : "";
        if (trimmed !== "" && !ids.includes(trimmed)) {
            ids.push(trimmed);
        }
    }
    if (ids.length !== stored.length || ids.some((id, index) => id !== stored[index])) {
        log.add(CODES.FIELD_REPAIRED, [...path, "enabledServiceIds"], {
            value:       stored,
            replacement: ids,
        });
    }
    return ids;
}

function isScalar(value) {
    return value === null || ["string", "number", "boolean"].includes(typeof value);
}

/**
 * Every stored configuration, enabled or not: a configuration of a service
 * that is off is kept, so turning it on again restores the teacher's values.
 * Each value maps field keys to scalars.
 */
function serviceConfigurations(services, path, log) {
    const configurationsPath = [...path, "configurations"];
    if (isAbsent(services, "configurations")) {
        return {};
    }
    if (!isPlainObject(services.configurations)) {
        log.add(CODES.FIELD_REPAIRED, configurationsPath, {
            value:       services.configurations,
            replacement: {},
        });
        return {};
    }
    const configurations = {};
    for (const [serviceId, stored] of Object.entries(services.configurations)) {
        if (serviceId === "" || !isPlainObject(stored)) {
            log.add(CODES.FIELD_DROPPED, [...configurationsPath, serviceId], { value: stored });
            continue;
        }
        const configuration = {};
        for (const [field, value] of Object.entries(stored)) {
            if (field !== "" && isScalar(value)) {
                configuration[field] = value;
            } else {
                log.add(CODES.FIELD_DROPPED, [...configurationsPath, serviceId, field], { value });
            }
        }
        configurations[serviceId] = configuration;
    }
    return configurations;
}

function externalServices(phase, path, log, items) {
    const servicesPath = [...path, "externalServices"];
    const services = phase.externalServices;
    if (!isPlainObject(services)) {
        log.add(CODES.FIELD_DROPPED, servicesPath, { value: services });
        return undefined;
    }
    warnUnknownFields(services, EXTERNAL_SERVICES_FIELDS, [], servicesPath, log);
    return {
        enabledServiceIds: enabledServiceIds(services, servicesPath, log),
        configurations:    serviceConfigurations(services, servicesPath, log),
        contextItemKeys:   items.map(item => item.key),
    };
}

/**
 * Which kind of items a phase holds: the design's type when it is known,
 * otherwise the shape of the phase.
 */
function itemKindOf(phase, designType, rootRoles) {
    if (designType === V1_SEMANTIC_DIFFERENTIAL || designType === V1_RANKING) {
        return designType;
    }
    if (Array.isArray(phase.questions)) {
        return V1_SEMANTIC_DIFFERENTIAL;
    }
    if (Array.isArray(phase.roles) || rootRoles.length > 0) {
        return V1_RANKING;
    }
    return null;
}

function semanticDifferentialItems(phase, path, context) {
    const { log } = context;
    if (Array.isArray(phase.roles) && phase.roles.length > 0) {
        log.add(CODES.FIELD_DROPPED, [...path, "roles"], { value: phase.roles });
    }
    if (!Array.isArray(phase.questions)) {
        if (isAbsent(phase, "questions")) {
            log.add(CODES.FIELD_DEFAULTED, [...path, "questions"], { value: [] });
        } else {
            log.add(CODES.FIELD_REPAIRED, [...path, "questions"], {
                value:       phase.questions,
                replacement: [],
            });
        }
        return [];
    }
    const items = [];
    phase.questions.forEach((question, index) => {
        const questionPath = [...path, "questions", index];
        if (!isPlainObject(question)) {
            log.add(CODES.ITEM_DROPPED, questionPath, { value: question });
            return;
        }
        items.push(semanticDifferentialItem(question, questionPath, context));
    });
    return items;
}

function rankingItems(phase, path, context, rootRoles) {
    const { log } = context;
    const prompt = rankingPrompt(phase, path, log);
    if (!isAbsent(phase, "questions") && !isEmptyArray(phase.questions)) {
        log.add(CODES.FIELD_DROPPED, [...path, "questions"], { value: phase.questions });
    }
    if (asBoolean(phase.randomize_item_order) === true) {
        // Only the editor writes it; no runtime code reads it.
        log.add(CODES.FIELD_DROPPED, [...path, "randomize_item_order"], {
            value:  phase.randomize_item_order,
            reason: "never applied at runtime",
        });
    }
    if (Array.isArray(phase.roles) && phase.roles.length > 0) {
        return [rankableListItem(phase.roles, [...path, "roles"], context, prompt)];
    }
    if (rootRoles.length > 0) {
        log.add(CODES.RANKING_ROLES_FROM_ROOT, [...path, "roles"], { count: rootRoles.length });
        return [rankableListItem(rootRoles, ["roles"], context, prompt)];
    }
    log.add(CODES.RANKING_ROLES_MISSING, [...path, "roles"], { value: phase.roles });
    return [rankableListItem([], [...path, "roles"], context, prompt)];
}

/**
 * @param {object} phase A v1 phase.
 * @param {number} index Its position in the input's `phases`.
 * @param {{
 *     key: string,
 *     phaseKeys: Array<string|null>,
 *     designType: unknown,
 *     rootRoles: Array<unknown>,
 *     newKey: () => string,
 *     log: object,
 * }} context
 * @returns {{ phase: object, usedRootRoles: boolean }}
 */
export function convertPhase(phase, index, context) {
    const { key, phaseKeys, designType, rootRoles, log } = context;
    const path = ["phases", index];
    warnUnknownFields(phase, PHASE_FIELDS, [], path, log);

    const kind = itemKindOf(phase, designType, rootRoles);
    const converted = { key, ...phaseSettings(phase, path, log) };
    Object.assign(converted, phaseInstructions(phase, path, log, kind === V1_RANKING));
    if (kind !== V1_RANKING && !isAbsent(phase, "q_text_content_type")) {
        log.add(CODES.FIELD_DROPPED, [...path, "q_text_content_type"], {
            value: phase.q_text_content_type,
        });
    }
    if (!isAbsent(phase, "durationMinutes")) {
        if (isValidPhaseDuration(phase.durationMinutes)) {
            converted.durationMinutes = phase.durationMinutes;
        } else {
            // The runtime runs such a phase without a clock.
            log.add(CODES.FIELD_DROPPED, [...path, "durationMinutes"], {
                value: phase.durationMinutes,
            });
        }
    }
    converted.prevPhasesResponse = previousPhaseKeys(phase, path, log, index, phaseKeys);

    let items = [];
    let usedRootRoles = false;
    if (kind === V1_SEMANTIC_DIFFERENTIAL) {
        items = semanticDifferentialItems(phase, path, context);
    } else if (kind === V1_RANKING) {
        usedRootRoles = !(Array.isArray(phase.roles) && phase.roles.length > 0)
            && rootRoles.length > 0;
        items = rankingItems(phase, path, context, rootRoles);
    }

    if (!isAbsent(phase, "externalServices")) {
        const services = externalServices(phase, path, log, items);
        if (services) {
            converted.externalServices = services;
        }
    }
    converted.items = items;
    return { phase: converted, usedRootRoles };
}
