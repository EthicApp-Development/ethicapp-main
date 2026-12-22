// The adapter catalog (#812): `manifest.json` lists the adapters EthicApp
// ships. It is code, not deployment configuration, so it has no `enabled` and
// no per-environment variants. Whether an adapter may be used is decided at
// dispatch by the AI service policy gate (`effectiveServiceIds()` in the
// registry, #815).

import { normalizeStudentOutput } from "../services/capability-descriptors.service.js";
import { ITEM_TYPE_ENTRIES } from "../services/item-types/index.js";

// The AI Additions services an adapter may require, by their AI Additions id
// (the id their capability descriptor and the AI Additions catalog use). This
// is the one list of them in EthicApp.
export const AI_ADDITIONS_SERVICE_IDS = Object.freeze([
    "polyadic-agent",
    "argumentation-tutor",
    "case-analyst",
]);

// The design elements a design analysis is about (epic #861, #863): its
// `produces` and `consumes` declarations name one. `question` is a semantic
// differential item, identified by its item key (helpers/design-analysis-units.js).
export const DESIGN_ANALYSIS_UNITS = Object.freeze(["question"]);

// The unit of a case analysis (#1220): one document per case, stored in
// `case_analyses`. A case-scoped adapter declares the schema of its document
// as `produces: [{ documentSchema, unit: "case" }]`, so EthicApp can find the
// analysis that provides a service's case input (helpers/case-session-inputs.js).
export const CASE_ANALYSIS_UNIT = "case";

// The units a `produces` entry may name; `consumes` names design units only.
const PRODUCTION_UNITS = Object.freeze([...DESIGN_ANALYSIS_UNITS, CASE_ANALYSIS_UNIT]);

// The document schema of a design analysis, as stored in
// `design_analyses.document_schema`: a kebab-case name and a major version.
const DOCUMENT_SCHEMA_PATTERN = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*\/v[1-9][0-9]*$/u;

const DESIGN_ANALYSIS_DECLARATION_KEYS = Object.freeze(["documentSchema", "unit"]);

// The hook through which adapters add their data to activity reports (epic
// #620, #944). An adapter that declares it declares `report.columnPrefix`: the
// prefix of every column it adds, lowercase and ending in `_`, such as `ats_`.
export const REPORT_BUILDING_HOOK = "report-building";
export const REPORT_COLUMN_PREFIX_PATTERN = /^[a-z][a-z0-9]*_$/u;

// The hook through which adapters rebuild, from their stored callbacks, the
// results they published to one student in one activity (epic #1123, #1125).
// An adapter that subscribes to it lists it in `hooks`; it needs no other
// declaration.
export const STUDENT_RESULTS_READING_HOOK = "student-results-reading";

// The ephemeral hook through which adapters learn that a participant is
// writing in a group chat (epic #601, #654). An adapter that subscribes to it
// lists it in `hooks`, like any other hook; it needs no other declaration.
export const PARTICIPANT_ACTIVITY_HOOK = "participant-activity";

// The hooks about one response to one item (epic #1364, #1367). A service
// receives them only for the item types it declares in `supportedItemTypes`
// (servicesForItemType()); room hooks such as `chat-message-received` and
// `participant-activity` are per room and are not filtered by item type.
export const RESPONSE_HOOKS = Object.freeze(["student-response-submitted"]);

// The item type ids a `supportedItemTypes` entry may name: the types of the
// item type registry (services/item-types/), such as `semantic-differential`.
export const KNOWN_ITEM_TYPES = Object.freeze(ITEM_TYPE_ENTRIES.map(entry => entry.type));

// Keys the catalog no longer accepts, with the reason given to whoever adds one.
const REMOVED_KEYS = Object.freeze({
    enabled: "is removed (#812): adapters are listed, not enabled; usability is decided at dispatch",
});

function isNonEmptyString(value) {
    return typeof value === "string" && value.trim().length > 0;
}

function isPlainObject(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
}

/**
 * Validates a `produces` or `consumes` declaration: a list of
 * `{ documentSchema, unit }`, each naming an analysis schema
 * (`<name>/v<major>`) and one of `units`, without other keys and without
 * repeating a pair. Absent is valid; it means none.
 *
 * @param {unknown} declaration
 * @param {string} key - `produces` or `consumes`, for the messages.
 * @param {readonly string[]} units - DESIGN_ANALYSIS_UNITS, or PRODUCTION_UNITS
 *     for `produces`.
 * @returns {string[]} Problems, in English.
 */
function validateDesignAnalysisDeclaration(declaration, key, units = DESIGN_ANALYSIS_UNITS) {
    if (declaration === undefined) {
        return [];
    }
    if (!Array.isArray(declaration)) {
        return [`\`${key}\` must be a list of { documentSchema, unit }`];
    }

    const problems = [];
    const seen = new Set();
    declaration.forEach((item, index) => {
        const label = `\`${key}[${index}]\``;
        if (!isPlainObject(item)) {
            problems.push(`${label} must be an object { documentSchema, unit }`);
            return;
        }

        const unknownKeys = Object.keys(item)
            .filter(name => !DESIGN_ANALYSIS_DECLARATION_KEYS.includes(name));
        if (unknownKeys.length > 0) {
            problems.push(`${label} has unknown keys (${unknownKeys.join(", ")})`);
        }

        const schemaValid = typeof item.documentSchema === "string"
            && DOCUMENT_SCHEMA_PATTERN.test(item.documentSchema);
        if (!schemaValid) {
            problems.push(
                `${label}.documentSchema must be a schema name with its major version, `
                + "such as claim-typology/v1"
            );
        }
        const unitValid = units.includes(item.unit);
        if (!unitValid) {
            problems.push(`${label}.unit must be one of ${units.join(", ")}`);
        }

        if (schemaValid && unitValid) {
            const pair = `${item.documentSchema} ${item.unit}`;
            if (seen.has(pair)) {
                problems.push(
                    `\`${key}\` lists ${item.documentSchema} per ${item.unit} more than once`
                );
            }
            seen.add(pair);
        }
    });

    return problems;
}

/**
 * What an adapter produces is stored as its design analysis (a design unit,
 * `design` scope) or as its case analysis (CASE_ANALYSIS_UNIT, `case` scope).
 * A case analysis holds one document per case and service, so an adapter
 * produces at most one per case.
 *
 * @param {Object} entry
 * @returns {string[]} Problems, in English.
 */
function validateProductionScopes(entry) {
    if (!Array.isArray(entry.produces)) {
        return [];
    }
    const scopes = Array.isArray(entry.scopes) ? entry.scopes : [];
    const units = entry.produces.map(item => (isPlainObject(item) ? item.unit : null));
    const caseCount = units.filter(unit => unit === CASE_ANALYSIS_UNIT).length;

    const problems = [];
    if (units.some(unit => DESIGN_ANALYSIS_UNITS.includes(unit)) && !scopes.includes("design")) {
        problems.push("an adapter that `produces` design analyses needs the `design` scope");
    }
    if (caseCount > 0 && !scopes.includes("case")) {
        problems.push("an adapter that `produces` a case analysis needs the `case` scope");
    }
    if (caseCount > 1) {
        problems.push("an adapter `produces` at most one case analysis document");
    }
    return problems;
}

/**
 * Validates a `report` declaration: `{ columnPrefix }`, required when `hooks`
 * lists REPORT_BUILDING_HOOK. Absent is valid otherwise.
 *
 * @param {Object} entry
 * @returns {string[]} Problems, in English.
 */
function validateReportDeclaration(entry) {
    const declaresHook = Array.isArray(entry.hooks) && entry.hooks.includes(REPORT_BUILDING_HOOK);
    if (entry.report === undefined) {
        return declaresHook
            ? [`an adapter that lists \`${REPORT_BUILDING_HOOK}\` needs \`report.columnPrefix\``]
            : [];
    }
    if (!isPlainObject(entry.report)) {
        return ["`report` must be an object { columnPrefix }"];
    }

    const problems = [];
    const unknownKeys = Object.keys(entry.report).filter(name => name !== "columnPrefix");
    if (unknownKeys.length > 0) {
        problems.push(`\`report\` has unknown keys (${unknownKeys.join(", ")})`);
    }
    if (typeof entry.report.columnPrefix !== "string"
        || !REPORT_COLUMN_PREFIX_PATTERN.test(entry.report.columnPrefix)) {
        problems.push("`report.columnPrefix` must be lowercase letters and digits ending in `_`, such as ats_");
    }
    return problems;
}

/**
 * Validates `supportedItemTypes` (#1367): the item types whose responses the
 * adapter processes, as a non-empty list of KNOWN_ITEM_TYPES without
 * repetitions. Only an adapter that lists a RESPONSE_HOOKS hook may declare
 * it, since only those hooks are filtered by item type. Absent is valid: the
 * adapter then receives no response hook, since dispatch filters by item type
 * (#1376), and the shipped catalog's test requires it on every adapter that
 * lists one.
 *
 * @param {Object} entry
 * @returns {string[]} Problems, in English.
 */
function validateSupportedItemTypes(entry) {
    const declaration = entry.supportedItemTypes;
    if (declaration === undefined) {
        return [];
    }

    const problems = [];
    const hooks = Array.isArray(entry.hooks) ? entry.hooks : [];
    if (!hooks.some(hook => RESPONSE_HOOKS.includes(hook))) {
        problems.push(
            `\`supportedItemTypes\` is only for adapters that list ${RESPONSE_HOOKS.join(", ")}`
        );
    }
    if (!Array.isArray(declaration) || declaration.length === 0) {
        problems.push("`supportedItemTypes` must be a non-empty list of item type ids, "
            + "such as semantic-differential");
        return problems;
    }

    const unknown = declaration.filter(type => !KNOWN_ITEM_TYPES.includes(type));
    if (unknown.length > 0) {
        problems.push(
            `\`supportedItemTypes\` names unknown item types (${unknown.map(String).join(", ")}): `
            + `expected ${KNOWN_ITEM_TYPES.join(", ")}`
        );
    }
    if (new Set(declaration).size !== declaration.length) {
        problems.push("`supportedItemTypes` lists an item type more than once");
    }
    return problems;
}

/**
 * The services a response hook about an item of `itemType` may go to: those
 * whose `supportedItemTypes` names it, in the given order (#1367). A service
 * without the declaration gets none. The registry's dispatchHook() applies it
 * to RESPONSE_HOOKS (itemTypeServiceIds(), #1376).
 *
 * @param {Object[]} services - Catalog entries or registered services.
 * @param {string} itemType - The item instance's type, such as
 *     `semantic-differential`.
 * @returns {Object[]}
 */
export function servicesForItemType(services, itemType) {
    if (typeof itemType !== "string" || itemType === "" || !Array.isArray(services)) {
        return [];
    }
    return services.filter(service => Array.isArray(service?.supportedItemTypes)
        && service.supportedItemTypes.includes(itemType));
}

// The keys of a `studentOutputs` entry (#1134): the shape of a declaration
// normalized from a capability descriptor's `student_outputs`.
const STUDENT_OUTPUT_KEYS = Object.freeze(["id", "documentSchema", "scopes", "label", "description"]);

/**
 * The student outputs a development adapter declares in its catalog entry
 * (`studentOutputs`, #1134), and the problems of that declaration.
 *
 * A development adapter links no capability descriptor (it requires no AI
 * Additions service), so the documents it publishes to students are declared
 * here instead, in the shape of the normalized descriptor declaration:
 * `[{ id, documentSchema, scopes, label, description }]`. Each entry goes
 * through the descriptor's normalizer (normalizeStudentOutput()), so both
 * declarations follow the same rules. The catalog is shipped code, so what
 * the normalizer drops with a warning in a descriptor is a problem here: an
 * unknown key or scope, a repeated id, or a scope the adapter does not
 * declare in `scopes`.
 *
 * A production adapter declares its student outputs in its capability
 * descriptor, which the service publishes, so the key is a problem on it.
 * Absent is valid and declares nothing.
 *
 * @param {Object} entry - One element of `manifest.services`.
 * @returns {{ studentOutputs: Object[] | null, problems: string[] }}
 *     `studentOutputs` is null when the entry has no declaration, and holds
 *     the usable entries otherwise.
 */
export function manifestStudentOutputs(entry) {
    const declaration = isPlainObject(entry) ? entry.studentOutputs : undefined;
    if (declaration === undefined) {
        return { studentOutputs: null, problems: [] };
    }
    if (entry.development !== true) {
        return {
            studentOutputs: null,
            problems:       [
                "`studentOutputs` is only for development adapters: a production adapter "
                + "declares its student outputs in its capability descriptor (`student_outputs`)",
            ],
        };
    }
    if (!Array.isArray(declaration)) {
        return {
            studentOutputs: null,
            problems:       ["`studentOutputs` must be a list of { id, documentSchema, scopes, label, description }"],
        };
    }

    const adapterScopes = Array.isArray(entry.scopes) ? entry.scopes : [];
    const studentOutputs = [];
    const problems = [];
    const seenIds = new Set();
    declaration.forEach((item, index) => {
        const label = `\`studentOutputs[${index}]\``;
        if (!isPlainObject(item)) {
            problems.push(`${label} must be an object { id, documentSchema, scopes, label, description }`);
            return;
        }

        const unknownKeys = Object.keys(item).filter(name => !STUDENT_OUTPUT_KEYS.includes(name));
        if (unknownKeys.length > 0) {
            problems.push(`${label} has unknown keys (${unknownKeys.join(", ")})`);
        }

        const { output, droppedScopes, error } = normalizeStudentOutput({
            id:              item.id,
            document_schema: item.documentSchema,
            scopes:          item.scopes,
            display:         { label: item.label, description: item.description },
        });
        if (error) {
            // In the descriptor's terms; the manifest names the keys as normalized.
            problems.push(`${label} ${error
                .replace("document_schema", "documentSchema")
                .replace("display label and description", "label and description")}`);
            return;
        }
        if (droppedScopes > 0) {
            problems.push(`${label} has scopes other than response and chat`);
        }
        const undeclaredScopes = output.scopes.filter(scope => !adapterScopes.includes(scope));
        if (undeclaredScopes.length > 0) {
            problems.push(`${label} uses scopes the adapter does not declare (${undeclaredScopes.join(", ")})`);
        }
        if (seenIds.has(output.id)) {
            problems.push(`${label} repeats the id ${output.id}`);
            return;
        }

        seenIds.add(output.id);
        studentOutputs.push(output);
    });

    return { studentOutputs, problems };
}

/**
 * Validates one catalog entry and returns the problems found, or [] when it
 * is valid.
 *
 * - `requires` is mandatory: the AI Additions services the adapter talks to,
 *   each one of AI_ADDITIONS_SERVICE_IDS, without duplicates.
 * - A production adapter (no `development`) requires at least one service, so
 *   the service policy can always decide whether it may be used.
 * - A development adapter (`development: true`) talks to no AI Additions
 *   service and must declare `requires: []`. It is registered only when
 *   EXTERNAL_SERVICES_DEVELOPMENT_ADAPTERS=true.
 * - A `descriptor` names the capability descriptor of the one service the
 *   adapter requires, so it needs exactly one entry in `requires` and declares
 *   only its `path`: `requires[0]` replaces the former `descriptor.serviceId`.
 * - `produces` and `consumes` (#863), when present, list the design analyses
 *   the adapter produces or needs, as `{ documentSchema, unit }`. A producer
 *   has the `design` scope. A case-scoped adapter may also declare the one
 *   document its case analysis holds, with unit `case` (#1220). Whether a
 *   consumption has a producer is a catalog-wide question, answered by
 *   catalogWarnings().
 * - `report` (#944), `{ columnPrefix }`, is required by an adapter that lists
 *   REPORT_BUILDING_HOOK in `hooks`. Prefixes are unique in the catalog
 *   (validateCatalog()), and end at their only `_`, so the columns of two
 *   services never collide.
 * - `studentOutputs` (#1134), only on a development adapter, declares the
 *   documents it publishes to students (see manifestStudentOutputs()).
 * - `supportedItemTypes` (#1367), only on an adapter that lists a response
 *   hook, names the item types whose responses it processes (see
 *   validateSupportedItemTypes()).
 *
 * @param {Object} entry - One element of `manifest.services`.
 * @returns {string[]} Problems, in English, without the entry id.
 */
export function validateCatalogEntry(entry) {
    if (entry === null || typeof entry !== "object" || Array.isArray(entry)) {
        return ["must be an object"];
    }

    const problems = [];

    if (!isNonEmptyString(entry.id)) {
        problems.push("`id` must be a non-empty string");
    }
    if (!isNonEmptyString(entry.adapter)) {
        problems.push("`adapter` must be a non-empty string");
    }

    for (const [key, reason] of Object.entries(REMOVED_KEYS)) {
        if (Object.hasOwn(entry, key)) {
            problems.push(`\`${key}\` ${reason}`);
        }
    }

    if (entry.development !== undefined && typeof entry.development !== "boolean") {
        problems.push("`development` must be a boolean when present");
    }
    const isDevelopment = entry.development === true;

    problems.push(...validateDesignAnalysisDeclaration(entry.produces, "produces",
        PRODUCTION_UNITS));
    problems.push(...validateDesignAnalysisDeclaration(entry.consumes, "consumes"));
    problems.push(...validateReportDeclaration(entry));
    problems.push(...manifestStudentOutputs(entry).problems);
    problems.push(...validateProductionScopes(entry));
    problems.push(...validateSupportedItemTypes(entry));

    if (!Array.isArray(entry.requires)) {
        problems.push("`requires` is missing: list the AI Additions services the adapter requires");
        return problems;
    }

    const unknown = entry.requires.filter(id => !AI_ADDITIONS_SERVICE_IDS.includes(id));
    if (unknown.length > 0) {
        problems.push(
            `\`requires\` names unknown AI Additions services (${unknown.map(String).join(", ")}): `
            + `expected ${AI_ADDITIONS_SERVICE_IDS.join(", ")}`
        );
    }
    if (new Set(entry.requires).size !== entry.requires.length) {
        problems.push("`requires` lists a service more than once");
    }

    if (isDevelopment && entry.requires.length > 0) {
        problems.push("a development adapter must declare `requires: []`");
    }
    if (!isDevelopment && entry.requires.length === 0) {
        problems.push("`requires` is empty: only development adapters require no AI Additions service");
    }

    if (entry.descriptor !== undefined && entry.descriptor !== null) {
        if (entry.requires.length !== 1) {
            problems.push("a `descriptor` needs exactly one service in `requires`");
        }
        if (Object.hasOwn(entry.descriptor, "serviceId")) {
            problems.push("`descriptor.serviceId` is replaced by `requires`");
        }
    }

    return problems;
}

/**
 * Validates the whole catalog: every entry, and that ids and report column
 * prefixes are unique.
 *
 * @param {Object} catalog - The parsed `manifest.json`.
 * @returns {string[]} Problems, each prefixed with the entry it concerns.
 */
export function validateCatalog(catalog) {
    if (!Array.isArray(catalog?.services)) {
        return ["`services` must be an array"];
    }

    const problems = [];
    const seenIds = new Set();
    // Column prefix -> the entry that declared it first.
    const seenPrefixes = new Map();

    catalog.services.forEach((entry, index) => {
        const label = isNonEmptyString(entry?.id) ? entry.id : `services[${index}]`;

        for (const problem of validateCatalogEntry(entry)) {
            problems.push(`${label}: ${problem}`);
        }

        if (isNonEmptyString(entry?.id)) {
            if (seenIds.has(entry.id)) {
                problems.push(`${label}: duplicate id`);
            }
            seenIds.add(entry.id);
        }

        const prefix = entry?.report?.columnPrefix;
        if (typeof prefix === "string") {
            if (seenPrefixes.has(prefix)) {
                problems.push(`${label}: \`report.columnPrefix\` ${prefix} is also declared by ${
                    seenPrefixes.get(prefix)}`);
            } else {
                seenPrefixes.set(prefix, label);
            }
        }
    });

    return problems;
}

/**
 * What a valid catalog may still get wrong without being broken (#863): a
 * consumption of a design analysis that no entry of the catalog produces for
 * the same unit. The consumer then never receives that analysis, which may be
 * intended while its producer is not shipped yet, so it is a warning.
 *
 * @param {Object} catalog - A parsed `manifest.json` that passes validateCatalog().
 * @returns {string[]} Warnings, each prefixed with the entry it concerns.
 */
export function catalogWarnings(catalog) {
    const services = Array.isArray(catalog?.services) ? catalog.services : [];
    const produced = new Set(services.flatMap(entry => (Array.isArray(entry?.produces)
        ? entry.produces.map(item => `${item?.documentSchema} ${item?.unit}`)
        : [])));

    return services.flatMap(entry => (Array.isArray(entry?.consumes) ? entry.consumes : [])
        .filter(item => !produced.has(`${item?.documentSchema} ${item?.unit}`))
        .map(item => `${entry.id}: consumes ${item?.documentSchema} per ${item?.unit}, `
            + "which no adapter in the catalog produces"));
}

/**
 * Throws when an entry is invalid. The catalog is shipped code, so an invalid
 * entry is a bug that must stop startup (and the image build, which runs the
 * catalog tests), not something to skip with a warning.
 *
 * @param {string[]} problems - Output of validateCatalog() or validateCatalogEntry().
 * @param {string} source - What was validated, for the message.
 */
export function assertValidCatalog(problems, source) {
    if (problems.length > 0) {
        throw new Error(
            `[external-services] Invalid adapter catalog ${source}:\n- ${problems.join("\n- ")}`
        );
    }
}

/**
 * Whether development adapters are registered:
 * EXTERNAL_SERVICES_DEVELOPMENT_ADAPTERS=true, which only the development
 * Compose file sets. Anything else, including unset, means false.
 *
 * @param {Object} [env=process.env]
 * @returns {boolean}
 */
export function developmentAdaptersEnabled(env = process.env) {
    return String(env.EXTERNAL_SERVICES_DEVELOPMENT_ADAPTERS ?? "").trim().toLowerCase() === "true";
}
