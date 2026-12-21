import * as config from "../../config/database.config.js";
import * as rpg2 from "../../db/rest-pg-2.js";
import { loadSessionActivityLocale } from "../../helpers/activity-locale.js";
import { activityDesignDocumentSql } from "../../helpers/activity-design.js";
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
    CASE_CONTEXT_OUTCOMES,
    claimTypeFromExternalResult,
    createAtsSession,
    differentialQuestionText,
    getUiTranslations,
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

// The destination an ATS callback names: the student (and the session, phase
// and question) its feedback is published to. The registry refuses the
// callback when they differ from the student-response job it correlates with
// (#815). `groupId` is not a destination here: it is only reported back.
export function getCallbackTarget(requestPayload) {
    return {
        sessionId:  positiveIdOrNull(requestPayload?.sessionId),
        phaseId:    positiveIdOrNull(requestPayload?.phaseId),
        questionId: positiveIdOrNull(requestPayload?.questionId),
        userId:     positiveIdOrNull(requestPayload?.userId),
    };
}

let aiAdditionsClient = defaultAiAdditionsClient;

function normalizeText(value) {
    if (value === null || value === undefined) {
        return "";
    }

    const text = String(value).trim();
    return text.length > 0 ? text : "";
}

function extractResponseText(context) {
    const candidates = [
        context?.responsePayload?.comment,
        context?.responsePayload?.description,
        context?.requestPayload?.justification,
        context?.requestPayload?.description,
        context?.requestPayload?.comment,
    ];

    return candidates.find(candidate => normalizeText(candidate).length > 0)?.trim() || "";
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
 * runtime position `p<stages.number>-q<differential.orden>` when the runtime
 * question has one, otherwise its runtime id (`question-<id>`, for example a
 * ranking item), or `phase` for a response without a question. It names the
 * tutor session of a started phase's question, where the position is fixed
 * when the phase starts, and the activity view reads the question number back
 * from it (helpers/tutor-mode-records.js). Design analyses identify the
 * question by its item key instead (helpers/design-analysis-units.js, #1330).
 */
export function tutorQuestionKey(context, position = {}) {
    const phaseNumber = positiveIdOrNull(position?.phaseNumber);
    const questionNumber = positiveIdOrNull(position?.questionNumber);
    if (phaseNumber && questionNumber) {
        return `p${phaseNumber}-q${questionNumber}`;
    }

    const questionId = positiveIdOrNull(context?.questionId);
    return questionId ? `question-${questionId}` : "phase";
}

// The key of the item at a runtime position: the phase's `stages.number` and
// the question's `differential.orden`, which count every item of the phase.
// TODO(#1376): the hook context v2 carries the item key (`itemKey`); pass it
// to findTutorQuestionUnit() and drop this position lookup.
function itemKeyAtPosition(design, { phaseNumber, questionNumber } = {}) {
    if (!Number.isInteger(phaseNumber) || !Number.isInteger(questionNumber)) {
        return null;
    }
    const phases = Array.isArray(design?.phases) ? design.phases : [];
    const items = phases[phaseNumber - 1]?.items;
    return Array.isArray(items) ? items[questionNumber - 1]?.key ?? null : null;
}

/**
 * The design's question at a runtime position (#850), when its phase enables
 * the tutor: a question unit (helpers/design-analysis-units.js), identified by
 * its item key, whose text is the one the question's claim typology answers.
 * The unit is found by item key (findTutorQuestionUnit(), #1369); the runtime
 * still names questions by position until #1376.
 *
 * @param {Object|null} design - The activity's design snapshot, or the live
 *     design of an activity launched before snapshots (#1380 removes it).
 * @param {{phaseNumber: number, questionNumber: number}} position
 * @returns {Object|null} As findTutorQuestionUnit() returns it.
 */
export function findTutorQuestion(design, position) {
    return findTutorQuestionUnit(design, itemKeyAtPosition(design, position));
}

/**
 * The texts of the tutor session of one question (#850): the case, and that
 * question's own text. The question is the design's question at the response's
 * position (the text its claim typology answers), else the runtime question's
 * text, else the phase's first question, as before #850.
 *
 * @param {Object} args
 * @param {Object} args.context - The hook context.
 * @param {Object} args.position - `{ phaseNumber, questionNumber }`.
 * @param {Object} args.sessionContext - From loadSessionContext().
 * @param {Object|null} args.tutorQuestion - From findTutorQuestion().
 * @param {string} [args.runtimeQuestionText] - The runtime question's text.
 */
export function composeSessionMetadata({
    context,
    position,
    sessionContext,
    tutorQuestion,
    runtimeQuestionText = "",
}) {
    const phases = sessionContext?.design?.phases;
    const phaseNumber = positiveIdOrNull(position?.phaseNumber);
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

async function resolveGroupId(context) {
    if (!context?.phaseId || !context?.userId) {
        return null;
    }

    const row = await rpg2.singleSQL({
        dbcon: config.dbconnString,
        sql:   `
            SELECT t.id AS group_id
            FROM teams AS t
            INNER JOIN teamusers AS tu
                ON tu.tmid = t.id
            WHERE t.stageid = $1
              AND tu.uid = $2
            LIMIT 1
        `,
        sqlParams: [
            rpg2.param("plain", Number(context.phaseId)),
            rpg2.param("plain", Number(context.userId)),
        ],
    });

    const groupId = Number(row?.group_id);
    return Number.isInteger(groupId) && groupId > 0 ? groupId : null;
}

/**
 * Where the runtime question sits in the design (#850): its phase's
 * `stages.number` and, for semantic differential questions, its
 * `differential.orden`. Either is null when it cannot be read.
 */
async function resolveQuestionPosition(context) {
    const phaseId = positiveIdOrNull(context?.phaseId);
    if (!phaseId) {
        return { phaseNumber: null, questionNumber: null };
    }

    const questionId = context?.designType === "ranking"
        ? null
        : positiveIdOrNull(context?.questionId);
    const row = await rpg2.singleSQL({
        dbcon: config.dbconnString,
        sql:   `
            SELECT st.number AS phase_number,
                   d.orden AS question_number
            FROM stages AS st
            LEFT JOIN differential AS d
                ON d.id = $2::integer
               AND d.stageid = st.id
            WHERE st.id = $1
            LIMIT 1
        `,
        sqlParams: [
            rpg2.param("plain", phaseId),
            rpg2.param("plain", questionId),
        ],
    });

    return {
        phaseNumber:    positiveIdOrNull(row?.phase_number),
        questionNumber: positiveIdOrNull(row?.question_number),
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
 * description, the activity's design (id, document, case and language), the
 * activity and its design snapshot (#1369), and the case text. The document
 * is the one the activity runs (its snapshot, #1368, or the live design for an
 * activity without one); the id, case and language are columns of the design's
 * row.
 */
async function loadSessionContext(context) {
    const row = await rpg2.singleSQL({
        dbcon: config.dbconnString,
        sql:   `
            SELECT s.name, s.descr, ds.id AS design_id,
                   ${activityDesignDocumentSql("a", "ds")} AS design, ds.case_id,
                   ds.language_code, a.id AS activity_id, a.design_snapshot
            FROM sessions AS s
            LEFT JOIN activity AS a
                ON a.session = s.id
            LEFT JOIN designs AS ds
                ON ds.id = a.design
            WHERE s.id = $1
            LIMIT 1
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
        designSnapshot:     row?.design_snapshot ?? null,
        languageCode:       normalizeText(row?.language_code) || null,
        caseId,
        caseText:           await loadCaseText(caseId),
    };
}

async function resolveQuestionText(context) {
    const questionId = Number(context?.questionId);
    const phaseId = Number(context?.phaseId);

    if (!Number.isInteger(questionId) || !Number.isInteger(phaseId)) {
        return "";
    }

    if (context.designType === "ranking") {
        const row = await rpg2.singleSQL({
            dbcon: config.dbconnString,
            sql:   `
                SELECT name
                FROM actors
                WHERE id = $1
                  AND stageid = $2
                LIMIT 1
            `,
            sqlParams: [
                rpg2.param("plain", questionId),
                rpg2.param("plain", phaseId),
            ],
        });

        return normalizeText(row?.name);
    }

    const row = await rpg2.singleSQL({
        dbcon: config.dbconnString,
        sql:   `
            SELECT title, title_content_type
            FROM differential
            WHERE id = $1
              AND stageid = $2
            LIMIT 1
        `,
        sqlParams: [
            rpg2.param("plain", questionId),
            rpg2.param("plain", phaseId),
        ],
    });

    return differentialQuestionText(row);
}

function createDependencies(overrides = {}) {
    return {
        resolveGroupId,
        resolveQuestionPosition,
        loadSessionContext,
        loadActivityLocale: loadSessionActivityLocale,
        resolveQuestionText,
        loadTutorModeInputs,
        now:                () => Date.now(),
        ...overrides,
    };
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
 * Each EthicApp session, phase and question has its own tutor session (#850),
 * created lazily by the first response to the question, with that question's
 * text and, in the enhanced mode (#865), the case context. Keys are
 * `<sessionId>:<phaseId>:<question key>` (tutorQuestionKey()), and the
 * submission counters that choose between a first analysis and a comparison
 * add `:<userId>`. `phase-ended` deletes the phase's tutor sessions.
 */
function createAtsFeedbackHandlers({ dependencies, publishStudentResult }) {
    const atsSessionByQuestion = new Map();
    const atsSessionCreationByQuestion = new Map();
    const atsSubmissionCountByQuestionUser = new Map();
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
                // The activity's copy of the typology (#1369); an activity
                // without a snapshot reads the design's (#1380 removes it).
                activityId: sessionContext?.designSnapshot
                    ? sessionContext.activityId ?? null
                    : null,
            });
            return decideTutorMode(inputs, tutorQuestion, options);
        } catch (error) {
            console.warn("[external-services][ats] Unable to read the inputs of the enhanced mode; "
                + "the tutor session runs in the basic mode.", {
                designId:   sessionContext?.designId ?? null,
                questionId: tutorQuestion?.id ?? null,
                error:      normalizeText(error?.message) || "Unknown error",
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

    async function createQuestionSession(context, position, questionKey) {
        const sessionContext = await dependencies.loadSessionContext(context);
        // Units come from the activity's design snapshot (#1369); an activity
        // launched before snapshots falls back to the live design, until
        // #1380 removes such activities.
        const tutorQuestion = findTutorQuestion(
            sessionContext?.designSnapshot ?? sessionContext?.design,
            position
        );
        const runtimeQuestionText = tutorQuestion
            ? ""
            : await dependencies.resolveQuestionText(context);
        const metadata = composeSessionMetadata({
            context,
            position,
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

        // The session keeps this mode until the phase ends (#865). The
        // instantiation report records it for teachers.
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
    // that created the question's session, and null when it already existed.
    async function getOrCreateAtsSession(context, { position, questionKey }) {
        const cacheKey = `${context.sessionId}:${context.phaseId}:${questionKey}`;

        const cachedSessionId = atsSessionByQuestion.get(cacheKey);
        if (cachedSessionId) {
            return { sessionId: cachedSessionId, creation: null };
        }

        const inflightCreation = atsSessionCreationByQuestion.get(cacheKey);
        if (inflightCreation) {
            return { sessionId: (await inflightCreation).sessionId, creation: null };
        }

        const creationPromise = (async () => {
            const created = await createQuestionSession(context, position, questionKey);
            atsSessionByQuestion.set(cacheKey, created.sessionId);
            return created;
        })();

        atsSessionCreationByQuestion.set(cacheKey, creationPromise);

        try {
            return await creationPromise;
        } finally {
            atsSessionCreationByQuestion.delete(cacheKey);
        }
    }

    function submissionCountKey(context, questionKey) {
        return `${context.sessionId}:${context.phaseId}:${questionKey}:${context.userId}`;
    }

    async function submitArgumentToAts(context, responseText, groupId, question) {
        const { sessionId: atsSessionId, creation } = await getOrCreateAtsSession(
            context, question
        );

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

            const fallback = await submitArgumentToAts(context, responseText, groupId, question);
            return {
                ...fallback,
                mode: "arguments-fallback",
            };
        }
    }

    // The first response of a student to a question is analysed; later ones
    // are compared with the previous one, in the same question's session.
    async function submitArgumentWithFlow(context, responseText, groupId) {
        const position = await dependencies.resolveQuestionPosition(context);
        const question = { position, questionKey: tutorQuestionKey(context, position) };
        const countKey = submissionCountKey(context, question.questionKey);
        const submissionCount = atsSubmissionCountByQuestionUser.get(countKey) || 0;

        const submission = submissionCount === 0
            ? await submitArgumentToAts(context, responseText, groupId, question)
            : await submitArgumentComparisonToAts(context, responseText, groupId, question);

        atsSubmissionCountByQuestionUser.set(countKey, submissionCount + 1);
        return submission;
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
        const groupId = await dependencies.resolveGroupId(context);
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

    function clearPhaseKeys(map, prefix) {
        const removed = [];
        for (const key of [...map.keys()]) {
            if (key.startsWith(prefix)) {
                map.delete(key);
                removed.push(key);
            }
        }
        return removed;
    }

    async function processPhaseEnded({ context, callback }) {
        const prefix = `${context.sessionId}:${context.phaseId}:`;
        const phaseSessions = [...atsSessionByQuestion.entries()]
            .filter(([key]) => key.startsWith(prefix));

        const atsSessions = [];
        let deleteError = null;
        for (const [key, atsSessionId] of phaseSessions) {
            const questionKey = key.slice(prefix.length);
            try {
                const result = await deleteAtsSession(atsSessionId);
                atsSessions.push({ questionKey, atsSessionId, ...result });
            } catch (error) {
                deleteError = deleteError ?? error;
                atsSessions.push({ questionKey, atsSessionId, deleted: false, reason: "error" });
            }
        }

        const removedCounters = clearPhaseKeys(atsSubmissionCountByQuestionUser, prefix);
        clearPhaseKeys(atsSessionByQuestion, prefix);
        clearPhaseKeys(atsSessionCreationByQuestion, prefix);

        // The phase's sessions are forgotten either way; a failed deletion
        // fails the job, as before #850.
        if (deleteError) {
            throw deleteError;
        }

        await callback({
            hook:    "phase-ended",
            status:  "completed",
            payload: {
                clearedSubmissionCounters: removedCounters.length,
                clearedAtsSessions:        atsSessions.length,
                atsSessions,
                sessionId:                 Number(context.sessionId) || null,
                phaseId:                   Number(context.phaseId) || null,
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
        const payloadGroupId = Number(requestPayload?.groupId);
        const groupId = Number.isInteger(payloadGroupId) && payloadGroupId > 0
            ? payloadGroupId
            : await dependencies.resolveGroupId({
                phaseId: Number(requestPayload?.phaseId) || context.phaseId,
                userId:  Number(requestPayload?.userId) || context.userId,
            });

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
