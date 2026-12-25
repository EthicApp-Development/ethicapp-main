import * as config from "../../config/database.config.js";
import * as rpg2 from "../../db/rest-pg-2.js";
import { loadSessionActivityLocale } from "../../helpers/activity-locale.js";
import {
    decideTutorMode,
    DEFAULT_REQUESTED_TUTOR_MODE,
    findTutorQuestionUnit,
    loadTutorModeInputs,
    requestedTutorMode,
    TUTOR_MODE_REASONS,
    TUTOR_MODES,
    tutorNeedsDesignAnalysis,
} from "../../helpers/tutor-mode.js";
import defaultAiAdditionsClient from "../../services/ai-additions-client.service.js";
import {
    activityLocale,
    buildArgumentClientContext,
    buildFeedbackPayloadFromExternalResult,
    buildStudentFeedback,
    callbackIdsOf,
    CASE_CONTEXT_OUTCOMES,
    claimTypeFromExternalResult,
    createAtsSession,
    getUiTranslations,
    itemQuestionText,
    phaseInstructionsText,
    questionTextFromPhaseDesign,
    tutorEvaluationFromExternalResult,
} from "./ats-feedback.utils.js";
import { rubricOutcomeOf } from "./ats-feedback.evaluation.js";
import { buildReportContribution } from "./ats-feedback.report.js";
import { readStudentResults } from "./ats-feedback.student-results.js";

export {
    buildArgumentClientContext,
    buildFeedbackPayloadFromExternalResult,
    getUiTranslations,
};

// Whether the tutor needs a design analysis it consumes (the claim typology)
// in a phase with this configuration (#870): only phases that request the
// enhanced mode do. The registry consults it when a producer selects units.
export function needsDesignAnalysis({ configuration } = {}) {
    return tutorNeedsDesignAnalysis({ configuration });
}

// The Argumentation Tutor API under the AI Additions connection's base URL (#814).
export const ATS_API_BASE_PATH = "/argumentation-tutor/api/v2";

// A tutor that ignored a case context as an unsupported setting is not sent
// one again for this long; the first session after it offers one again, in
// case the tutor was upgraded.
export const CASE_CONTEXT_UNSUPPORTED_RETRY_MS = 10 * 60 * 1000;

// The reason a session offered a case context still runs in the basic mode.
const BASIC_MODE_REASON_BY_OUTCOME = Object.freeze({
    [CASE_CONTEXT_OUTCOMES.REJECTED]:    TUTOR_MODE_REASONS.CONTEXT_REJECTED,
    [CASE_CONTEXT_OUTCOMES.DOWNGRADED]:  TUTOR_MODE_REASONS.CONTEXT_REJECTED,
    [CASE_CONTEXT_OUTCOMES.UNSUPPORTED]: TUTOR_MODE_REASONS.TUTOR_UNSUPPORTED,
});

/**
 * The mode a created session runs in, and why it is basic (#865): the
 * decision taken before creating it (helpers/tutor-mode.js), corrected by the
 * tutor's answer when a case context was offered. A context withheld because
 * the tutor recently ignored one counts as `tutor-unsupported`.
 * `requestedMode` is the mode the phase requests (#870), whatever the
 * outcome.
 *
 * @param {{mode: string, reason: string|null, caseContext: Object|null,
 *     requestedMode?: string}} decision
 * @param {boolean} offered - Whether the case context was sent.
 * @param {Object} creation - From createAtsSession().
 * @returns {{tutorMode: string, tutorModeReason: string|null, requestedMode: string}}
 */
export function sessionTutorMode(decision, offered, creation) {
    const requestedMode = decision?.requestedMode ?? DEFAULT_REQUESTED_TUTOR_MODE;
    if (!decision?.caseContext) {
        return {
            tutorMode:       TUTOR_MODES.BASIC,
            tutorModeReason: decision?.reason ?? null,
            requestedMode,
        };
    }
    if (!offered) {
        return {
            tutorMode:       TUTOR_MODES.BASIC,
            tutorModeReason: TUTOR_MODE_REASONS.TUTOR_UNSUPPORTED,
            requestedMode,
        };
    }
    if (creation?.caseContext === CASE_CONTEXT_OUTCOMES.USED) {
        return { tutorMode: TUTOR_MODES.ENHANCED, tutorModeReason: null, requestedMode };
    }
    return {
        tutorMode:       TUTOR_MODES.BASIC,
        tutorModeReason: BASIC_MODE_REASON_BY_OUTCOME[creation?.caseContext]
            ?? TUTOR_MODE_REASONS.CONTEXT_REJECTED,
        requestedMode,
    };
}

function positiveIdOrNull(value) {
    const id = Number(value);
    return Number.isSafeInteger(id) && id > 0 ? id : null;
}

// The destination an ATS callback names: the student, and the session,
// phase, response and item instance its feedback is about, read from the
// `client_context` the tutor echoes (callbackIdsOf(), epic decision E,
// #1376). The registry reads the session and phase of the response and item
// from the database and refuses the callback when any of them differs from
// the student-response job it correlates with (#815). `groupId` is not a
// destination here: it is only reported back.
export function getCallbackTarget(requestPayload) {
    const { sessionId, phaseId, userId, itemInstanceId, responseId } = callbackIdsOf(requestPayload);
    return { sessionId, phaseId, userId, itemInstanceId, responseId };
}

let aiAdditionsClient = defaultAiAdditionsClient;

function normalizeText(value) {
    if (value === null || value === undefined) {
        return "";
    }

    const text = String(value).trim();
    return text.length > 0 ? text : "";
}

// The argument the tutor reviews: the justification of the response's body
// (semantic-differential-response/v1, the one type the tutor declares in
// `supportedItemTypes`).
function extractResponseText(context) {
    return normalizeText(context?.body?.justification);
}

/**
 * A request to the Argumentation Tutor API (`base_url + ATS_API_BASE_PATH`).
 * Rejects with `not_configured` without an AI Additions connection.
 */
export async function requestAtsJson(pathname, { method = "GET", body = null } = {}) {
    return aiAdditionsClient.requestJson(pathname, {
        method,
        body,
        basePath: ATS_API_BASE_PATH,
    });
}

/**
 * The key of the question a response answers, within its phase (#850): the
 * item key of its item (#1376), which names the tutor session of a started
 * phase's item and stays when the item moves; `phase` for a context without
 * one. The activity view reads the question's position from the job's item
 * instance (helpers/tutor-mode-records.js).
 */
export function tutorQuestionKey(context) {
    return typeof context?.itemKey === "string" && context.itemKey ? context.itemKey : "phase";
}

/**
 * The key of a response's tutor session in the adapter's memory (epic #1414,
 * decision 2, #1431): `<sessionId>:<phaseId>:<itemInstanceId>:r<revision>`.
 * A phase restart supersedes the phase's item instances, so the new instance
 * of an item gets a new tutor session, and nothing of the old run reaches it.
 * A text correction keeps the instance and raises its revision, so the
 * corrected item gets a new tutor session with the corrected text, and a
 * response to the previous revision still in flight reaches the session of
 * that revision. A context without `itemRevision` (a job queued before
 * #1431) keeps the key without the suffix; one without an item instance
 * falls back to its question key (tutorQuestionKey()). An ordinary
 * `phase-ended` clears a phase's sessions by the `<sessionId>:<phaseId>:`
 * prefix (tutorPhaseKeyPrefix()); a restart's clears only those of
 * instances that are no longer current (keyItemInstanceId()), whatever
 * their revision.
 */
export function tutorSessionKey(context) {
    const itemInstanceId = positiveIdOrNull(context?.itemInstanceId);
    if (itemInstanceId === null) {
        return `${tutorPhaseKeyPrefix(context)}${tutorQuestionKey(context)}`;
    }
    const revision = positiveIdOrNull(context?.itemRevision);
    const revisionPart = revision === null ? "" : `:r${revision}`;
    return `${tutorPhaseKeyPrefix(context)}${itemInstanceId}${revisionPart}`;
}

// The item part of a tutor session key that names an item instance:
// `<itemInstanceId>`, optionally followed by `:r<revision>` (#1431).
const INSTANCE_KEY_PART_PATTERN = /^([1-9][0-9]*)(?::r[1-9][0-9]*)?$/u;

/**
 * The item instance a tutor session key names (tutorSessionKey()), with or
 * without a revision suffix, or null for a key under another prefix or
 * keyed by its question key.
 *
 * @param {string} key
 * @param {string} prefix - tutorPhaseKeyPrefix() of the phase.
 * @returns {number|null}
 */
export function keyItemInstanceId(key, prefix) {
    if (typeof key !== "string" || !key.startsWith(prefix)) {
        return null;
    }
    const match = INSTANCE_KEY_PART_PATTERN.exec(key.slice(prefix.length));
    return match ? Number(match[1]) : null;
}

/** The prefix of the tutor session keys of a phase (tutorSessionKey()). */
export function tutorPhaseKeyPrefix(context) {
    return `${context?.sessionId}:${context?.phaseId}:`;
}

/**
 * The design's question of an item (#850), when its phase enables the tutor:
 * a question unit (helpers/design-analysis-units.js), identified by its item
 * key, whose text is the one the question's claim typology answers
 * (findTutorQuestionUnit(), #1369). The v2 hook context names the item by
 * its key (#1376).
 *
 * @param {Object|null} design - The activity's design snapshot.
 * @param {string} itemKey
 * @returns {Object|null} As findTutorQuestionUnit() returns it.
 */
export function findTutorQuestion(design, itemKey) {
    return findTutorQuestionUnit(design, itemKey);
}

/**
 * The texts of the tutor session of one question (#850): the case, and that
 * question's own text. The question is the design's question of the
 * response's item (the text its claim typology answers), else the item
 * instance's text, else the phase's first question, as before #850. The
 * phase is the context's `phaseNumber` in the activity's design (#1376).
 *
 * @param {Object} args
 * @param {Object} args.context - The hook context.
 * @param {Object} args.sessionContext - From loadSessionContext().
 * @param {Object|null} args.tutorQuestion - From findTutorQuestion().
 * @param {string} [args.runtimeQuestionText] - The item instance's text.
 */
export function composeSessionMetadata({
    context,
    sessionContext,
    tutorQuestion,
    runtimeQuestionText = "",
}) {
    const phases = sessionContext?.design?.phases;
    const phaseNumber = positiveIdOrNull(context?.phaseNumber);
    const phaseDesign = phaseNumber && Array.isArray(phases)
        ? phases[phaseNumber - 1] ?? null
        : null;

    const phaseInstructions = phaseInstructionsText(phaseDesign);
    const questionText = normalizeText(tutorQuestion?.text)
        || normalizeText(runtimeQuestionText)
        || questionTextFromPhaseDesign(phaseDesign);
    const caseId = positiveIdOrNull(sessionContext?.caseId);

    return {
        caseId: caseId
            ? `ethicapp-case-${caseId}`
            : `ethicapp-session-${context.sessionId}-phase-${context.phaseId}`,
        caseTitle: normalizeText(sessionContext?.sessionTitle)
            || `EthicApp session ${context.sessionId}`,
        caseText: normalizeText(sessionContext?.caseText)
            || normalizeText(sessionContext?.sessionDescription)
            || phaseInstructions
            || questionText
            || "Ethical discussion prompt.",
        question: questionText
            || phaseInstructions
            || "Provide your ethical justification for the submitted response.",
    };
}

// The case text, or "" when it cannot be read (the session then falls back
// to the session's description).
async function loadCaseText(caseId) {
    if (!positiveIdOrNull(caseId)) {
        return "";
    }

    try {
        // Lazy import: the content helper opens a Redis connection when loaded,
        // and registering the adapter at startup must have no side effects.
        const { getCaseDocumentRawText } = await import(
            "../../helpers/case-document-content-helper.js"
        );
        return normalizeText(await getCaseDocumentRawText(caseId));
    } catch (error) {
        console.warn("[external-services][ats] Unable to load case raw text. "
            + "Falling back to session metadata.", {
            caseId,
            error: normalizeText(error?.message) || "Unknown error",
        });
        return "";
    }
}

/**
 * What a tutor session is built from: the EthicApp session's name and
 * description, the session's activity, its design (id, case and language,
 * columns of the design's row) and the design snapshot it runs (#1368,
 * #1369), and the case text. A session has one activity (V57).
 */
async function loadSessionContext(context) {
    const row = await rpg2.singleSQL({
        dbcon: config.dbconnString,
        sql:   `
            SELECT s.name, s.descr, ds.id AS design_id,
                   a.design_snapshot AS design, ds.case_id,
                   ds.language_code, a.id AS activity_id
            FROM sessions AS s
            LEFT JOIN activity AS a
                ON a.session = s.id
            LEFT JOIN designs AS ds
                ON ds.id = a.design
            WHERE s.id = $1
        `,
        sqlParams: [rpg2.param("plain", Number(context.sessionId))],
    });

    const caseId = positiveIdOrNull(row?.case_id);
    return {
        sessionTitle:       normalizeText(row?.name),
        sessionDescription: normalizeText(row?.descr),
        designId:           positiveIdOrNull(row?.design_id),
        design:             row?.design ?? null,
        activityId:         positiveIdOrNull(row?.activity_id),
        languageCode:       normalizeText(row?.language_code) || null,
        caseId,
        caseText:           await loadCaseText(caseId),
    };
}

// The question of the item instance the response answers (`q_text` of its
// definition, as plain text), or "".
async function resolveItemText(context) {
    const itemInstanceId = positiveIdOrNull(context?.itemInstanceId);
    if (!itemInstanceId) {
        return "";
    }

    const row = await rpg2.singleSQL({
        dbcon: config.dbconnString,
        sql:   `
            SELECT definition
            FROM item_instances
            WHERE id = $1
            LIMIT 1
        `,
        sqlParams: [rpg2.param("plain", itemInstanceId)],
    });

    const definition = typeof row?.definition === "string"
        ? JSON.parse(row.definition)
        : row?.definition;
    return itemQuestionText(definition);
}

// The ids of a phase's current item instances (not superseded by a phase
// restart, epic #1414).
async function loadCurrentItemInstanceIds(phaseId) {
    const rows = await rpg2.execSQL({
        dbcon: config.dbconnString,
        sql:   `
            SELECT id
            FROM item_instances
            WHERE phase_id = $1
              AND superseded_at IS NULL
        `,
        sqlParams: [rpg2.param("plain", Number(phaseId))],
    });
    return rows.map(row => Number(row.id));
}

function createDependencies(overrides = {}) {
    return {
        loadSessionContext,
        loadActivityLocale: loadSessionActivityLocale,
        resolveItemText,
        loadTutorModeInputs,
        loadCurrentItemInstanceIds,
        now:                () => Date.now(),
        ...overrides,
    };
}

// Whether a response context is a resubmission: its `iteration` (V56, from
// 1) is above 1. A context without one is a first submission.
export function isResubmission(context) {
    const iteration = Number(context?.iteration);
    return Number.isSafeInteger(iteration) && iteration > 1;
}

function isMissingPreviousAnalysisError(error) {
    if (Number(error?.statusCode) !== 400) {
        return false;
    }

    const responseError = normalizeText(error?.responseBody?.error).toLowerCase();
    return responseError.includes("no previous analysis") || responseError.includes("no previous argument");
}

// Publishes one tutor callback's feedback to its student, as a document
// (#1133), with the id of the stored result it came from (#1126), so the
// student app can match it with the same result rebuilt through
// `student-results-reading`. The registry sends the document only when it
// passes its checks (README, "Student result documents").
async function publishFeedbackToStudent({
    fallbackContext, studentResult, resultId, publishStudentResult,
}) {
    const userId = Number(fallbackContext?.userId);
    if (!Number.isInteger(userId) || userId <= 0) {
        throw new Error("Cannot publish ATS feedback without a valid userId.");
    }

    // `studentResult` names the item instance the feedback is about (#1376).
    await publishStudentResult({
        userId,
        sessionId: Number(fallbackContext.sessionId) || null,
        resultId:  resultId ?? null,
        ...studentResult,
    });
}

/**
 * The adapter's handlers and the tutor sessions they keep in memory.
 *
 * Each EthicApp session, phase and item instance has its own tutor session
 * (#850, epic #1414), created lazily by the first response to the item, with
 * that item's text and, in the enhanced mode (#865), the case context. Keys
 * are `<sessionId>:<phaseId>:<itemInstanceId>:r<revision>`
 * (tutorSessionKey()), so a text correction, which raises the instance's
 * revision, opens a new session for the corrected item (#1431); the session
 * records its question key, the item key (tutorQuestionKey()).
 * `phase-ended` deletes the phase's tutor sessions, of every revision; a
 * phase restart's `phase-ended` deletes only those of superseded item
 * instances, so a new instance answered before it ran keeps its session.
 *
 * Whether a response is a first analysis or a comparison comes from the
 * response's `iteration` in the v2 context (V56), not from memory, so a
 * backend restart or a second backend instance does not turn a revision into
 * a first analysis. Iterations count per item instance, so the first
 * response to the new instance of a restarted phase has iteration 1, and its
 * key, which names the new instance, gets a new tutor session: the first
 * analysis never lands in the old run's session. The previous analysis a
 * comparison needs is the tutor's: ATS keeps it in its session, by
 * `user_id`. A comparison that reaches a session without one (a session
 * created after a backend restart, or whose first response was never
 * analysed) gets ATS's "no previous analysis" and is sent as a first
 * analysis instead (`arguments-fallback`). When the comparison created the
 * session, as a resubmission after a text correction does (#1431), the
 * fallback reports that session's instantiation (#1442).
 */
function createAtsFeedbackHandlers({ dependencies, publishStudentResult }) {
    const atsSessionByQuestion = new Map();
    const atsSessionCreationByQuestion = new Map();
    const loggedContextOutcomes = new Set();
    let caseContextWithheldUntil = 0;

    function logContextOutcomeOnce(outcome, message, details) {
        if (loggedContextOutcomes.has(outcome)) {
            return;
        }
        loggedContextOutcomes.add(outcome);
        console.warn(`[external-services][ats] ${message}`, details);
    }

    // The mode the question's session would get (helpers/tutor-mode.js), with
    // its case context in the enhanced mode. The phase requests a mode with
    // its configuration of the tutor (#870). Reading the inputs never fails
    // the response: a failed read is a basic-mode reason.
    async function questionTutorMode({ context, sessionContext, tutorQuestion }) {
        const options = { requestedMode: requestedTutorMode(context.serviceConfiguration) };
        try {
            const inputs = await dependencies.loadTutorModeInputs({
                caseId:     sessionContext?.caseId ?? null,
                designId:   sessionContext?.designId ?? null,
                sessionId:  context.sessionId,
                // The activity's copy of the typology (#1369).
                activityId: sessionContext?.activityId ?? null,
            });
            return decideTutorMode(inputs, tutorQuestion, options);
        } catch (error) {
            console.warn("[external-services][ats] Unable to read the inputs of the enhanced mode; "
                + "the tutor session runs in the basic mode.", {
                designId: sessionContext?.designId ?? null,
                itemKey:  tutorQuestion?.id ?? null,
                error:    normalizeText(error?.message) || "Unknown error",
            });
            const unreadable = { inventory: { enabled: true, loadFailed: true } };
            return decideTutorMode(unreadable, tutorQuestion, options);
        }
    }

    // Learns from the tutor's answer to an offered context: a tutor that
    // ignores it is not offered one again for a while. Both outcomes are
    // logged once per process.
    function noteContextOutcome(creation, questionKey) {
        if (creation.caseContext === CASE_CONTEXT_OUTCOMES.UNSUPPORTED) {
            caseContextWithheldUntil = dependencies.now() + CASE_CONTEXT_UNSUPPORTED_RETRY_MS;
            logContextOutcomeOnce(
                CASE_CONTEXT_OUTCOMES.UNSUPPORTED,
                "The tutor does not support case contexts; its sessions run in the basic mode.",
                { questionKey }
            );
        } else if (creation.caseContext === CASE_CONTEXT_OUTCOMES.REJECTED) {
            logContextOutcomeOnce(
                CASE_CONTEXT_OUTCOMES.REJECTED,
                "The tutor rejected a case context; the session runs in the basic mode.",
                { questionKey, rejection: creation.caseContextRejection ?? null }
            );
        }
    }

    async function createQuestionSession(context, questionKey) {
        const sessionContext = await dependencies.loadSessionContext(context);
        // Units come from the activity's design snapshot (#1369), found by the
        // context's item key (#1376).
        const tutorQuestion = findTutorQuestion(sessionContext?.design, context.itemKey);
        const runtimeQuestionText = tutorQuestion
            ? ""
            : await dependencies.resolveItemText(context);
        const metadata = composeSessionMetadata({
            context,
            sessionContext,
            tutorQuestion,
            runtimeQuestionText,
        });

        const decision = await questionTutorMode({ context, sessionContext, tutorQuestion });
        const offered = decision.caseContext !== null
            && dependencies.now() >= caseContextWithheldUntil;

        const created = await createAtsSession({
            metadata,
            serviceConfiguration: context.serviceConfiguration,
            caseContext:          offered ? decision.caseContext : null,
            evaluationMode:       decision.evaluationMode,
            // The language of the student's feedback (#1133).
            locale:               activityLocale(sessionContext?.languageCode),
            request:              body => requestAtsJson("/sessions", { method: "POST", body }),
        });
        noteContextOutcome(created.creation, questionKey);

        // The session keeps this mode while it lives (#865): until the phase
        // ends or restarts, or a text correction raises the item's revision,
        // whose responses then open a new session with the corrected text
        // and its own mode (#1431). The instantiation report records it for
        // teachers.
        return {
            sessionId: created.sessionId,
            creation:  {
                ...created.creation,
                questionKey,
                ...sessionTutorMode(decision, offered, created.creation),
            },
        };
    }

    // Returns `{ sessionId, creation }`; `creation` is set only for the call
    // that created the item instance's session, and null when it already
    // existed.
    async function getOrCreateAtsSession(context, { questionKey }) {
        const cacheKey = tutorSessionKey(context);

        const cached = atsSessionByQuestion.get(cacheKey);
        if (cached) {
            return { sessionId: cached.atsSessionId, creation: null };
        }

        const inflightCreation = atsSessionCreationByQuestion.get(cacheKey);
        if (inflightCreation) {
            return { sessionId: (await inflightCreation).sessionId, creation: null };
        }

        const creationPromise = (async () => {
            const created = await createQuestionSession(context, questionKey);
            atsSessionByQuestion.set(cacheKey, {
                atsSessionId:   created.sessionId,
                questionKey,
                itemInstanceId: positiveIdOrNull(context.itemInstanceId),
                itemRevision:   positiveIdOrNull(context.itemRevision),
            });
            return created;
        })();

        atsSessionCreationByQuestion.set(cacheKey, creationPromise);

        try {
            return await creationPromise;
        } finally {
            atsSessionCreationByQuestion.delete(cacheKey);
        }
    }

    // `createdBy` is the creation of a comparison attempt that opened the
    // session before falling back to this analysis (#1442): the lookup here
    // then finds the session cached and returns no creation of its own, and
    // the analysis reports the attempt's, so the instantiation is reported
    // once.
    async function submitArgumentToAts(context, responseText, groupId, question, createdBy = null) {
        const lookup = await getOrCreateAtsSession(context, question);
        const atsSessionId = lookup.sessionId;
        const creation = lookup.creation ?? createdBy;

        const sessionPath = `/sessions/${encodeURIComponent(atsSessionId)}`;
        const response = await requestAtsJson(`${sessionPath}/arguments`, {
            method: "POST",
            body:   {
                argument:       responseText,
                user_id:        String(context.userId),
                client_context: buildArgumentClientContext(context, groupId),
            },
        });

        const taskId = normalizeText(response?.task_id);
        if (!taskId) {
            throw new Error("ATS did not return a task_id.");
        }

        return {
            atsSessionId,
            taskId,
            mode:                   "arguments",
            revisedArgumentPreview: responseText,
            sessionCreation:        creation,
            questionKey:            question.questionKey,
        };
    }

    async function submitArgumentComparisonToAts(context, responseText, groupId, question) {
        const { sessionId: atsSessionId, creation } = await getOrCreateAtsSession(
            context, question
        );

        try {
            const sessionPath = `/sessions/${encodeURIComponent(atsSessionId)}`;
            const response = await requestAtsJson(`${sessionPath}/arguments/compare`, {
                method: "POST",
                body:   {
                    revised_argument: responseText,
                    user_id:          String(context.userId),
                    client_context:   buildArgumentClientContext(context, groupId),
                },
            });

            const taskId = normalizeText(response?.task_id);
            if (!taskId) {
                throw new Error("ATS did not return a task_id.");
            }

            return {
                atsSessionId,
                taskId,
                mode:                   "compare",
                initialArgumentPreview: normalizeText(response?.initial_argument_preview),
                revisedArgumentPreview: responseText,
                sessionCreation:        creation,
                questionKey:            question.questionKey,
            };
        } catch (error) {
            if (!isMissingPreviousAnalysisError(error)) {
                throw error;
            }

            const fallback = await submitArgumentToAts(
                context, responseText, groupId, question, creation
            );
            return {
                ...fallback,
                mode: "arguments-fallback",
            };
        }
    }

    // The first response of a participant to an item (iteration 1) is
    // analysed; a resubmission (iteration > 1) is compared with the previous
    // one, in the same item's tutor session.
    async function submitArgumentWithFlow(context, responseText, groupId) {
        const question = { questionKey: tutorQuestionKey(context) };
        return isResubmission(context)
            ? submitArgumentComparisonToAts(context, responseText, groupId, question)
            : submitArgumentToAts(context, responseText, groupId, question);
    }

    async function processStudentResponse({ context, callback, reportInstantiation }) {
        const responseText = extractResponseText(context);
        if (!responseText) {
            await callback({
                hook:   "student-response-submitted",
                status: "skipped",
                reason: "No free-text response was found to send to ATS.",
            });
            return;
        }

        // Fails fast with `not_configured` when no AI Additions connection is stored.
        await aiAdditionsClient.getEndpoints();
        // The response's group (V56 `responses.group_id`), null in an
        // individual phase.
        const groupId = positiveIdOrNull(context.groupId);
        const submission = await submitArgumentWithFlow(context, responseText, groupId);
        // The response that created the question's tutor session records the
        // tutor's report on its job (#737); the job completes later, with the
        // tutor's callback.
        if (submission?.sessionCreation && typeof reportInstantiation === "function") {
            await reportInstantiation(submission.sessionCreation);
        }
        return submission;
    }

    async function deleteAtsSession(atsSessionId) {
        if (!normalizeText(atsSessionId)) {
            return { deleted: false, reason: "missing-session-id" };
        }

        try {
            await requestAtsJson(`/sessions/${encodeURIComponent(atsSessionId)}`, {
                method: "DELETE",
            });

            return { deleted: true, reason: null };
        } catch (error) {
            if (Number(error?.statusCode) === 404) {
                return { deleted: false, reason: "not-found" };
            }

            throw error;
        }
    }

    // Whether a key (tutorSessionKey()) names one of `currentIds`, at any
    // revision (#1431).
    function namesCurrentInstance(key, prefix, currentIds) {
        const itemInstanceId = keyItemInstanceId(key, prefix);
        return itemInstanceId !== null && currentIds.has(itemInstanceId);
    }

    // The keys of the phase's tutor sessions that phase-ended ends: every key
    // under the `<sessionId>:<phaseId>:` prefix for an ordinary end, of every
    // revision and with or without a revision suffix, and for a phase
    // restart (epic #1414) only those that do not name a current item
    // instance, at any revision, so a participant who already answered a new
    // instance keeps its new session. When the current instances cannot be read, the
    // restart ends every session of the phase, as an ordinary end does.
    async function endedSessionKeys(context, prefix) {
        const phaseKeys = [...new Set([
            ...atsSessionByQuestion.keys(),
            ...atsSessionCreationByQuestion.keys(),
        ])].filter(key => key.startsWith(prefix));
        if (context.reason !== "restart") {
            return phaseKeys;
        }
        let currentIds;
        try {
            currentIds = new Set(await dependencies.loadCurrentItemInstanceIds(context.phaseId));
        } catch (error) {
            console.warn("[external-services][ats] Unable to read the current item instances of "
                + "a restarted phase; all of its tutor sessions are deleted.", {
                phaseId: Number(context.phaseId) || null,
                error:   normalizeText(error?.message) || "Unknown error",
            });
            return phaseKeys;
        }
        return phaseKeys.filter(key => !namesCurrentInstance(key, prefix, currentIds));
    }

    // Deletes the tutor sessions phase-ended ends (endedSessionKeys()).
    async function processPhaseEnded({ context, callback }) {
        const prefix = tutorPhaseKeyPrefix(context);
        const endedKeys = await endedSessionKeys(context, prefix);
        const phaseSessions = endedKeys
            .filter(key => atsSessionByQuestion.has(key))
            .map(key => [key, atsSessionByQuestion.get(key)]);

        const atsSessions = [];
        let deleteError = null;
        for (const [, session] of phaseSessions) {
            const { atsSessionId, questionKey, itemInstanceId } = session;
            // The revision of the item the session was created for (#1431),
            // null for a session keyed without one.
            const itemRevision = session.itemRevision ?? null;
            try {
                const result = await deleteAtsSession(atsSessionId);
                atsSessions.push({
                    questionKey, itemInstanceId, itemRevision, atsSessionId, ...result,
                });
            } catch (error) {
                deleteError = deleteError ?? error;
                atsSessions.push({
                    questionKey, itemInstanceId, itemRevision, atsSessionId,
                    deleted: false, reason: "error",
                });
            }
        }

        for (const key of endedKeys) {
            atsSessionByQuestion.delete(key);
            atsSessionCreationByQuestion.delete(key);
        }

        // The ended sessions are forgotten either way; a failed deletion
        // fails the job, as before #850.
        if (deleteError) {
            throw deleteError;
        }

        await callback({
            hook:    "phase-ended",
            status:  "completed",
            payload: {
                clearedAtsSessions: atsSessions.length,
                atsSessions,
                sessionId:          Number(context.sessionId) || null,
                phaseId:            Number(context.phaseId) || null,
                // `restart` when a phase restart ended the phase (epic #1414).
                ...(context.reason ? { reason: context.reason } : {}),
            },
        });
    }

    // The activity's locale, or null (the mapping's default) when it cannot
    // be read: a failed read never fails the callback.
    async function activityLocaleOrNull(sessionId) {
        try {
            return await dependencies.loadActivityLocale(sessionId);
        } catch (error) {
            console.warn("[external-services][ats] Unable to read the activity's locale; "
                + "the feedback is mapped in the default locale.", {
                sessionId: Number(sessionId) || null,
                error:     normalizeText(error?.message) || "Unknown error",
            });
            return null;
        }
    }

    async function processExternalResult({ context, callback }) {
        const requestPayload = context?.requestPayload && typeof context.requestPayload === "object"
            ? context.requestPayload
            : {};
        // Reported back only: the group the tutor echoed, else the job's.
        const groupId = callbackIdsOf(requestPayload).groupId ?? positiveIdOrNull(context.groupId);

        // `context` holds the callback's trusted destination, the job's. A
        // callback without the tutor's document is mapped in the activity's
        // locale, which is recorded so the rebuild maps it the same way.
        const {
            fallbackContext, source, tutorDocumentProblems, studentResult,
        } = await buildStudentFeedback(requestPayload, context, {
            resolveLocale: () => activityLocaleOrNull(context.sessionId),
        });
        if (tutorDocumentProblems) {
            // Codes and paths only: the document quotes the student.
            console.warn("[external-services][ats] The tutor's student document fails "
                + "EthicApp's checks; its legacy keys are published instead.", JSON.stringify({
                resultId: context?.resultId ?? null,
                problems: tutorDocumentProblems.slice(0, 10),
            }));
        }
        await publishFeedbackToStudent({
            fallbackContext,
            studentResult,
            resultId: context?.resultId,
            publishStudentResult,
        });

        await callback({
            hook:    "callback-received",
            status:  "completed",
            payload: {
                groupId,
                publishedToUserId: Number(fallbackContext.userId) || null,
                feedbackTitle:     studentResult.document.title,
                studentDocument:   { source, locale: studentResult.document.locale },
                ...claimTypeFromExternalResult(requestPayload),
                ...tutorEvaluationFromExternalResult(requestPayload),
                // The v19 rubric's levels, claim type and facts, for
                // teachers (#1214); nothing for a v12 payload.
                ...rubricOutcomeOf(requestPayload),
            },
        });
    }

    return {
        processStudentResponse,
        processPhaseEnded,
        processExternalResult,
        activityLocaleOrNull,
    };
}

/**
 * Asks the tutor to erase what it keeps about one user (#876):
 * `DELETE /users/{user_id}/data`, with the `user_id` the adapter sends with
 * each argument. Idempotent; resolves to the tutor's counts. Rejects for an
 * invalid user id, and with the client's error (`statusCode` for an HTTP
 * failure) when the tutor cannot be reached or refuses.
 */
export async function eraseTutorUserData(userId) {
    const id = Number(userId);
    if (!Number.isInteger(id) || id <= 0) {
        throw Object.assign(new Error("A positive integer user id is required."), {
            code: "invalid_user_id",
        });
    }

    const response = await requestAtsJson(`/users/${encodeURIComponent(String(id))}/data`, {
        method: "DELETE",
    });

    return {
        userId:         String(id),
        sessions:       Number(response?.sessions) || 0,
        historyEntries: Number(response?.history_entries) || 0,
        tasks:          Number(response?.tasks) || 0,
        taskKeys:       Number(response?.task_keys) || 0,
        celeryResults:  Number(response?.celery_results) || 0,
    };
}

/**
 * @param {Object} args - See "Adapter registration" in the README.
 * @param {Object} [args.atsFeedbackDependencies] - Test-only overrides of the
 *     database reads and the clock (createDependencies()).
 */
export async function register({
    subscribe,
    publishStudentResult,
    aiAdditionsClient: providedAiAdditionsClient,
    atsFeedbackDependencies = {},
}) {
    aiAdditionsClient = providedAiAdditionsClient || defaultAiAdditionsClient;
    const handlers = createAtsFeedbackHandlers({
        dependencies: createDependencies(atsFeedbackDependencies),
        publishStudentResult,
    });

    subscribe("student-response-submitted", async (context, { callback, reportInstantiation }) => {
        try {
            return await handlers.processStudentResponse({
                context, callback, reportInstantiation,
            });
        } catch (error) {
            await callback({
                hook:   "student-response-submitted",
                status: "failed",
                error:  normalizeText(error?.message) || "Unexpected ATS adapter error.",
            });
        }
    });

    subscribe("callback-received", async (context, { callback }) => {
        try {
            await handlers.processExternalResult({ context, callback });
        } catch (error) {
            await callback({
                hook:   "callback-received",
                status: "failed",
                error:  normalizeText(error?.message) || "Unexpected external result adapter error.",
            });
        }
    });

    // An administrator forgot the user (#876). Dispatched by the erasure
    // request processor (services/user-erasure/), which records the outcome
    // and retries a failure, so a failure is thrown, never swallowed.
    subscribe("user-forgotten", async (context, { callback }) => {
        const erasure = await eraseTutorUserData(context.userId);
        const result = {
            hook:    "user-forgotten",
            status:  "completed",
            payload: erasure,
        };
        await callback(result);
        return result;
    });

    // The tutor's feedback columns on the responses report (#948), from the
    // stored results only: the tutor is not called.
    subscribe("report-building", buildReportContribution);

    // The feedback published to a student, rebuilt from the stored callbacks
    // when the student loads the activity (#1126): the tutor is not called.
    // A callback stored without the tutor's document and without the locale
    // it was mapped in (one processed before #1133) is mapped in the
    // activity's locale, which the registry passes as `context.locale`.
    subscribe("student-results-reading", readStudentResults);

    subscribe("phase-ended", async (context, { callback }) => {
        try {
            await handlers.processPhaseEnded({ context, callback });
        } catch (error) {
            await callback({
                hook:   "phase-ended",
                status: "failed",
                error:  normalizeText(error?.message) || "Unexpected phase-ended handler error.",
            });
        }
    });
}
