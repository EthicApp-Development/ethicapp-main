import fs from "fs/promises";
import path from "path";
import { fileURLToPath, pathToFileURL } from "url";
import { dbconnString } from "../config/database.config.js";
import * as rpg2 from "../db/rest-pg-2.js";
import {
    completeCaseAnalysis,
    failCaseAnalysis,
    markCaseAnalysisProcessing,
} from "../helpers/case-analyses-helper.js";
import { adoptDesignAnalysis } from "../helpers/activity-design-analyses.js";
import {
    completeDesignAnalysis,
    failDesignAnalysis,
    markDesignAnalysisProcessing,
} from "../helpers/design-analyses-helper.js";
import {
    normalizeExternalServiceResultId,
    saveChatMessage,
} from "../helpers/chat-helper.js";
import { getChatRoomById, getOpenRoom } from "../helpers/chat-rooms.js";
import { describeError, summarizeCallbackResult } from "../helpers/log-safety.js";
import { studentNotifications, teacherNotifications } from "../config/socket.config.js";
import aiAdditionsClient from "./ai-additions-client.service.js";
import {
    getCurrentPolicyVersion,
    getPolicyVersion,
    getSessionPolicyVersionId,
} from "../helpers/ai-service-policy.js";
import {
    assertValidCatalog,
    CASE_ANALYSIS_UNIT,
    catalogWarnings,
    developmentAdaptersEnabled,
    manifestStudentOutputs,
    RESPONSE_HOOKS,
    servicesForItemType,
    validateCatalog,
    validateCatalogEntry,
} from "../external-services/catalog.js";
import { CapabilityDescriptorsClient } from "./capability-descriptors.service.js";
import {
    createCallbackReferenceLoader,
    createPhaseStateLoader,
    isActivePhaseState,
    resolveCallbackDestination,
    resolveCallbackTargetReferences,
} from "../helpers/callback-destination.js";
import {
    externalServiceJobsService,
    isRoomJob,
    JOB_STATUS,
    jobReferences,
    LIVE_ROOM_JOB_STATUSES,
    RESULT_STATUS,
} from "./external-service-jobs.service.js";
import {
    createRoomJobsAccess,
    externalServiceRoomJobsService,
} from "./external-service-room-jobs.service.js";
import {
    collectReportContributions,
    REPORT_BUILDING_HOOK,
    REPORT_CONTRIBUTION_TIMEOUT_MS,
} from "./external-service-report-contributions.js";
import { externalServiceReportResultsService } from "./external-service-report-results.service.js";
import {
    createMediationDecisionsAccess,
    externalServiceMediationDecisionsService,
} from "./external-service-mediation-decisions.service.js";
import { errorClassification } from "./external-service-handler-run.js";
import {
    CALLBACK_DISCARD_REASON,
    callbackDiscardReason,
    discardedAdapterResult,
} from "./external-service-callback-discards.js";
import {
    normalizeEphemeralContext,
    PARTICIPANT_ACTIVITY_HOOK,
    runEphemeralHandlers,
} from "./external-service-ephemeral-hooks.js";
import {
    collectStudentResults,
    STUDENT_RESULTS_READING_HOOK,
    STUDENT_RESULTS_TIMEOUT_MS,
} from "./external-service-student-results.js";
import {
    checkStudentResultDocument,
    DECLARATION_STATUS,
    jsonData,
    loggableDocumentSchema,
    STUDENT_RESULT_SCOPE,
    validateStudentResultDocument,
} from "./student-result-documents.js";
import { getEnabledExternalServiceIdsBySessionId } from "../helpers/designs-helper.js";
import { loadSessionActivityLocale } from "../helpers/activity-locale.js";
import { normalizeExternalAgentAuthorName } from "../helpers/external-agent-author.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_MANIFEST_PATH = path.join(__dirname, "../external-services/manifest.json");
const HOOK_NAME_PATTERN = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/u;

export const SERVICE_SCOPES = Object.freeze(["case", "design", "response", "chat"]);
const UI_LOCALES = Object.freeze(["es_CL", "en_US"]);
// The descriptor locale case inputs are judged in (#1220, #1221).
const CASE_INPUTS_DESCRIPTOR_LOCALE = "en_US";

const UI_TRANSLATIONS_TIMEOUT_MS = 3000;
const UI_TRANSLATIONS_TTL_MS     = 10 * 60 * 1000;
const UI_TRANSLATIONS_RETRY_MS   = 60 * 1000;

// Hooks that fire outside any session. They follow the current AI service
// policy version; every other hook belongs to a session (`context.sessionId`)
// and follows the version that session is pinned to (#815). `design-created`
// and `design-updated` carry design analyses (epic #846, #862;
// helpers/design-analysis-hooks.js). `user-forgotten` asks a service to
// erase what it keeps about a user (#876; see ERASURE_HOOKS).
export const NON_SESSION_HOOKS = Object.freeze([
    "case-created",
    "design-created",
    "design-updated",
    "user-forgotten",
]);

// Hooks that ask an AI service to erase what it keeps about someone (#876).
// They carry an id and no content, and a service the current policy switched
// off may still hold data from when it was allowed, so they skip the policy:
// every registered adapter among the requested ones receives them, provided
// a usable AI Additions connection is stored.
export const ERASURE_HOOKS = Object.freeze([
    "user-forgotten",
]);

// Hooks with their own collecting dispatch, which dispatchHook() ignores:
// their handlers return data and create no job (#944, #1125).
export const COLLECTING_HOOKS = Object.freeze([
    REPORT_BUILDING_HOOK,
    STUDENT_RESULTS_READING_HOOK,
]);

// Hooks with their own ephemeral dispatch, dispatchEphemeralHook(), which
// dispatchHook() ignores: they create no job, pass no callback and collect no
// result (epic #601, #654).
export const EPHEMERAL_HOOKS = Object.freeze([
    PARTICIPANT_ACTIVITY_HOOK,
]);

const DEFAULT_AI_SERVICE_POLICY = Object.freeze({
    getCurrentPolicyVersion,
    getPolicyVersion,
    getSessionPolicyVersionId,
});

const DEFAULT_CASE_ANALYSES_STORE = Object.freeze({
    markCaseAnalysisProcessing,
    completeCaseAnalysis,
    failCaseAnalysis,
});

const DEFAULT_DESIGN_ANALYSES_STORE = Object.freeze({
    markDesignAnalysisProcessing,
    completeDesignAnalysis,
    failDesignAnalysis,
    adoptDesignAnalysis,
});

function isValidHookName(hookName) {
    return typeof hookName === "string" && HOOK_NAME_PATTERN.test(hookName);
}

function normalizeHooks(hooks, serviceId) {
    if (!Array.isArray(hooks)) {
        return [];
    }

    return hooks.filter(hookName => {
        const isValid = isValidHookName(hookName);
        if (!isValid) {
            console.warn(`[external-services] Ignoring non-kebab-case hook "${hookName}" in ${serviceId}.`);
        }
        return isValid;
    });
}

// Global hooks are the hooks a service opts into at manifest level, without an
// activity-design opt-in. They are only consulted by dispatchGlobalHook(); every
// entry must be kebab-case and must also be declared in `hooks`.
function normalizeGlobalHooks(globalHooks, hooks, serviceId) {
    if (!Array.isArray(globalHooks)) {
        return [];
    }

    const normalized = [];

    for (const hookName of globalHooks) {
        if (!isValidHookName(hookName)) {
            console.warn(
                `[external-services] Ignoring non-kebab-case global hook "${hookName}" `
                + `in ${serviceId}.`
            );
            continue;
        }

        if (!hooks.includes(hookName)) {
            console.warn(
                `[external-services] Ignoring global hook "${hookName}" in ${serviceId}: `
                + "it is not declared in hooks."
            );
            continue;
        }

        if (!normalized.includes(hookName)) {
            normalized.push(hookName);
        }
    }

    return normalized;
}

// Scopes declare where a service operates: `case` (case documents), `design`
// (activity designs), `response` (student responses) and `chat` (group chat).
// Screens that list services filter by scope instead of guessing from hooks.
function normalizeScopes(scopes, serviceId) {
    if (!Array.isArray(scopes)) {
        return [];
    }

    const normalized = [];

    for (const scope of scopes) {
        if (!SERVICE_SCOPES.includes(scope)) {
            console.warn(
                `[external-services] Ignoring unknown scope "${scope}" in ${serviceId}: `
                + `expected one of ${SERVICE_SCOPES.join(", ")}.`
            );
            continue;
        }

        if (!normalized.includes(scope)) {
            normalized.push(scope);
        }
    }

    return normalized;
}

// `ui.component` names the EthicApp frontend component that shows the service's
// analysis in the case view. It follows the same kebab-case rule as hook names.
function normalizeUi(ui, serviceId) {
    const component = ui?.component ?? null;
    const isValid   = component === null
        || (typeof component === "string" && HOOK_NAME_PATTERN.test(component));

    if (!isValid) {
        console.warn(
            `[external-services] Ignoring non-kebab-case ui.component "${component}" `
            + `in ${serviceId}.`
        );
        return { component: null };
    }

    return { component };
}

// A validated `produces` or `consumes` declaration (catalog.js), copied. A
// `produces` may also name the document of a case analysis (unit `case`,
// #1220), which getCaseAnalysisProducerIds() reads.
function designAnalysisDeclaration(declaration) {
    return Array.isArray(declaration)
        ? declaration.map(({ documentSchema, unit }) => ({ documentSchema, unit }))
        : [];
}

function normalizeText(value) {
    return typeof value === "string" ? value.trim() : "";
}

// `descriptor` links a service to the capability descriptor its AI service
// publishes (#687, #725). The catalog declares only its `path`, the descriptor
// route relative to the AI Additions connection's base URL (#814): an absolute
// path without host, query or `..` segments. Its `serviceId`, the descriptor's `service.id`, is the one AI
// Additions service the adapter requires (#812). It may differ from the catalog
// id: ids are mapped, not renamed, so stored designs and jobs keep theirs.
function normalizeDescriptor(descriptor, requires, serviceId) {
    if (descriptor === undefined || descriptor === null) {
        return null;
    }

    const descriptorPath = normalizeText(descriptor?.path);
    const isValidPath = descriptorPath.startsWith("/")
        && !descriptorPath.startsWith("//")
        && !/[\s?#\\]/u.test(descriptorPath)
        && !descriptorPath.split("/").includes("..");

    if (requires.length !== 1 || !isValidPath) {
        console.warn(
            `[external-services] Ignoring invalid descriptor in ${serviceId}: expected `
            + "{ path } with an absolute path relative to the AI Additions base URL, and "
            + "exactly one service in requires."
        );
        return null;
    }

    return { serviceId: requires[0], path: descriptorPath };
}

// Adapters provide their own texts through getUiTranslations(): a label, a
// description and an optional case-view tab title for every UI locale. Returns
// null when a locale lacks the label or the description.
function normalizeUiTranslations(translations) {
    const normalized = {};

    for (const locale of UI_LOCALES) {
        const label       = normalizeText(translations?.[locale]?.label);
        const description = normalizeText(translations?.[locale]?.description);

        if (!label || !description) {
            return null;
        }

        normalized[locale] = {
            label,
            description,
            tabTitle: normalizeText(translations[locale].tabTitle) || null,
        };
    }

    return normalized;
}

function isPlainObject(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
}

// The keys a document publication emits next to the document (#1131); any
// other key the adapter passes stays out of the student's event. A result
// about one item names its item instance (#1376).
const STUDENT_DOCUMENT_EVENT_KEYS = Object.freeze([
    "sessionId", "phaseId", "itemInstanceId", "resultId", "message", "status",
]);

// A publishStudentResult() payload in the document form (#1131).
function isDocumentPublication(payload) {
    return Object.hasOwn(payload, "documentSchema") || Object.hasOwn(payload, "document");
}

// A result id may be logged when it is a uuid.
function loggableResultId(value) {
    return normalizeExternalServiceResultId(value);
}

// Ids, the document schema, codes and paths only: a document quotes the
// student and the service.
function logRefusedStudentResultDocument(details) {
    console.warn("[external-services] Refused a student result document.", JSON.stringify(details));
}

function withTimeout(promise, timeoutMs) {
    let timeoutId;
    const timeout = new Promise((resolve, reject) => {
        timeoutId = setTimeout(
            () => reject(new Error(`timed out after ${timeoutMs} ms`)),
            timeoutMs
        );
    });

    return Promise.race([promise, timeout]).finally(() => clearTimeout(timeoutId));
}

// Case-scoped adapters record the progress of their analyses through these
// functions, bound to their own service id.
function createCaseAnalysesAccess(store, serviceId) {
    return {
        // Generations are reserved before they are dispatched, under the job
        // id of the dispatch, so this only starts that reservation. Returns
        // null when it is no longer current, and the adapter skips the work.
        // Adapters use the returned jobId for complete() and fail().
        async markProcessing({ caseId, jobId }) {
            if (!jobId) {
                return null;
            }

            const analysis = await store.markCaseAnalysisProcessing({ caseId, serviceId, jobId });
            return analysis ? { ...analysis, jobId } : null;
        },
        complete: ({ jobId, documentSchema, document }) =>
            store.completeCaseAnalysis({ serviceId, jobId, documentSchema, document }),
        fail: ({ jobId, errorCode, errorMessage }) =>
            store.failCaseAnalysis({ serviceId, jobId, errorCode, errorMessage }),
    };
}

// Design-scoped adapters record the progress of their analyses through these
// functions, bound to their own service id, as case-scoped ones do.
function createDesignAnalysesAccess(store, serviceId) {
    return {
        // Starts the generation reserved under the job id of the dispatch.
        // Returns null when it is no longer current, and the adapter skips the
        // work. Adapters use the returned jobId for complete() and fail().
        async markProcessing({ designId, jobId }) {
            if (!jobId) {
                return null;
            }

            const analysis = await store.markDesignAnalysisProcessing({
                designId,
                serviceId,
                jobId,
            });
            return analysis ? { ...analysis, jobId } : null;
        },
        // Stores the result, then offers it to the activities of the design
        // that have no copy of this service (#1369): each adopts it when
        // its design snapshot has the same input hash. Adoption runs after
        // the result is stored and never fails the callback
        // (adoptDesignAnalysis()).
        async complete({ jobId, documentSchema, document }) {
            const stored = await store.completeDesignAnalysis({
                serviceId, jobId, documentSchema, document,
            });
            if (stored && typeof store.adoptDesignAnalysis === "function") {
                await store.adoptDesignAnalysis(stored);
            }
            return stored;
        },
        fail: ({ jobId, errorCode, errorMessage }) =>
            store.failDesignAnalysis({ serviceId, jobId, errorCode, errorMessage }),
    };
}

// An instantiation report with its common keys normalized, or null when there
// is nothing to record (#737).
function normalizeInstantiationReport(report) {
    if (report === null || typeof report !== "object" || Array.isArray(report)) {
        return null;
    }
    return {
        ...report,
        warnings:              Array.isArray(report.warnings) ? report.warnings : [],
        degraded:              report.degraded === true,
        configurationRejected: report.configurationRejected === true,
    };
}

// The settings a phase stores for one service (#734): a copy, so a handler
// cannot change the design, or {} for hooks without a phase or settings.
function serviceConfigurationFor(serviceConfigurations, serviceId) {
    const configuration = serviceConfigurations?.[serviceId];
    const isObject = configuration !== null && typeof configuration === "object"
        && !Array.isArray(configuration);
    return isObject ? { ...configuration } : {};
}

// Refuses a callback whose correlation id names another service's job (409),
// and any callback whose result or job lookup failed (503; the caller may
// retry). A callback that matches no job at all goes on to
// resolveCallbackDestination() (#815). The result row stays recorded.
function assertCallbackCorrelation(resultRecord, serviceId) {
    if (!resultRecord) {
        const error = new Error(
            `The callback for ${serviceId} could not be matched to a job; try again later.`
        );
        error.statusCode = 503;
        throw error;
    }

    const belongsToService = resultRecord.service_id === undefined
        || resultRecord.service_id === serviceId;
    if (resultRecord.correlates_other_service === true || (resultRecord.job_id && !belongsToService)) {
        const error = new Error(
            `The callback for ${serviceId} names a job of another service.`
        );
        error.statusCode = 409;
        throw error;
    }
}

// The destination fields a callback target may name, once its references
// are read from the database (resolveCallbackTargetReferences(), #1376).
// Each one the target names must equal the job's own value; a job without
// that value (null) accepts no target for it.
const CALLBACK_TARGET_FIELDS = Object.freeze([
    "sessionId", "phaseId", "groupId", "userId", "chatRoomId", "itemInstanceId", "responseId",
]);

function sameId(left, right) {
    return left !== null && left !== undefined && Number(left) === Number(right);
}

/**
 * Checks that the destination a callback payload names stays inside the job
 * it correlates with (#815). `target` comes from the adapter's
 * `getCallbackTarget(requestPayload)`, with the session, phase and group of
 * the rooms, items and responses it names read from the database (#1376);
 * fields it leaves null or undefined are not named. Throws 409 when a named
 * field differs from the job's.
 * @param {{ sessionId, phaseId, groupId, userId, chatRoomId, itemInstanceId,
 *     responseId }} job
 * @param {object|null} target
 * @param {string} serviceId
 */
export function assertCallbackTargetWithinJob(job, target, serviceId) {
    const mismatched = CALLBACK_TARGET_FIELDS.filter(field => {
        const named = target?.[field];
        return named !== null && named !== undefined && !sameId(job?.[field], named);
    });

    if (mismatched.length > 0) {
        const error = new Error(
            `The callback for ${serviceId} targets a ${mismatched.join(", ")} other than its job's.`
        );
        error.statusCode = 409;
        throw error;
    }
}

// The lifecycle hooks that end room jobs (#833), and the phase each one ends:
// phase-ended ends its phase, activity-finished every phase of the session.
const ROOM_JOB_CLOSING_HOOKS = Object.freeze({
    "phase-ended":       context => context?.phaseId ?? null,
    "activity-finished": () => null,
});

function positiveId(value) {
    const id = Number(value);
    return Number.isSafeInteger(id) && id > 0 ? id : null;
}

function roomJobClosedError(serviceId) {
    return Object.assign(
        new Error(`The callback for ${serviceId} names a closed room job.`),
        { statusCode: 409, code: "callback_room_job_closed" }
    );
}

// Refuses a callback correlated to a room job that no longer accepts callbacks
// (#833): its phase ended, its activity finished, a newer room job of the room
// superseded it, or the room was never created.
function assertRoomJobLive(job, serviceId) {
    if (isRoomJob(job) && !LIVE_ROOM_JOB_STATUSES.includes(job.status)) {
        throw roomJobClosedError(serviceId);
    }
}

/**
 * Refuses a callback without a job that names a bound room (#833): the
 * service acknowledged the correlation id of that room's open room job, so
 * the room's callbacks must carry it. Rooms that are not bound keep the
 * verified-destination rule (#815). A failed lookup answers 503.
 */
async function assertRoomNotBound(roomJobsService, serviceId, destination) {
    let bound;
    try {
        bound = await roomJobsService.hasOpenBoundRoomJob({
            serviceId,
            sessionId: destination.sessionId ?? null,
            phaseId:   destination.phaseId   ?? null,
            groupId:   destination.groupId   ?? null,
        });
    } catch (error) {
        console.error(`[external-services] Could not read the room jobs of a ${serviceId} callback.`, error);
        throw Object.assign(
            new Error("The room of the callback could not be read; try again later."),
            { statusCode: 503, code: "callback_lookup_failed" }
        );
    }
    if (bound) {
        throw Object.assign(
            new Error(`Callback for ${serviceId}: its room is bound to a room job, and it carries none.`),
            { statusCode: 409, code: "callback_room_bound" }
        );
    }
}

export class ExternalServicesRegistry {
    constructor({
        jobsService,
        roomJobsService,
        reportResultsStore,
        mediationDecisionsService,
        reportContributionTimeoutMs = REPORT_CONTRIBUTION_TIMEOUT_MS,
        studentResultsTimeoutMs = STUDENT_RESULTS_TIMEOUT_MS,
        loadSessionServiceIds = getEnabledExternalServiceIdsBySessionId,
        caseAnalysesStore = DEFAULT_CASE_ANALYSES_STORE,
        designAnalysesStore = DEFAULT_DESIGN_ANALYSES_STORE,
        now = () => Date.now(),
        uiTranslationsTimeoutMs = UI_TRANSLATIONS_TIMEOUT_MS,
        capabilityDescriptors,
        developmentAdapters,
        importAdapter = href => import(href),
        aiServicePolicy = DEFAULT_AI_SERVICE_POLICY,
        isAiAdditionsConfigured = () => aiAdditionsClient.isConfigured(),
        resolveCallbackDestination: resolveDestination = resolveCallbackDestination,
        callbackDestinationLookups = {},
        notifyServiceInstantiated = (sessionId, payload) =>
            teacherNotifications?.serviceInstantiated?.(sessionId, payload),
        notifyStudentResult = (userId, event) => {
            if (!studentNotifications?.externalServiceResult) {
                return false;
            }
            studentNotifications.externalServiceResult(userId, event);
            return true;
        },
        validateDocument = validateStudentResultDocument,
        loadSessionLocale = loadSessionActivityLocale,
        saveChatMessage: saveMessage = saveChatMessage,
        resolveChatRoom = getOpenRoom,
        loadChatRoom = getChatRoomById,
    } = {}) {
        this.initialized      = false;
        this.services         = new Map();
        this.hookSubscribers  = new Map();
        this._jobsService     = jobsService ?? externalServiceJobsService;
        // Room-scoped jobs (#833), handed to adapters as `roomJobs`.
        this._roomJobsService = roomJobsService ?? externalServiceRoomJobsService;
        // Stored mediation decisions (#1222), handed to adapters as
        // `mediationDecisions`.
        this._mediationDecisionsService = mediationDecisionsService
            ?? externalServiceMediationDecisionsService;
        // What the report-building (#944) and student-results-reading
        // (#1125) hooks read, and how long each adapter is given to answer.
        this._reportResultsStore          = reportResultsStore ?? externalServiceReportResultsService;
        this._reportContributionTimeoutMs = reportContributionTimeoutMs;
        this._studentResultsTimeoutMs     = studentResultsTimeoutMs;
        // The services a session's design enables in any phase, none when it
        // was launched with its AI services off (#970); replaced in tests.
        this._loadSessionServiceIds       = loadSessionServiceIds;

        // Whether development adapters are registered (and usable). Read from
        // EXTERNAL_SERVICES_DEVELOPMENT_ADAPTERS unless a test injects it.
        this._developmentAdapters = developmentAdapters;
        this._importAdapter       = importAdapter;

        // The AI service policy gate (#815): the stored policy versions and
        // session pins, and whether a usable AI Additions connection exists.
        this._aiServicePolicy         = aiServicePolicy;
        this._isAiAdditionsConfigured = isAiAdditionsConfigured;
        // Verifies the destination of callbacks that match no job (#815).
        // `callbackDestinationLookups` ({ loadPhaseState,
        // loadPhaseExternalServices }) replaces its database reads in tests.
        this._resolveCallbackDestination = resolveDestination;
        this._callbackDestinationLookups = callbackDestinationLookups;
        // The phase state a room job's callback is checked against (#833).
        this._loadPhaseState = callbackDestinationLookups.loadPhaseState ?? createPhaseStateLoader();
        // Reads the rooms, items and responses a callback target names
        // (#1376); `callbackDestinationLookups.loadReferences` replaces it.
        this._loadCallbackReferences = callbackDestinationLookups.loadReferences
            ?? createCallbackReferenceLoader();

        this.uiTranslationProviders   = new Map();
        this.uiTranslationsCache      = new Map();
        this._now                     = now;
        this._uiTranslationsTimeoutMs = uiTranslationsTimeoutMs;

        this.caseAnalysisValidators   = new Map();
        this.designAnalysisValidators = new Map();
        // serviceId -> designAnalysisInput({ design, designCase }): whether a
        // design-scoped adapter applies to a design, and its input (#848).
        this.designAnalysisInputBuilders = new Map();
        // serviceId -> needsDesignAnalysis({ documentSchema, unit,
        // configuration }): whether a consumer needs a design analysis in a
        // phase with that configuration of it (#870).
        this.designAnalysisNeedPredicates = new Map();
        // serviceId -> getCallbackTarget(requestPayload): the destination a
        // callback payload names, checked against its job (#815).
        this.callbackTargetResolvers = new Map();
        this._caseAnalysesStore     = caseAnalysesStore;
        this._designAnalysesStore   = designAnalysesStore;
        // Tells the session's teachers that a service reported an
        // instantiation (#865), so their activity view can read it again.
        this._notifyServiceInstantiated = notifyServiceInstantiated;
        // Sends a result to a student's socket; false when the student socket
        // service is not initialized. Replaced in tests.
        this._notifyStudentResult = notifyStudentResult;
        // Validates documents published to students against the schema
        // copies (#1131); replaced in tests.
        this._validateDocument = validateDocument;
        // Reads the locale of a session's activity for student-results-reading
        // (helpers/activity-locale.js); replaced in tests.
        this._loadSessionLocale = loadSessionLocale;
        // Stores the chat messages adapters publish, in the room they name
        // (#1376) or the open room of their phase and group
        // (helpers/chat-rooms.js, #1373); replaced in tests.
        this._saveChatMessage = saveMessage;
        this._resolveChatRoom = resolveChatRoom;
        this._loadChatRoom    = loadChatRoom;

        this._capabilityDescriptors = capabilityDescriptors ?? new CapabilityDescriptorsClient({
            getDescriptorLink: serviceId => this.getServiceDescriptor(serviceId),
            requestJson:       (pathname, options) => aiAdditionsClient.requestJson(pathname, options),
            getConnectionKey:  () => aiAdditionsClient.getConnectionFingerprint(),
            now,
        });
    }

    get developmentAdaptersEnabled() {
        return this._developmentAdapters ?? developmentAdaptersEnabled();
    }

    // Registers every adapter of the catalog (#812): all production adapters,
    // and the development ones when EXTERNAL_SERVICES_DEVELOPMENT_ADAPTERS=true.
    // Registering only subscribes handlers; it must make no outbound call.
    // Whether an adapter receives events is decided at dispatch (the policy
    // gate, effectiveServiceIds).
    // `manifestPath` exists for tests; the application uses the shipped catalog.
    async initialize(manifestPath = DEFAULT_MANIFEST_PATH) {
        if (this.initialized) {
            return;
        }

        this.manifestPath = manifestPath;
        const manifest = await this.readManifest(manifestPath);
        assertValidCatalog(validateCatalog(manifest), manifestPath);
        for (const warning of catalogWarnings(manifest)) {
            console.warn(`[external-services] ${warning}.`);
        }

        for (const service of manifest.services) {
            await this.registerService(service, manifestPath);
        }

        this.initialized = true;
        console.info(`[external-services] Registered ${this.services.size} service adapter(s).`);
    }

    // The catalog is shipped code: a missing or unreadable file stops startup.
    async readManifest(manifestPath) {
        const content = await fs.readFile(manifestPath, "utf8");
        return JSON.parse(content);
    }

    async registerService(service, manifestPath) {
        assertValidCatalog(
            validateCatalogEntry(service).map(problem => `${service?.id ?? "entry"}: ${problem}`),
            manifestPath
        );

        const development = service.development === true;
        if (development && !this.developmentAdaptersEnabled) {
            console.info(
                `[external-services] Skipping development adapter ${service.id}: `
                + "EXTERNAL_SERVICES_DEVELOPMENT_ADAPTERS is not true."
            );
            return;
        }

        const hooks = normalizeHooks(service.hooks, service.id);

        if (service.capabilities !== undefined) {
            console.warn(
                `[external-services] Ignoring deprecated "capabilities" in ${service.id}: `
                + "response processing now follows the \"response\" scope (#726)."
            );
        }

        const normalizedService = {
            id:             service.id,
            description:    service.description || "",
            hooks,
            globalHooks:    normalizeGlobalHooks(service.globalHooks, hooks, service.id),
            scopes:         normalizeScopes(service.scopes, service.id),
            ui:             normalizeUi(service.ui, service.id),
            descriptor:     normalizeDescriptor(service.descriptor, service.requires, service.id),
            // The AI Additions services the adapter talks to (#812). The
            // service policy (#815) allows an adapter only when it allows all.
            requires:       [...service.requires],
            // The design analyses the adapter produces and needs (#863), as
            // `{ documentSchema, unit }`. See getDesignAnalysisConsumerIds().
            produces:       designAnalysisDeclaration(service.produces),
            consumes:       designAnalysisDeclaration(service.consumes),
            // `{ columnPrefix }`: the prefix of the columns the adapter adds
            // to reports (report-building, #944), or null.
            report:         service.report?.columnPrefix ? { columnPrefix: service.report.columnPrefix } : null,
            // The student outputs a development adapter declares in its
            // catalog entry (#1134), normalized like a descriptor's, or null.
            // Read only when the service links no descriptor (see
            // _manifestDeclaration()); production adapters cannot declare.
            studentOutputs: manifestStudentOutputs(service).studentOutputs,
            development,
            adapter:        service.adapter,
            callbackAuth:   service.callbackAuth && typeof service.callbackAuth === "object"
                ? {
                    allowedClientIds: Array.isArray(service.callbackAuth.allowedClientIds)
                        ? service.callbackAuth.allowedClientIds.filter(id => typeof id === "string" && id.trim())
                        : [],
                    requiredRoles: Array.isArray(service.callbackAuth.requiredRoles)
                        ? service.callbackAuth.requiredRoles.filter(r => typeof r === "string" && r.trim())
                        : [],
                }
                : null,

            // The item types whose responses the adapter processes (#1367),
            // for servicesForItemType() in catalog.js; [] when undeclared.
            supportedItemTypes: Array.isArray(service.supportedItemTypes)
                ? [...service.supportedItemTypes]
                : [],
        };

        this.services.set(normalizedService.id, normalizedService);

        const adapterUrl = new URL(service.adapter, pathToFileURL(path.resolve(manifestPath)));
        const adapterModule = await this._importAdapter(adapterUrl.href);
        const register = adapterModule.register || adapterModule.default?.register;
        const getUiTranslations = adapterModule.getUiTranslations
            || adapterModule.default?.getUiTranslations;
        const validateCaseAnalysisDocument = adapterModule.validateCaseAnalysisDocument
            || adapterModule.default?.validateCaseAnalysisDocument;
        const validateDesignAnalysisDocument = adapterModule.validateDesignAnalysisDocument
            || adapterModule.default?.validateDesignAnalysisDocument;
        const designAnalysisInput = adapterModule.designAnalysisInput
            || adapterModule.default?.designAnalysisInput;
        const needsDesignAnalysis = adapterModule.needsDesignAnalysis
            || adapterModule.default?.needsDesignAnalysis;
        const getCallbackTarget = adapterModule.getCallbackTarget
            || adapterModule.default?.getCallbackTarget;

        if (typeof getUiTranslations === "function") {
            this.uiTranslationProviders.set(normalizedService.id, getUiTranslations);
        } else if (normalizedService.scopes.includes("case")) {
            console.warn(
                `[external-services] Adapter ${service.adapter} exports no getUiTranslations(), `
                + `so case screens will show the id of ${normalizedService.id}.`
            );
        } else if (normalizedService.scopes.includes("design")) {
            console.warn(
                `[external-services] Adapter ${service.adapter} exports no getUiTranslations(), `
                + `so design screens will show the id of ${normalizedService.id}.`
            );
        }

        if (typeof validateCaseAnalysisDocument === "function") {
            this.caseAnalysisValidators.set(normalizedService.id, validateCaseAnalysisDocument);
        }

        if (typeof validateDesignAnalysisDocument === "function") {
            this.designAnalysisValidators.set(normalizedService.id, validateDesignAnalysisDocument);
        }

        if (typeof designAnalysisInput === "function") {
            this.designAnalysisInputBuilders.set(normalizedService.id, designAnalysisInput);
        } else if (normalizedService.scopes.includes("design")) {
            console.warn(
                `[external-services] Adapter ${service.adapter} exports no designAnalysisInput(), `
                + `so saving a design never runs ${normalizedService.id}.`
            );
        }

        if (typeof needsDesignAnalysis === "function") {
            this.designAnalysisNeedPredicates.set(normalizedService.id, needsDesignAnalysis);
        }

        if (typeof getCallbackTarget === "function") {
            this.callbackTargetResolvers.set(normalizedService.id, getCallbackTarget);
        }

        if (typeof register !== "function") {
            console.warn(`[external-services] Adapter ${service.adapter} does not export register().`);
            return;
        }

        const caseAnalyses = createCaseAnalysesAccess(
            this._caseAnalysesStore,
            normalizedService.id
        );
        const designAnalyses = createDesignAnalysesAccess(
            this._designAnalysesStore,
            normalizedService.id
        );

        await register({
            service:   normalizedService,
            subscribe: (hookName, handler) => {
                this.subscribe(normalizedService.id, hookName, handler);
            },
            publishStudentResult:    payload => this.publishStudentResult(normalizedService.id, payload),
            publishGroupChatMessage: payload => this.publishGroupChatMessage(normalizedService.id, payload),
            aiAdditionsClient,
            caseAnalyses,
            designAnalyses,
            roomJobs:                createRoomJobsAccess(this._roomJobsService, normalizedService.id),
            mediationDecisions:      createMediationDecisionsAccess(
                this._mediationDecisionsService,
                normalizedService.id
            ),
            sessionInputs: Object.freeze({
                declares:   name => this.declaresSessionInput(normalizedService.id, name),
                descriptor: ({ sessionId }) =>
                    this.getSessionServiceInstanceConfiguration(normalizedService.id, sessionId),
            }),
        });
    }

    subscribe(serviceId, hookName, handler) {
        if (!isValidHookName(hookName)) {
            console.warn(`[external-services] Ignoring non-kebab-case hook subscription "${hookName}" from ${serviceId}.`);
            return;
        }

        if (typeof handler !== "function") {
            console.warn(`[external-services] Ignoring non-function handler for ${serviceId}:${hookName}.`);
            return;
        }

        if (hookName === REPORT_BUILDING_HOOK && !this._acceptsReportBuildingHandler(serviceId)) {
            return;
        }

        if (hookName === STUDENT_RESULTS_READING_HOOK
            && !this._acceptsStudentResultsReadingHandler(serviceId)) {
            return;
        }

        if (EPHEMERAL_HOOKS.includes(hookName) && !this._declaresHook(serviceId, hookName)) {
            return;
        }

        if (!this.hookSubscribers.has(hookName)) {
            this.hookSubscribers.set(hookName, []);
        }

        this.hookSubscribers.get(hookName).push({ serviceId, handler });
    }

    // A report-building handler (#944) is accepted only from a service whose
    // catalog entry lists the hook and declares its report column prefix, and
    // only once per service.
    _acceptsReportBuildingHandler(serviceId) {
        const service = this.services.get(serviceId);
        if (!service?.hooks.includes(REPORT_BUILDING_HOOK) || !service.report) {
            console.warn(
                `[external-services] Ignoring the ${REPORT_BUILDING_HOOK} handler of ${serviceId}: `
                + "its catalog entry must list the hook and declare report.columnPrefix."
            );
            return false;
        }
        return !this._hasCollectingHandler(serviceId, REPORT_BUILDING_HOOK);
    }

    // A student-results-reading handler (#1125) is accepted only from a
    // service whose catalog entry lists the hook, and only once per service.
    _acceptsStudentResultsReadingHandler(serviceId) {
        const service = this.services.get(serviceId);
        if (!service?.hooks.includes(STUDENT_RESULTS_READING_HOOK)) {
            console.warn(
                `[external-services] Ignoring the ${STUDENT_RESULTS_READING_HOOK} handler of `
                + `${serviceId}: its catalog entry must list the hook.`
            );
            return false;
        }
        return !this._hasCollectingHandler(serviceId, STUDENT_RESULTS_READING_HOOK);
    }

    // Whether the catalog entry of `serviceId` lists `hookName`, which an
    // ephemeral hook handler requires (#654); warns when it does not.
    _declaresHook(serviceId, hookName) {
        if (this.services.get(serviceId)?.hooks.includes(hookName)) {
            return true;
        }
        console.warn(
            `[external-services] Ignoring the ${hookName} handler of ${serviceId}: `
            + "its catalog entry must list the hook."
        );
        return false;
    }

    // Whether `serviceId` already has a handler for a collecting hook, which
    // takes one per service; a second one is ignored with a warning.
    _hasCollectingHandler(serviceId, hookName) {
        const subscribers = this.hookSubscribers.get(hookName) || [];
        if (subscribers.some(subscriber => subscriber.serviceId === serviceId)) {
            console.warn(
                `[external-services] Ignoring a second ${hookName} handler of ${serviceId}.`
            );
            return true;
        }
        return false;
    }

    listServices() {
        return Array.from(this.services.values()).map(({
            id,
            description,
            hooks,
            globalHooks = [],
            scopes = [],
            ui = { component: null },
            descriptor = null,
            requires = [],
            development = false,
        }) => ({
            id,
            description,
            hooks,
            globalHooks,
            scopes,
            ui,
            // Only the descriptor id leaves the registry; the route stays internal.
            descriptor: descriptor ? { serviceId: descriptor.serviceId } : null,
            requires,
            development,
        }));
    }

    // The capability descriptor link of a registered service, or null when it
    // is unknown or declares none.
    getServiceDescriptor(serviceId) {
        const descriptor = this.services.get(serviceId)?.descriptor;
        return descriptor ? { ...descriptor } : null;
    }

    // The normalized instance configuration that a usable service's capability
    // descriptor advertises, in the descriptor locale for `locale` (#727). Null for
    // unknown or unusable services (under the current policy version, or
    // `policyVersion` when the caller already read it) and for services without
    // a descriptor; `{ available: false, reason }` when the descriptor cannot be
    // fetched.
    async getServiceInstanceConfiguration(serviceId, locale, { policyVersion } = {}) {
        if (!await this.isServiceUsable(serviceId, { policyVersion })) {
            return null;
        }

        return this._capabilityDescriptors.getInstanceConfiguration(serviceId, locale);
    }

    // The normalized instance configuration of service `serviceId` under the
    // AI service policy version session `sessionId` is pinned to, as its
    // hooks follow it, for the case inputs an adapter sends to a session or
    // room (#1221, helpers/case-session-inputs.js). Read in the locale the
    // design validation reads (services/case-input-validation.service.js), so
    // both share a descriptor cache entry; declarations and defaults do not
    // depend on it. Null or `{ available: false }` as
    // getServiceInstanceConfiguration() answers.
    async getSessionServiceInstanceConfiguration(serviceId, sessionId) {
        return this.getServiceInstanceConfiguration(serviceId, CASE_INPUTS_DESCRIPTOR_LOCALE, {
            policyVersion: await this.getSessionPolicyVersion(sessionId),
        });
    }

    // Whether the capability descriptor of service `serviceId` declares the
    // session input `name` (#1178), such as Polyadic's `phase_clock`. Read
    // from the descriptor cache (capability-descriptors.service.js), so it
    // costs a request only when the cache has nothing in date. False for a
    // service without a descriptor and while its descriptor is unavailable.
    // It never throws.
    async declaresSessionInput(serviceId, name) {
        try {
            const inputs = await this._capabilityDescriptors.sessionInputs(serviceId);
            return Array.isArray(inputs) && inputs.includes(name);
        } catch (error) {
            console.warn(`[external-services] Could not read the session inputs of ${serviceId}: `
                + (error?.message || error?.name || "unknown error"));
            return false;
        }
    }

    // Asks the adapter for its UI texts. Valid texts are kept for ten minutes.
    // After a failure the previous texts (or null) are kept for a minute, so an
    // unavailable service does not slow down every listing.
    async getServiceUiTranslations(serviceId) {
        const provider = this.uiTranslationProviders.get(serviceId);
        if (!provider) {
            return null;
        }

        const cached = this.uiTranslationsCache.get(serviceId);
        if (cached && cached.expiresAt > this._now()) {
            return cached.translations;
        }

        try {
            const translations = normalizeUiTranslations(await withTimeout(
                Promise.resolve().then(() => provider()),
                this._uiTranslationsTimeoutMs
            ));

            if (!translations) {
                const locales = UI_LOCALES.join(" and ");
                throw new Error(`expected a label and a description in ${locales}`);
            }

            this.uiTranslationsCache.set(serviceId, {
                translations,
                expiresAt: this._now() + UI_TRANSLATIONS_TTL_MS,
            });
            return translations;
        } catch (error) {
            console.warn(
                `[external-services] UI translations of ${serviceId} are unavailable: `
                + error.message
            );

            const previous = cached?.translations ?? null;
            this.uiTranslationsCache.set(serviceId, {
                translations: previous,
                expiresAt:    this._now() + UI_TRANSLATIONS_RETRY_MS,
            });
            return previous;
        }
    }

    // -- AI service policy gate (#815, epic #810) --
    //
    // effectiveServiceIds() is the one place that decides whether a registered
    // adapter may receive events. Every dispatch path (phase, activity, case
    // and global hooks), every listing and the descriptor lookups go through
    // it. Callbacks are the one exception: one that matches a job goes to the
    // job's destination whatever the policy; one that matches no job is checked
    // against its destination session's pinned version (dispatchServiceHook).
    // The collecting hooks deliver no event and keep their own rules:
    // report-building skips the policy (collectReportContributions), and
    // student-results-reading follows the session's pin without requiring
    // the connection (studentResultsServiceIds).
    //
    // - A production adapter passes when every AI Additions service in its
    //   `requires` is in `policyVersion.allowedServiceIds`, its own id is not
    //   in `policyVersion.disabledAdapterIds` (#864), and a usable AI
    //   Additions connection is stored (`isAiAdditionsConfigured`).
    // - A development adapter (the mocks) requires no AI Additions service, so
    //   it passes whenever it is registered, which only happens with
    //   EXTERNAL_SERVICES_DEVELOPMENT_ADAPTERS=true, whatever the policy or the
    //   connection.
    //
    // Which version applies is decided by resolveHookPolicyVersion() for
    // hooks; listings, descriptor lookups and callbacks use the current one.

    // Whether `service` is allowed by `policyVersion`, ignoring the connection:
    // its AI Additions services are allowed and the version does not switch
    // the adapter itself off.
    isAllowedByPolicy(service, policyVersion) {
        if (!service) {
            return false;
        }
        if (service.development === true) {
            return this.developmentAdaptersEnabled;
        }

        const allowed = Array.isArray(policyVersion?.allowedServiceIds)
            ? policyVersion.allowedServiceIds
            : [];
        const disabled = Array.isArray(policyVersion?.disabledAdapterIds)
            ? policyVersion.disabledAdapterIds
            : [];
        const requires = Array.isArray(service.requires) ? service.requires : [];
        return requires.length > 0
            && requires.every(id => allowed.includes(id))
            && !disabled.includes(service.id);
    }

    // Whether a usable AI Additions connection is stored. A failure to read it
    // counts as no connection, so nothing is sent.
    async hasAiAdditionsConnection() {
        try {
            return (await this._isAiAdditionsConfigured()) === true;
        } catch (error) {
            console.error("[external-services] Could not read the AI Additions connection.", error);
            return false;
        }
    }

    /**
     * The policy gate: the ids among `requestedIds` that may receive events
     * under `policyVersion`, without duplicates and in order. Unknown ids are
     * dropped. Production adapters also need a usable AI Additions connection;
     * development adapters need neither the policy nor the connection.
     * @param {string[]} requestedIds
     * @param {{ allowedServiceIds: ReadonlyArray<string>,
     *           disabledAdapterIds?: ReadonlyArray<string> } | null} policyVersion
     *        null (no version could be read) allows no production adapter.
     * @returns {Promise<string[]>}
     */
    async effectiveServiceIds(requestedIds = [], policyVersion = null) {
        const allowed = Array.from(new Set(requestedIds))
            .filter(serviceId => this.isAllowedByPolicy(this.services.get(serviceId), policyVersion));

        const needsConnection = allowed.some(serviceId => !this.services.get(serviceId).development);
        if (!needsConnection || await this.hasAiAdditionsConnection()) {
            return allowed;
        }

        return allowed.filter(serviceId => this.services.get(serviceId).development);
    }

    // The current policy version, or null when it cannot be read.
    async getCurrentPolicyVersion() {
        try {
            return await this._aiServicePolicy.getCurrentPolicyVersion();
        } catch (error) {
            console.error("[external-services] Could not read the current AI service policy.", error);
            return null;
        }
    }

    // A policy version by id, or null when it is unknown or cannot be read.
    async getPolicyVersion(versionId) {
        try {
            return await this._aiServicePolicy.getPolicyVersion(versionId);
        } catch (error) {
            console.error(`[external-services] Could not read AI service policy version ${versionId}.`, error);
            return null;
        }
    }

    // The version a session is pinned to, or null when it cannot be read.
    async getSessionPolicyVersion(sessionId) {
        try {
            const versionId = await this._aiServicePolicy.getSessionPolicyVersionId(sessionId);
            return versionId === null ? null : await this._aiServicePolicy.getPolicyVersion(versionId);
        } catch (error) {
            console.error(
                `[external-services] Could not read the AI service policy of session ${sessionId}.`,
                error
            );
            return null;
        }
    }

    // Which policy version a hook follows: the current one for
    // NON_SESSION_HOOKS (case-created, design-created, design-updated), the
    // session's pinned version for every other hook. A session hook without
    // `context.sessionId` follows no version, so only development adapters
    // receive it.
    async resolveHookPolicyVersion(hookName, context = {}) {
        if (NON_SESSION_HOOKS.includes(hookName)) {
            return this.getCurrentPolicyVersion();
        }

        const sessionId = context?.sessionId;
        if (sessionId === undefined || sessionId === null) {
            console.warn(
                `[external-services] Hook ${hookName} has no sessionId, so it follows no AI `
                + "service policy version."
            );
            return null;
        }

        return this.getSessionPolicyVersion(sessionId);
    }

    // The usable ids among `serviceIds` under `policyVersion`, or the current
    // version when it is not given. The current version is read only when a
    // production adapter is among them.
    async usableServiceIds(serviceIds = [], { policyVersion } = {}) {
        const ids = Array.from(new Set(serviceIds)).filter(serviceId => this.services.has(serviceId));
        const needsPolicy = ids.some(serviceId => !this.services.get(serviceId).development);
        const version = policyVersion !== undefined || !needsPolicy
            ? policyVersion ?? null
            : await this.getCurrentPolicyVersion();
        return this.effectiveServiceIds(ids, version);
    }

    // Whether one service is usable (see usableServiceIds).
    async isServiceUsable(serviceId, options = {}) {
        return (await this.usableServiceIds([serviceId], options)).length === 1;
    }

    // The catalog entries of the usable services (see usableServiceIds), in
    // catalog order. Teacher listings and the student descriptor use it.
    async listUsableServices(options = {}) {
        const services = this.listServices();
        const usable = new Set(await this.usableServiceIds(
            services.map(service => service.id),
            options
        ));
        return services.filter(service => usable.has(service.id));
    }

    async getUsableServiceIdsForGlobalHook(hookName, options = {}) {
        return this.usableServiceIds(Array.from(this.services.values())
            .filter(service => Array.isArray(service.globalHooks)
                && service.globalHooks.includes(hookName))
            .map(service => service.id), options);
    }

    async getUsableServiceIdsForScope(scope, options = {}) {
        return this.usableServiceIds(Array.from(this.services.values())
            .filter(service => Array.isArray(service.scopes)
                && service.scopes.includes(scope))
            .map(service => service.id), options);
    }

    // The adapter's optional validateCaseAnalysisDocument(), which checks
    // teacher edits of its analyses, or null when it accepts none.
    getCaseAnalysisValidator(serviceId) {
        return this.caseAnalysisValidators.get(serviceId) || null;
    }

    // The adapter's optional validateDesignAnalysisDocument(), which checks
    // teacher edits of its design analyses, or null when it accepts none.
    getDesignAnalysisValidator(serviceId) {
        return this.designAnalysisValidators.get(serviceId) || null;
    }

    // The adapter's optional designAnalysisInput(), which says whether it
    // applies to a design and computes its input and input hash (#848), or
    // null when it exports none.
    getDesignAnalysisInputBuilder(serviceId) {
        return this.designAnalysisInputBuilders.get(serviceId) || null;
    }

    /**
     * The registered adapters that consume a design analysis `producerId`
     * produces (#863): those whose `consumes` names one of the producer's
     * `produces` schemas for `unit`. Only registered adapters count, so a
     * development consumer counts only with development adapters on. Whether
     * they are usable is the policy gate's business (usableServiceIds()).
     *
     * @param {string} producerId
     * @param {Object} [options]
     * @param {string} [options.unit="question"] - One of DESIGN_ANALYSIS_UNITS.
     * @returns {string[]} Consumer ids in catalog order; [] for an unknown
     *     producer or one that produces nothing for `unit`.
     */
    getDesignAnalysisConsumerIds(producerId, { unit = "question" } = {}) {
        const schemas = new Set((this.services.get(producerId)?.produces ?? [])
            .filter(item => item.unit === unit)
            .map(item => item.documentSchema));
        if (schemas.size === 0) {
            return [];
        }

        return Array.from(this.services.values())
            .filter(service => (service.consumes ?? [])
                .some(item => item.unit === unit && schemas.has(item.documentSchema)))
            .map(service => service.id);
    }

    /**
     * Whether a consumer needs a design analysis `producerId` produces, in a
     * phase whose stored configuration of the consumer is `configuration`
     * (#870). The consumer's adapter may export
     * `needsDesignAnalysis({ documentSchema, unit, configuration })`; without
     * it, or when it throws, the consumer needs the analysis in every phase
     * that enables it. The catalog's `consumes` still says what it may need.
     *
     * @param {string} consumerId
     * @param {Object} options
     * @param {string} options.producerId
     * @param {string} [options.unit="question"]
     * @param {Object} [options.configuration] - The phase's stored
     *     configuration of the consumer, `{}` when it has none.
     * @returns {boolean} false only when the adapter says so for every schema
     *     the producer produces for `unit` that the consumer consumes.
     */
    consumerNeedsDesignAnalysis(
        consumerId,
        { producerId, unit = "question", configuration = {} } = {}
    ) {
        const needs = this.designAnalysisNeedPredicates.get(consumerId);
        if (!needs) {
            return true;
        }

        const produced = new Set((this.services.get(producerId)?.produces ?? [])
            .filter(item => item.unit === unit)
            .map(item => item.documentSchema));
        const schemas = (this.services.get(consumerId)?.consumes ?? [])
            .filter(item => item.unit === unit && produced.has(item.documentSchema))
            .map(item => item.documentSchema);

        try {
            return schemas.length === 0 || schemas.some(documentSchema => needs({
                documentSchema,
                unit,
                configuration: { ...configuration },
            }) !== false);
        } catch (error) {
            console.warn(`[external-services] needsDesignAnalysis() of ${consumerId} failed; `
                + "the phase is selected.", error?.message || error);
            return true;
        }
    }

    /**
     * The registered adapters whose case analysis holds a document of schema
     * `documentSchema` (#1220): those whose catalog entry `produces` it with
     * unit `case`. A case analysis is stored per case and adapter, so these
     * are the `case_analyses.service_id` values to read for the schema. Only
     * registered adapters count; whether they are usable now is not asked,
     * since a document already stored stays the case's.
     *
     * @param {string} documentSchema - Such as `topic-listing/v1`.
     * @returns {string[]} Adapter ids in catalog order; [] when none.
     */
    getCaseAnalysisProducerIds(documentSchema) {
        return Array.from(this.services.values())
            .filter(service => (service.produces ?? []).some(item =>
                item.unit === CASE_ANALYSIS_UNIT && item.documentSchema === documentSchema))
            .map(service => service.id);
    }

    getServiceById(serviceId) {
        return this.services.get(serviceId) || null;
    }

    // Callback callers are authorized for every registered adapter, usable or
    // not; dispatchServiceHook then decides where, if anywhere, the callback
    // may be delivered.
    authorizeCallbackCaller(serviceId, authContext) {
        const service = this.services.get(serviceId);
        if (!service) {
            const error = new Error(`Unknown external service: ${serviceId}`);
            error.statusCode = 404;
            throw error;
        }

        if (!service.callbackAuth || authContext?.disabled === true) {
            return;
        }

        const { allowedClientIds, requiredRoles } = service.callbackAuth;

        if (allowedClientIds.length > 0) {
            const callerClientId = authContext?.clientId || null;
            if (!callerClientId || !allowedClientIds.includes(callerClientId)) {
                const error = new Error(`Caller client id "${callerClientId}" is not authorized to post callbacks for service "${serviceId}".`);
                error.statusCode = 403;
                throw error;
            }
        }

        if (requiredRoles.length > 0) {
            const callerRoles = Array.isArray(authContext?.roles) ? authContext.roles : [];
            const missingRole = requiredRoles.find(role => !callerRoles.includes(role));
            if (missingRole) {
                const error = new Error(`Caller is missing required role "${missingRole}" for service "${serviceId}".`);
                error.statusCode = 403;
                throw error;
            }
        }
    }

    async _dispatchOneHandler({
        hookName, serviceId, handler, context, enabledServiceIds, serviceConfigurations,
        presetJobId = null,
    }) {
        const job = await this._jobsService.createJob({
            id:             presetJobId,
            serviceId,
            hookName,
            sessionId:      context.sessionId      ?? null,
            phaseId:        context.phaseId        ?? null,
            groupId:        context.groupId        ?? null,
            userId:         context.userId         ?? null,
            // The ids of the generic model a v2 context names (#1376).
            itemInstanceId: context.itemInstanceId ?? null,
            responseId:     context.responseId     ?? null,
            chatMessageId:  context.chatMessageId  ?? null,
            chatRoomId:     context.chatRoomId     ?? null,
            // The response or chat message the hook processed (#946).
            source:         context.source         ?? null,
        }).catch(() => null);

        // A preset id keeps identifying the work even when its job row could
        // not be created.
        const jobId = job?.id ?? presetJobId;

        // A job created after a phase restart for an item instance it
        // superseded or a chat room it closed (epic #1414, #1430): the
        // restart's transaction only cancelled the jobs that existed then.
        // The job is cancelled and its work not started, with the reason a
        // late callback would be discarded for.
        const replaced = await this._replacedReferenceReason(context);
        if (replaced) {
            if (job?.id) {
                await this._jobsService
                    .updateJobStatus(job.id, JOB_STATUS.CANCELLED,
                        { completedAt: new Date().toISOString() })
                    .catch(() => null);
            }
            console.info(`[external-services] Did not dispatch a ${serviceId} job for ${hookName}: `
                + `${replaced}.`, JSON.stringify({ jobId }));
            return { discarded: replaced, jobId };
        }

        const serviceContext = {
            ...context,
            serviceId,
            jobId,
            correlationId:        jobId,
            enabledServiceIds:    Array.from(enabledServiceIds),
            serviceConfiguration: serviceConfigurationFor(serviceConfigurations, serviceId),
        };

        if (jobId) {
            const dispatched = await this._jobsService
                .updateJobStatus(jobId, JOB_STATUS.DISPATCHED, { dispatchedAt: new Date().toISOString() })
                .catch(() => null);
            // A phase restart cancelled the job it just created (epic #1414):
            // its work is not started. A preset id without a row also updates
            // nothing, so only a created job counts.
            if (job?.id && dispatched === false) {
                console.info(`[external-services] Did not dispatch a cancelled ${serviceId} job `
                    + `for ${hookName}.`, JSON.stringify({ jobId }));
                return { discarded: CALLBACK_DISCARD_REASON.JOB_CANCELLED, jobId };
            }
        }

        try {
            return await handler(serviceContext, {
                callback: result => this.recordCallbackResult({
                    hookName,
                    serviceId,
                    result,
                    context: serviceContext,
                }),
                reportInstantiation: report => this.recordInstantiationReport({
                    hookName,
                    serviceId,
                    jobId,
                    report,
                    context: serviceContext,
                }),
            });
        } catch (err) {
            if (jobId) {
                await this._jobsService
                    .updateJobStatus(jobId, JOB_STATUS.FAILED)
                    .catch(() => null);
            }
            throw err;
        }
    }

    // Why a hook about `context`'s item instance or chat room must not be
    // dispatched: CALLBACK_DISCARD_REASON.ITEM_SUPERSEDED or ROOM_CLOSED once a
    // phase restart replaced it (#1430), or null. A context that names
    // neither is not read; a failed read lets the dispatch go on, as before.
    async _replacedReferenceReason(context) {
        const { itemInstanceId, chatRoomId } = jobReferences(context ?? {});
        if (itemInstanceId === null && chatRoomId === null) {
            return null;
        }
        try {
            const replaced = await this._jobsService
                .readReplacedReferences({ itemInstanceId, chatRoomId });
            return callbackDiscardReason({ status: null, ...replaced });
        } catch (error) {
            console.error("[external-services] Could not read whether a hook's item instance "
                + "or chat room was replaced; it is dispatched.", describeError(error));
            return null;
        }
    }

    // The ids among `requestedIds` (registered services) that may receive
    // `hookName` for the item type of `context` (#1376): for a response hook,
    // those whose `supportedItemTypes` name `context.itemType`; for any other
    // hook, all of them.
    itemTypeServiceIds(hookName, context, requestedIds) {
        if (!RESPONSE_HOOKS.includes(hookName)) {
            return requestedIds;
        }
        const supporting = new Set(servicesForItemType(
            requestedIds.map(serviceId => this.services.get(serviceId)),
            context?.itemType
        ).map(service => service.id));
        return requestedIds.filter(serviceId => supporting.has(serviceId));
    }

    // The ids among `requestedIds` that pass the policy gate for `hookName`.
    async policyEnabledServiceIds(hookName, context, requestedIds) {
        // Only production adapters depend on the policy, so the version is
        // read only when one of them is requested.
        const needsPolicy = requestedIds
            .some(serviceId => !this.services.get(serviceId).development);
        const policyVersion = needsPolicy
            ? await this.resolveHookPolicyVersion(hookName, context)
            : null;

        return this.effectiveServiceIds(requestedIds, policyVersion);
    }

    // The ids among `requestedIds` that receive an erasure hook
    // (ERASURE_HOOKS): every registered one, whatever the policy, but
    // production adapters only with a usable AI Additions connection.
    async erasureServiceIds(requestedIds = []) {
        const registered = Array.from(new Set(requestedIds))
            .filter(serviceId => this.services.has(serviceId));
        const isDevelopment = serviceId => this.services.get(serviceId).development;
        if (registered.every(isDevelopment) || await this.hasAiAdditionsConnection()) {
            return registered;
        }
        return registered.filter(isDevelopment);
    }

    // Runs the handlers of the effective services among
    // `options.enabledServiceIds` for `hookName`: the policy gate
    // (effectiveServiceIds) drops the others, under the version
    // resolveHookPolicyVersion() picks for the hook (the session's pinned
    // version, or the current one for NON_SESSION_HOOKS). Each handler's context
    // carries `serviceConfiguration`, its entry in
    // `options.serviceConfigurations` (the phase's settings, #734) or {}.
    // `options.jobIds` maps service ids to job ids chosen by the caller, for
    // work it reserved before dispatching. The other services get a new id.
    //
    // phase-ended and activity-finished first close the room jobs they end
    // (closeRoomJobsForHook), before and regardless of the gate.
    //
    // A hook about one response (RESPONSE_HOOKS) goes only to the services
    // whose `supportedItemTypes` name the context's `itemType`
    // (servicesForItemType(), #1376); a service without the declaration
    // receives none.
    async dispatchHook(hookName, context, options = {}) {
        // report-building and student-results-reading have their own
        // collecting dispatches (collectReportContributions,
        // collectStudentResults), and participant-activity its ephemeral one
        // (dispatchEphemeralHook), which create no jobs.
        if (COLLECTING_HOOKS.includes(hookName) || EPHEMERAL_HOOKS.includes(hookName)) {
            console.warn(`[external-services] ${hookName} is not dispatched through dispatchHook().`);
            return [];
        }

        if (!this.initialized) {
            await this.initialize();
        }

        await this.closeRoomJobsForHook(hookName, context);

        const requestedIds = this.itemTypeServiceIds(hookName, context,
            Array.from(new Set(options.enabledServiceIds || []))
                .filter(serviceId => this.services.has(serviceId)));
        if (requestedIds.length === 0) {
            return [];
        }

        const enabledServiceIds = new Set(ERASURE_HOOKS.includes(hookName)
            ? await this.erasureServiceIds(requestedIds)
            : await this.policyEnabledServiceIds(hookName, context, requestedIds));
        if (enabledServiceIds.size === 0) {
            return [];
        }

        const jobIds = options.jobIds || {};
        const subscribers = this.hookSubscribers.get(hookName) || [];
        const selectedSubscribers = subscribers.filter(({ serviceId }) => enabledServiceIds.has(serviceId));
        const serviceConfigurations = options.serviceConfigurations || {};

        return Promise.allSettled(selectedSubscribers.map(({ serviceId, handler }) =>
            this._dispatchOneHandler({
                hookName, serviceId, handler, context, enabledServiceIds, serviceConfigurations,
                presetJobId: Object.hasOwn(jobIds, serviceId) ? jobIds[serviceId] : null,
            })
        ));
    }

    /**
     * Dispatches an ephemeral hook (EPHEMERAL_HOOKS, epic #601, #654): a
     * signal about what is happening right now, such as a participant writing
     * in a group chat (`participant-activity`).
     *
     * The services called are those subscribed to the hook (which their
     * catalog entry lists, see subscribe()) that are among
     * `enabledServiceIds` and pass the AI service policy gate
     * (policyEnabledServiceIds(): the session's pinned policy version and a
     * usable AI Additions connection, as for dispatchHook()). The caller
     * resolves `enabledServiceIds` from the phase's services, which are none
     * when the activity was launched with its AI services off (#970).
     *
     * No job is created, no `jobId` or `correlationId` is injected, no
     * `callback` is passed and no result is collected: each handler receives
     * only the normalized context (normalizeEphemeralContext()) and its
     * `serviceId`. Handlers run concurrently; one that throws is logged
     * without content and affects neither the others nor the caller.
     *
     * @param {string} hookName - One of EPHEMERAL_HOOKS.
     * @param {Object} context - For `participant-activity`: the v2 context
     *     `{ contextVersion, kind, sessionId, phaseId, groupId, chatRoomId,
     *     userId, receivedAt, ttlSeconds }`; other fields are dropped.
     * @param {{ enabledServiceIds?: string[] }} [options]
     * @returns {Promise<{ serviceId: string, status: "delivered"|"failed" }[]>}
     *     One outcome per service called.
     * @throws {TypeError} For a hook outside EPHEMERAL_HOOKS or an invalid
     *     context, before any service is called.
     */
    async dispatchEphemeralHook(hookName, context, { enabledServiceIds = [] } = {}) {
        if (!EPHEMERAL_HOOKS.includes(hookName)) {
            throw new TypeError(`${hookName} is not an ephemeral hook.`);
        }
        const serviceContext = normalizeEphemeralContext(hookName, context);

        if (!this.initialized) {
            await this.initialize();
        }

        const requested = new Set(enabledServiceIds);
        const subscribed = (this.hookSubscribers.get(hookName) || [])
            .filter(({ serviceId }) => requested.has(serviceId) && this.services.has(serviceId));
        if (subscribed.length === 0) {
            return [];
        }

        const allowed = new Set(await this.policyEnabledServiceIds(
            hookName,
            serviceContext,
            Array.from(new Set(subscribed.map(({ serviceId }) => serviceId)))
        ));
        const subscribers = subscribed.filter(({ serviceId }) => allowed.has(serviceId));
        if (subscribers.length === 0) {
            return [];
        }

        return runEphemeralHandlers({ hookName, context: serviceContext, subscribers });
    }

    /**
     * Closes the live room jobs a lifecycle hook ends (#833), for every
     * service: phase-ended closes those of its phase, activity-finished those
     * of every phase of the session. This is local, adapter-agnostic
     * finalization: it runs before the policy and connection gate and whether
     * or not any adapter receives the hook, so a room job never outlives its
     * phase because its adapter was not usable at that moment. It reads only
     * the database, so it also closes jobs opened before a backend restart. It is
     * idempotent; a failure is logged, and callbacks still meet the phase
     * check of dispatchServiceHook().
     *
     * The phase-ended of a phase restart (`reason: "restart"`, epic #1414)
     * closes only the room jobs of the chat rooms the restart closed (and
     * those that record no room): the phase goes on, and a room job a
     * message already opened for one of its new rooms stays open.
     * @returns {Promise<number>} How many room jobs were closed.
     */
    async closeRoomJobsForHook(hookName, context = {}) {
        const phaseOf = ROOM_JOB_CLOSING_HOOKS[hookName];
        const sessionId = positiveId(context?.sessionId);
        if (!phaseOf || sessionId === null) {
            return 0;
        }

        const phaseId = phaseOf(context);
        if (hookName === "phase-ended" && positiveId(phaseId) === null) {
            return 0;
        }

        try {
            return await this._roomJobsService.closeRoomJobs({
                sessionId,
                phaseId:         phaseId === null ? null : positiveId(phaseId),
                closedRoomsOnly: hookName === "phase-ended" && context?.reason === "restart",
            });
        } catch (error) {
            console.error(`[external-services] Could not close the room jobs ended by ${hookName}.`, error);
            return 0;
        }
    }

    // Checks that a room job's phase is still the session's active phase and
    // its activity in progress (#833), in case its closure was missed. A room
    // job whose phase is over is closed (best effort) and refused with 409; a
    // failed lookup answers 503 and leaves the result pending.
    async _assertRoomJobPhaseActive(job, serviceId) {
        let state;
        try {
            state = await this._loadPhaseState({
                sessionId: job.sessionId,
                phaseId:   job.phaseId,
                groupId:   job.groupId ?? null,
                userId:    null,
            });
        } catch (error) {
            console.error(`[external-services] Could not read the phase state of a ${serviceId} callback.`, error);
            throw Object.assign(
                new Error("The phase state of the callback could not be read; try again later."),
                { statusCode: 503, code: "callback_lookup_failed" }
            );
        }

        if (!isActivePhaseState(state, job.phaseId)) {
            await this._roomJobsService.closeRoomJob(job.id).catch(error => console.error(
                `[external-services] Could not close a ${serviceId} room job whose phase is over.`, error));
            throw roomJobClosedError(serviceId);
        }
    }

    // Dispatches a design-independent hook to the services that opted into it
    // through `globalHooks` in the manifest. Jobs, correlation ids, callback
    // handling, and error isolation are identical to dispatchHook().
    // `options.serviceIds` narrows the audience to those services, so a
    // caller can dispatch to one service at a time and read its outcome
    // (the user erasure processor, #876).
    async dispatchGlobalHook(hookName, context, { serviceIds = null } = {}) {
        if (!this.initialized) {
            await this.initialize();
        }

        // dispatchHook() applies the policy gate for this hook.
        return this.dispatchHook(hookName, context, {
            enabledServiceIds: this.globalHookServiceIds(hookName)
                .filter(serviceId => serviceIds === null || serviceIds.includes(serviceId)),
        });
    }

    // The ids of the registered services that list `hookName` in
    // `globalHooks`, in catalog order, whether or not they are usable.
    globalHookServiceIds(hookName) {
        return Array.from(this.services.values())
            .filter(service => Array.isArray(service.globalHooks)
                && service.globalHooks.includes(hookName))
            .map(service => service.id);
    }

    /**
     * Collects the contributions of the services that worked in a session to
     * one of its reports (report-building, #944): those registered, subscribed
     * to the hook and with at least one job in the session, whatever the AI
     * service policy says today. Each handler is awaited under a timeout and
     * receives `(context, { results, signal })`; no job or result row is
     * created and no `callback` is passed. See
     * external-service-report-contributions.js.
     *
     * @param {"responses"|"chat_transcript"} reportType
     * @param {{ sessionId: number, rows: Object[] }} context
     * @param {{ reservedColumnIds?: Iterable<string> }} [options] - The
     *     report's own column ids, which contributions may not reuse.
     * @returns {Promise<Object[]>} One outcome per asked service.
     */
    async collectReportContributions(reportType, context, { reservedColumnIds = [] } = {}) {
        if (!this.initialized) {
            await this.initialize();
        }

        return collectReportContributions({
            reportType,
            context,
            services:     this.services,
            subscribers:  this.hookSubscribers.get(REPORT_BUILDING_HOOK) || [],
            resultsStore: this._reportResultsStore,
            timeoutMs:    this._reportContributionTimeoutMs,
            reservedColumnIds,
        });
    }

    /**
     * Collects the results the services enabled for a session published to
     * one of its students, rebuilt by their adapters from the stored
     * callbacks (student-results-reading, epic #1123, #1125). The services
     * asked are those registered and subscribed to the hook that
     * studentResultsServiceIds() finds enabled for the session. Each handler
     * is awaited under a timeout and receives `({ serviceId, sessionId,
     * userId, locale }, { results, signal })`, where `locale` is the
     * activity's locale (`es_CL`, `en_US`) or null, read once per call so
     * handlers need no database access; no job or result row is created, no
     * `callback` is passed and no remote service is called. See
     * external-service-student-results.js.
     *
     * @param {{ sessionId: number, userId: number }} context
     * @returns {Promise<ReadonlyArray<Object>>} The merged, validated entries,
     *     oldest `publishedAt` first, each with its `serviceId`. Rejects for a
     *     context without positive integer ids, or when the session's services
     *     cannot be read.
     */
    async collectStudentResults(context) {
        const sessionId = context?.sessionId;
        const userId = context?.userId;
        if (!Number.isSafeInteger(sessionId) || sessionId <= 0
            || !Number.isSafeInteger(userId) || userId <= 0) {
            throw new TypeError("Student results need a positive integer sessionId and userId.");
        }

        if (!this.initialized) {
            await this.initialize();
        }

        const subscribed = (this.hookSubscribers.get(STUDENT_RESULTS_READING_HOOK) || [])
            .filter(({ serviceId }) => this.services.has(serviceId));
        if (subscribed.length === 0) {
            return Object.freeze([]);
        }

        const enabled = new Set(await this.studentResultsServiceIds(
            sessionId,
            subscribed.map(({ serviceId }) => serviceId)
        ));
        const asked = subscribed.filter(({ serviceId }) => enabled.has(serviceId));
        if (asked.length === 0) {
            return Object.freeze([]);
        }

        const locale = await this._sessionLocaleOrNull(sessionId);
        const declarations = new Map();
        return collectStudentResults({
            context:       { sessionId, userId, locale },
            subscribers:   asked,
            resultsStore:  this._reportResultsStore,
            timeoutMs:     this._studentResultsTimeoutMs,
            checkDocument: (serviceId, document) => {
                // Looked up once per service and read.
                if (!declarations.has(serviceId)) {
                    declarations.set(serviceId, this._rebuildDeclaration(serviceId));
                }
                return this._checkRebuiltDocument(document, declarations.get(serviceId));
            },
        });
    }

    /**
     * The ids among `serviceIds` enabled for a session, for
     * student-results-reading (#1125): those its activity design enables in
     * any phase (none when it was launched with its AI services off, #970)
     * that its pinned AI service policy version allows (#815). A session's pin
     * never changes, so this is the policy its results were published under.
     * The AI Additions connection is not required: the handlers read stored
     * results and call no service, and a student's results must not vanish
     * with it. A pin that cannot be read allows no production adapter.
     *
     * @param {number} sessionId
     * @param {string[]} serviceIds - Registered service ids.
     * @returns {Promise<string[]>} In the order of `serviceIds`.
     */
    async studentResultsServiceIds(sessionId, serviceIds) {
        const designIds = new Set(await this._loadSessionServiceIds(sessionId));
        const ids = serviceIds.filter(serviceId => designIds.has(serviceId));
        const needsPolicy = ids.some(serviceId => !this.services.get(serviceId).development);
        const policyVersion = needsPolicy ? await this.getSessionPolicyVersion(sessionId) : null;
        return ids.filter(serviceId =>
            this.isAllowedByPolicy(this.services.get(serviceId), policyVersion));
    }

    // Delivers an inbound callback to its adapter (#815). The destination is
    // decided here, in one place, and handed to the handler as trusted
    // context; the payload's own ids are only a claim:
    //
    // - A callback that matches a job of its service goes to that job's
    //   destination. Its payload may not target anything else
    //   (assertCallbackTargetWithinJob). It completes even after the current
    //   policy removed the service, so work started earlier can finish.
    // - A callback that matches no job (no correlation id, or a fresh one, as
    //   in Polyadic's proactive interventions) goes to the destination its
    //   payload names only when resolveCallbackDestination() verifies it: the
    //   destination session's pinned policy allows the adapter, its phase is
    //   active and enables the adapter, and the group or user belongs to it.
    //   A room bound to an open room job refuses it (409, #833): the room's
    //   callbacks must carry their job.
    // - A room job (#833) accepts repeated callbacks while it is live, and
    //   none once closed (409). A callback outcome never completes it.
    // - A callback whose job a phase restart cancelled, or whose item
    //   instance it superseded or chat room it closed, is accepted and
    //   stored with the reason, and no handler runs (epic #1414,
    //   _discardCallback()). A closed room job whose chat room is closed is
    //   one of them.
    // - A correlation id of another service's job is refused (409), and so is
    //   a destination that fails a check; a failed lookup answers 503. No
    //   handler runs in either case.
    async dispatchServiceHook(hookName, serviceId, context) {
        if (!this.initialized) {
            await this.initialize();
        }

        const service = this.services.get(serviceId);
        if (!service) {
            const error = new Error(`Unknown external service: ${serviceId}`);
            error.statusCode = 404;
            throw error;
        }

        const resultRecord = await this._jobsService.createResult({
            correlationId: context.correlationId ?? null,
            serviceId,
            hookName,
            rawPayload:    context.requestPayload ?? context.rawBody ?? {},
            eventId:       context.eventId    ?? null,
            sessionId:     context.sessionId  ?? null,
            phaseId:       context.phaseId    ?? null,
            groupId:       context.groupId    ?? null,
            userId:        context.userId     ?? null,
        }).catch(() => null);

        if (resultRecord?.is_duplicate) {
            return { resultRecord, outcomes: [] };
        }

        // Authorization writes nothing (#815): a transient failure (503)
        // leaves the result pending, so the sender's retry is authorized
        // again. A refusal (409) marks it failed, on a best-effort basis: if
        // that write fails, a retry is simply refused again.
        let job = null;
        let destination;
        // Why the callback is stored without running its handlers (epic
        // #1414), or null.
        let discardReason = null;
        try {
            assertCallbackCorrelation(resultRecord, serviceId);

            // What the payload names, with the session, phase and group of
            // its rooms, items and responses read from the database (#1376).
            const resolveTarget = this.callbackTargetResolvers.get(serviceId);
            const target = await resolveCallbackTargetReferences(
                resolveTarget ? resolveTarget(context.requestPayload ?? {}) : null,
                { serviceId, loadReferences: this._loadCallbackReferences }
            );

            if (resultRecord.job_id) {
                job = resultRecord.job ?? { id: resultRecord.job_id };
                // A job a phase restart cancelled, or whose item or room it
                // replaced, takes the callback and discards it, whatever its
                // room job's status; its target must still be the job's.
                discardReason = callbackDiscardReason(job, target);
                if (discardReason === null) {
                    assertRoomJobLive(job, serviceId);
                }
                assertCallbackTargetWithinJob(job, target, serviceId);
                if (discardReason === null && isRoomJob(job)) {
                    await this._assertRoomJobPhaseActive(job, serviceId);
                }
                destination = job;
            } else {
                destination = await this._resolveCallbackDestination({ service, target }, {
                    isAllowedByPolicy:       version => this.isAllowedByPolicy(service, version),
                    policy:                  this._aiServicePolicy,
                    isAiAdditionsConfigured: this._isAiAdditionsConfigured,
                    ...this._callbackDestinationLookups,
                });
                await assertRoomNotBound(this._roomJobsService, serviceId, destination);
            }
        } catch (error) {
            const statusCode = error.statusCode ?? 400;
            if (statusCode !== 503 && resultRecord) {
                await this._jobsService
                    .updateResult(resultRecord.id, { status: RESULT_STATUS.FAILED })
                    .catch(() => null);
            }
            throw error.statusCode ? error : Object.assign(error, { statusCode });
        }

        if (discardReason !== null) {
            return this._discardCallback({ hookName, serviceId, resultRecord, reason: discardReason });
        }

        // Claimed right before any side effect: only one attempt at an event
        // runs its handlers. The others get the duplicate answer.
        let claimed;
        try {
            claimed = await this._jobsService.claimResult(resultRecord);
        } catch (error) {
            // Its room job closed after authorization (#833): refused as above.
            if (error.statusCode === 409) {
                await this._jobsService
                    .updateResult(resultRecord.id, { status: RESULT_STATUS.FAILED })
                    .catch(() => null);
                throw error;
            }
            console.error(`[external-services] Could not claim a ${serviceId} callback.`,
                describeError(error));
            throw Object.assign(
                new Error(`The callback for ${serviceId} could not be recorded; try again later.`),
                { statusCode: 503 }
            );
        }
        if (!claimed) {
            return { resultRecord: { ...resultRecord, is_duplicate: true }, outcomes: [] };
        }

        const subscribers = this.hookSubscribers.get(hookName) || [];
        const selectedSubscribers = subscribers.filter(
            subscriber => subscriber.serviceId === serviceId
        );

        const outcomes = await Promise.allSettled(selectedSubscribers.map(async ({ handler }) => {
            const serviceContext = {
                ...context,
                // The trusted destination: the job's, or the verified one,
                // with the ids of the generic model it names (#1376).
                sessionId:            destination.sessionId      ?? null,
                phaseId:              destination.phaseId        ?? null,
                groupId:              destination.groupId        ?? null,
                userId:               destination.userId         ?? null,
                chatRoomId:           destination.chatRoomId     ?? null,
                itemInstanceId:       destination.itemInstanceId ?? null,
                responseId:           destination.responseId     ?? null,
                chatMessageId:        destination.chatMessageId  ?? null,
                job,
                callbackDestination:  destination,
                serviceId,
                jobId:                resultRecord?.job_id      ?? null,
                resultId:             resultRecord?.id          ?? null,
                isDuplicate:          resultRecord?.is_duplicate ?? false,
                // Callbacks are not tied to a phase design (#734).
                serviceConfiguration: {},
            };

            try {
                return await handler(serviceContext, {
                    callback: result => this.recordCallbackResult({
                        hookName,
                        serviceId,
                        result,
                        context: serviceContext,
                    }),
                });
            } catch (err) {
                if (serviceContext.resultId) {
                    await this._jobsService
                        .updateResult(serviceContext.resultId, { status: RESULT_STATUS.FAILED })
                        .catch(() => null);
                }
                throw err;
            }
        }));

        return { resultRecord, outcomes };
    }

    // Consumes a callback whose job a phase restart cancelled, or whose item
    // instance or chat room it replaced (epic #1414,
    // external-service-callback-discards.js): the result is stored with the
    // reason, no handler runs and the job keeps its status. The answer is an
    // accepted callback's, with nothing dispatched; an attempt that loses the
    // consumption gets the duplicate answer, and a failed write answers 503
    // and leaves the result pending.
    async _discardCallback({ hookName, serviceId, resultRecord, reason }) {
        let discarded;
        try {
            discarded = await this._jobsService.discardResult(
                resultRecord,
                discardedAdapterResult(hookName, reason)
            );
        } catch (error) {
            console.error(`[external-services] Could not record a discarded ${serviceId} callback.`,
                describeError(error));
            throw Object.assign(
                new Error(`The callback for ${serviceId} could not be recorded; try again later.`),
                { statusCode: 503 }
            );
        }
        if (!discarded) {
            return { resultRecord: { ...resultRecord, is_duplicate: true }, outcomes: [] };
        }

        // Ids and the reason only.
        console.info(`[external-services] Discarded a ${serviceId} callback for ${hookName}.`,
            JSON.stringify({
                resultId: resultRecord.id ?? null,
                jobId:    resultRecord.job_id ?? null,
                reason,
            }));
        return { resultRecord: { ...resultRecord, discarded: reason }, outcomes: [] };
    }

    // Stores on the job what an AI service reported when an adapter created a
    // room or session for it (#737): `{ warnings, degraded,
    // configurationRejected, ...details }`. It does not change the job status.
    // Warnings, degraded mode and rejected settings are also logged.
    async recordInstantiationReport({ hookName, serviceId, jobId, report, context = {} }) {
        const normalized = normalizeInstantiationReport(report);
        if (!normalized) {
            return null;
        }

        if (jobId) {
            const stored = await this._jobsService
                .recordInstantiationReport(jobId, normalized)
                .then(() => true)
                .catch((err) => {
                    console.error("[external-services] Failed to store an instantiation report.",
                        describeError(err));
                    return false;
                });
            if (stored) {
                this._announceInstantiation(serviceId, context);
            }
        }

        const worthLogging = normalized.warnings.length > 0 || normalized.degraded
            || normalized.configurationRejected;
        if (worthLogging) {
            console.warn("[external-services] Instantiation report.", JSON.stringify({
                serviceId,
                hookName,
                jobId:                 jobId ?? null,
                degraded:              normalized.degraded,
                configurationRejected: normalized.configurationRejected,
                warnings:              normalized.warnings,
            }));
        }
        return normalized;
    }

    // Emits `onExternalServiceInstantiated` to the session's teachers (#865):
    // the ids only, so the view reads the stored report through its endpoint.
    _announceInstantiation(serviceId, context) {
        const sessionId = positiveId(context?.sessionId);
        if (sessionId === null) {
            return;
        }

        try {
            this._notifyServiceInstantiated(sessionId, {
                serviceId,
                sessionId,
                phaseId:        positiveId(context.phaseId),
                itemInstanceId: positiveId(context.itemInstanceId),
            });
        } catch (error) {
            console.error("[external-services] Could not notify teachers of an instantiation.", error);
        }
    }

    async recordCallbackResult({ hookName, serviceId, result, context }) {
        const entry = {
            id:         `${Date.now()}-${Math.random().toString(16).slice(2)}`,
            hookName,
            serviceId,
            receivedAt: new Date().toISOString(),
            result,
            context:    {
                sessionId:      context.sessionId,
                phaseId:        context.phaseId,
                startedPhaseId: context.startedPhaseId,
                endedPhaseId:   context.endedPhaseId,
                userId:         context.userId,
                groupId:        context.groupId,
                chatRoomId:     context.chatRoomId,
                itemInstanceId: context.itemInstanceId,
                responseId:     context.responseId,
                chatMessageId:  context.chatMessageId,
            },
        };

        // The job's status from the outcome. A cancelled job keeps its
        // status (epic #1414): updateJobStatus() then resolves to false, and
        // the outcome is recorded as discarded. A room job stays open for the
        // room's next callbacks (#833).
        let jobCancelled = false;
        if (context.jobId && !(context.resultId && isRoomJob(context.job))) {
            const jobStatus = result?.status === "failed"
                ? JOB_STATUS.FAILED
                : result?.status === "skipped"
                    ? JOB_STATUS.SKIPPED
                    : JOB_STATUS.COMPLETED;
            const completedAt = jobStatus === JOB_STATUS.COMPLETED ? new Date().toISOString() : undefined;
            const updated = await this._jobsService
                .updateJobStatus(context.jobId, jobStatus, { completedAt })
                .catch((err) => {
                    console.error(context.resultId
                        ? "[external-services] Failed to update job status after callback result."
                        : "[external-services] Failed to update job status.", describeError(err));
                    return null;
                });
            jobCancelled = updated === false;
        }

        if (context.resultId) {
            const discarded = jobCancelled
                ? discardedAdapterResult(hookName, CALLBACK_DISCARD_REASON.JOB_CANCELLED, result)
                : null;
            const resultStatus = !discarded && result?.status === "failed"
                ? RESULT_STATUS.FAILED
                : RESULT_STATUS.COMPLETED;
            await this._jobsService
                .updateResult(context.resultId, {
                    status:        resultStatus,
                    adapterResult: discarded ?? result,
                })
                .catch(err => console.error(
                    "[external-services] Failed to persist callback result.", describeError(err)));
        }
        if (jobCancelled) {
            // A preset job id without a row updates nothing either.
            console.info(`[external-services] The ${serviceId} job of an outcome for ${hookName} `
                + "is cancelled or missing; its status is kept.",
            JSON.stringify({ jobId: context.jobId, resultId: context.resultId ?? null }));
        }

        // Ids, status and sizes only: the result can carry a student's text
        // (#876, helpers/log-safety.js).
        console.info(
            `[external-services] Callback received from ${serviceId} for ${hookName}.`,
            JSON.stringify(summarizeCallbackResult({ serviceId, hookName, result, context }))
        );
        return entry;
    }

    /**
     * The locale of a session's activity, passed to student-results-reading
     * handlers as `context.locale` so they need no database access: `es_CL`,
     * `en_US`, or null when the session has no activity design or the read
     * fails (logged with the session id only). Never throws.
     */
    async _sessionLocaleOrNull(sessionId) {
        try {
            return await this._loadSessionLocale(sessionId);
        } catch (error) {
            console.warn(
                "[external-services] Could not read the activity's locale for student results.",
                JSON.stringify({ sessionId, ...errorClassification(error) })
            );
            return null;
        }
    }

    /**
     * Sends a result to one student's socket. Adapters receive it bound to
     * their service id. It takes two forms:
     *
     * - A document (epic #1124, #1131): `{ userId, documentSchema, document }`
     *   with the optional `sessionId`, `phaseId`, `itemInstanceId` (the item
     *   the result is about, #1376), `resultId`,
     *   `message` and `status`. The document is emitted as
     *   `component: { documentSchema }` with the document as `payload`, and
     *   only those keys go with it. It is sent only when it validates against
     *   EthicApp's copy of its schema and the service declares the schema for
     *   the `response` scope (STUDENT_RESULT_SCOPE) in its capability
     *   descriptor, or, for a development adapter that links none, in its
     *   catalog entry's `studentOutputs` (#1134); a descriptor's declaration
     *   is refreshed first when the cached one is older than the descriptor
     *   TTL (see _publishDeclaration()). Otherwise it is logged and not sent.
     * - A legacy result descriptor: `{ userId, component: { componentId },
     *   payload, ... }`, emitted as passed, until the tutor adapter (#1133)
     *   publishes documents. A `component` that names a `documentSchema` is
     *   refused: documents take the first form.
     *
     * A document form that also passes `component` or `payload` is refused.
     *
     * @returns {Promise<boolean>} Whether the result was sent.
     */
    async publishStudentResult(serviceId, payload) {
        const userId = Number(payload?.userId);

        if (!Number.isInteger(userId) || userId <= 0) {
            console.warn(`[external-services] Cannot publish student result without a valid userId from ${serviceId}.`);
            return false;
        }

        let event;
        if (isDocumentPublication(payload)) {
            event = await this._studentResultDocumentEvent(serviceId, userId, payload);
        } else if (isPlainObject(payload.component)
            && Object.hasOwn(payload.component, "documentSchema")) {
            logRefusedStudentResultDocument({
                serviceId,
                userId,
                resultId:       loggableResultId(payload.resultId),
                documentSchema: loggableDocumentSchema(payload.component.documentSchema),
                scope:          STUDENT_RESULT_SCOPE,
                problems:       [{ code: "document_in_component" }],
            });
            event = null;
        } else {
            event = { ...payload };
        }

        if (!event) {
            return false;
        }

        const sent = this._notifyStudentResult(userId, {
            ...event,
            serviceId,
            receivedAt: new Date().toISOString(),
        });
        if (!sent) {
            console.warn("[external-services] Student socket notification service is not initialized.");
            return false;
        }

        return true;
    }

    // The event of a document publication, or null when the document is
    // refused (logged with ids, codes and paths only).
    async _studentResultDocumentEvent(serviceId, userId, payload) {
        const { documentSchema, document } = payload;
        const refused = details => logRefusedStudentResultDocument({
            serviceId,
            userId,
            resultId:       loggableResultId(payload.resultId),
            documentSchema: loggableDocumentSchema(documentSchema),
            scope:          STUDENT_RESULT_SCOPE,
            ...details,
        });

        // One form or the other: a document never travels as `payload`.
        if (Object.hasOwn(payload, "component") || Object.hasOwn(payload, "payload")) {
            refused({ problems: [{ code: "ambiguous_result" }] });
            return null;
        }

        const declaration = await this._publishDeclaration(serviceId);
        const { ok, problems } = checkStudentResultDocument({
            documentSchema,
            document,
            scope:            STUDENT_RESULT_SCOPE,
            declaration,
            validateDocument: this._validateDocument,
        });
        if (!ok) {
            refused({ declaration: declaration.status, problems });
            return null;
        }

        const event = { userId };
        for (const key of STUDENT_DOCUMENT_EVENT_KEYS) {
            if (payload[key] !== undefined) {
                event[key] = payload[key];
            }
        }
        // The JSON form that was checked (jsonData()), a copy the adapter
        // cannot change.
        event.component = { documentSchema };
        event.payload   = jsonData(document).value;
        return event;
    }

    /**
     * The declaration a document published live is checked against (#1131):
     * the service's student outputs, refreshed first when the cached ones are
     * missing or older than the descriptor TTL. The refresh is a cached,
     * timed descriptor request; the service has just called back, so it is
     * normally reachable. When it fails, the last declaration fetched since
     * the process started is used. Never throws.
     *
     * @returns {Promise<{ status: string, studentOutputs?: Object[] }>}
     *     DECLARATION_STATUS: `known` with the outputs, `no_descriptor` when
     *     the service links no capability descriptor and its catalog entry
     *     declares nothing (_manifestDeclaration()), `unavailable` when none
     *     of its descriptors has been fetched.
     */
    async _publishDeclaration(serviceId) {
        if (!this.getServiceDescriptor(serviceId)) {
            return this._manifestDeclaration(serviceId);
        }
        let known = this._capabilityDescriptors.knownStudentOutputs(serviceId);
        if (!known || known.stale) {
            try {
                known = await this._capabilityDescriptors.refreshStudentOutputs(serviceId);
            } catch (error) {
                console.warn(
                    "[external-services] Could not refresh the student outputs of a service.",
                    JSON.stringify({ serviceId, ...errorClassification(error) })
                );
                known = this._capabilityDescriptors.knownStudentOutputs(serviceId);
            }
        }
        return known
            ? { status: DECLARATION_STATUS.KNOWN, studentOutputs: known.studentOutputs }
            : { status: DECLARATION_STATUS.UNAVAILABLE };
    }

    /**
     * The declaration a rebuilt document is checked against (#1131), read
     * without any request: the student app waits for the rebuild, and the
     * service may be down. It is the last declaration fetched since the
     * process started, kept while the service is down and when the AI
     * Additions connection changes. When none has been fetched, or it is
     * older than the descriptor TTL, a refresh starts in the background and
     * serves later reads; this read does not wait for it, and with no
     * declaration its documents are refused.
     *
     * @returns {{ status: string, studentOutputs?: Object[] }}
     */
    _rebuildDeclaration(serviceId) {
        if (!this.getServiceDescriptor(serviceId)) {
            return this._manifestDeclaration(serviceId);
        }
        const known = this._capabilityDescriptors.knownStudentOutputs(serviceId);
        if (!known || known.stale) {
            Promise.resolve()
                .then(() => this._capabilityDescriptors.refreshStudentOutputs(serviceId))
                .catch(error => console.warn(
                    "[external-services] Could not refresh the student outputs of a service.",
                    JSON.stringify({ serviceId, ...errorClassification(error) })
                ));
        }
        return known
            ? { status: DECLARATION_STATUS.KNOWN, studentOutputs: known.studentOutputs }
            : { status: DECLARATION_STATUS.UNAVAILABLE };
    }

    /**
     * The declaration of a service that links no capability descriptor: the
     * `studentOutputs` of its catalog entry, which only development adapters
     * may have (#1134), or `no_descriptor` when it has none. It is shipped
     * with the catalog, so it is always known and never refreshed.
     *
     * @returns {{ status: string, studentOutputs?: Object[] }}
     */
    _manifestDeclaration(serviceId) {
        const service = this.services.get(serviceId);
        return service?.development === true && Array.isArray(service.studentOutputs)
            ? { status: DECLARATION_STATUS.KNOWN, studentOutputs: service.studentOutputs }
            : { status: DECLARATION_STATUS.NO_DESCRIPTOR };
    }

    // Checks a document an adapter rebuilt through student-results-reading
    // against `declaration` (_rebuildDeclaration()), as publishStudentResult()
    // checks a published one.
    _checkRebuiltDocument({ documentSchema, document }, declaration) {
        return checkStudentResultDocument({
            documentSchema,
            document,
            scope:            STUDENT_RESULT_SCOPE,
            declaration,
            validateDocument: this._validateDocument,
        });
    }

    /**
     * Publishes an agent's message to a group chat. `agentDisplayName` names
     * the service's agent row (external_service_agents, one per service); the
     * optional `authorName` is the name this message shows, such as the name a
     * room gives the agent (#1026). The live notification carries it, and the
     * chat history reads it from the callback result the message links to, so
     * an adapter that passes it records it in its handler's result as well.
     *
     * The message is saved in a room as a `chat_messages` row authored by the
     * service's agent (#1373), linked to the callback result it comes from
     * (`resultId`, #947):
     *
     * - `chatRoomId` (#1376) names the room, as a v2 hook context or a
     *   callback's verified destination gives it. `phaseId`, `groupId` and
     *   `sessionId`, when given, must be the room's.
     * - Without it, the open room of `phaseId` and `groupId`, which phase
     *   start opened (#1371); none is opened here.
     *
     * A closed room refuses the message. `parentId` is a message of the same
     * room (saveChatMessage() checks it). No `chat-message-received` hook is
     * dispatched for an agent's message: the hook's context needs a user
     * (buildChatMessageReceivedContext()), and an agent must not answer
     * itself.
     */
    async publishGroupChatMessage(serviceId, payload) {
        const content = typeof payload?.content === "string" ? payload.content.trim() : "";
        const chatRoomId = positiveId(payload?.chatRoomId);
        const phaseId = positiveId(payload?.phaseId);
        const groupId = positiveId(payload?.groupId);
        const parentId = payload?.parentId == null ? null : Number(payload.parentId);
        // The callback result the message comes from (#947): the adapter
        // passes `context.resultId` of its callback-received handler.
        const resultId = normalizeExternalServiceResultId(payload?.resultId);

        if (!content || (!chatRoomId && (!phaseId || !groupId))) {
            console.warn(`[external-services] Cannot publish chat message with incomplete payload from ${serviceId}.`);
            return null;
        }

        if (payload?.resultId != null && !resultId) {
            console.warn(`[external-services] Ignoring an invalid result id in a chat message from ${serviceId}.`);
        }

        const room = chatRoomId
            ? await this._loadChatRoom(chatRoomId)
            : await this._resolveChatRoom(phaseId, groupId);
        if (!room || room.closed) {
            console.warn(`[external-services] No open chat room for a message from ${serviceId}.`,
                JSON.stringify({ chatRoomId, phaseId, groupId }));
            return null;
        }
        const named = { sessionId: positiveId(payload?.sessionId), phaseId, groupId };
        const mismatched = Object.entries(named)
            .filter(([field, id]) => id !== null && id !== room[field])
            .map(([field]) => field);
        if (mismatched.length > 0) {
            console.warn(`[external-services] A chat message from ${serviceId} names another `
                + `${mismatched.join(", ")} than its room's.`,
            JSON.stringify({ chatRoomId: room.id }));
            return null;
        }

        const agent = await this.getOrCreateExternalAgent({
            serviceId,
            displayName: payload?.agentDisplayName,
        });

        if (!agent) {
            console.warn(`[external-services] Cannot resolve chat agent identity for ${serviceId}.`);
            return null;
        }

        const savedMessage = await this._saveChatMessage({
            chatRoomId:              room.id,
            userId:                  null,
            externalAgentId:         agent.id,
            externalServiceResultId: resultId,
            parentId,
            content,
        });

        if (!savedMessage) {
            console.warn(`[external-services] Chat message from ${serviceId} could not be saved.`);
            return null;
        }

        const notificationPayload = this.normalizeServiceChatNotificationPayload({
            message:    savedMessage,
            agent,
            authorName: normalizeExternalAgentAuthorName(payload?.authorName),
            phaseId:    room.phaseId,
            groupId:    room.groupId,
        });
        teacherNotifications?.chatMessage(room.sessionId, {
            phaseId:     room.phaseId,
            chatRoomId:  room.id,
            groupId:     room.groupId,
            message:     savedMessage.content,
            contentType: savedMessage.content_type,
        });
        teacherNotifications?.groupChatMessage(room.groupId, notificationPayload);
        studentNotifications?.chatMessage(room.groupId, { chatRoomId: room.id });

        return {
            savedMessage,
            notificationPayload,
        };
    }

    async getOrCreateExternalAgent({ serviceId, displayName }) {
        const normalizedDisplayName = typeof displayName === "string" && displayName.trim()
            ? displayName.trim()
            : serviceId;

        const rows = await rpg2.execSQL({
            sql: `
                INSERT INTO external_service_agents (service_id, display_name)
                VALUES ($1, $2)
                ON CONFLICT (service_id)
                DO UPDATE
                SET display_name = EXCLUDED.display_name
                RETURNING id, service_id, display_name
            `,
            dbcon:     dbconnString,
            sqlParams: [
                rpg2.param("plain", serviceId),
                rpg2.param("plain", normalizedDisplayName),
            ],
        });

        const agent = rows[0];
        if (!agent) {
            return null;
        }

        return {
            id:          Number(agent.id),
            serviceId:   agent.service_id,
            displayName: agent.display_name,
        };
    }

    // An agent's saved `chat_messages` row as the teacher's group socket
    // carries it.
    normalizeServiceChatNotificationPayload({
        message, agent, authorName = "", phaseId, groupId,
    }) {
        return {
            id:                  message.id,
            uid:                 message.user_id ?? null,
            author_role:         "external_service",
            author_name:         authorName || agent.displayName,
            external_service_id: agent.serviceId,
            external_agent_id:   agent.id,
            chatRoomId:          message.chat_room_id ?? null,
            groupId:             groupId ?? null,
            phaseId:             phaseId ?? null,
            content:             message.content,
            content_type:        message.content_type ?? "text/plain",
            stime:               message.created_at,
            parent_id:           message.parent_id ?? null,
        };
    }
}

const externalServicesRegistry = new ExternalServicesRegistry();

export default externalServicesRegistry;
