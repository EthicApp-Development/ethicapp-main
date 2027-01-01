// One tutor session per question (#850), in the enhanced mode when the case
// has an evidence inventory and the question an up-to-date claim typology,
// otherwise in the basic mode (#865). The adapter runs with a fake AI
// Additions client, a fake registry and fake database reads: item instances
// 101 and 102 are the first and second items of phase 2. The v2 response
// context names the item by key (#1376), as the typologies do (#1330), and
// the tutor sessions are keyed by it.
import assert from "node:assert/strict";
import test from "node:test";

import { sha256Text } from "../../../helpers/analysis-input-hash.js";
import { loadTutorModeInputs } from "../../../helpers/tutor-mode.js";
import { withSnapshotItemDefinition } from "../../../helpers/activity-snapshot-writer.js";
import { designV2, itemKey, phaseKey } from "../../../helpers/__tests__/design-v2-analysis-fixtures.mjs";
import * as atsFeedback from "../ats-feedback.adapter.js";

const Q1 = "Should Sebastián tell his mother?";
const Q2 = "What should the school do?";

const DESIGN = Object.freeze(designV2([
    { questions: ["Warm-up without the tutor."] },
    {
        instructions:     "Answer both questions.",
        externalServices: { enabledServiceIds: ["argumentation-tutor-system"] },
        questions:        [Q1, Q2],
    },
]));

// The item key of each item instance of phase 2.
const ITEM_KEYS = Object.freeze({
    101: itemKey(2, 1),
    102: itemKey(2, 2),
});

function typologyFor(questionId, text, focalAction) {
    return {
        questionId,
        phaseId:          phaseKey(2),
        focalAction,
        questionTextHash: sha256Text(text),
        types:            [{
            id:                 "AF1",
            label:              "Tell her",
            description:        "Argues for telling.",
            stance:             "in_favor",
            relatedEvidenceIds: ["EV1"],
        }],
    };
}

const TYPOLOGY_DOCUMENT = Object.freeze({
    schemaVersion: "claim-typology/v1",
    typologies:    [
        typologyFor(itemKey(2, 1), Q1, "tell his mother"),
        // Generated for an earlier text of the second question.
        typologyFor(itemKey(2, 2), "What should the teacher do?", "act as a teacher"),
    ],
});

const INVENTORY = Object.freeze({
    schemaVersion: "evidence-inventory/v1",
    kind:          "case_evidence_inventory",
    language:      "en_US",
    facts:         [{ id: "EV1", statement: "His mother is ill." }],
    exclusions:    [],
});

const INVENTORY_ID = "case-analyst-evidence-inventory";
const TYPOLOGY_ID = "case-analyst-claim-typology";

function fakeTutor({
    rejectContext = false, ignoreContext = false, rejectLocale = false, noPreviousAnalysis = false,
} = {}) {
    const requests = [];
    let sessions = 0;
    let tasks = 0;

    const client = {
        getEndpoints: async () => ({}),
        requestJson:  async (pathname, { method, body, basePath }) => {
            requests.push({ pathname, method, body, basePath });

            if (pathname === "/sessions" && method === "POST") {
                if (body.case_context && body.claim_typology) {
                    throw badRequest({ error: "Invalid case context", errors: [{ path: "/" }] });
                }
                if (rejectContext && body.case_context) {
                    throw badRequest({
                        error:  "Invalid case context",
                        errors: [{ path: "/evidenceInventory/facts/0/id", message: "bad" }],
                    });
                }
                if (body.evaluation_mode === "basic" && body.case_context) {
                    throw badRequest({
                        error:  "Conflicting evaluation mode",
                        errors: { evaluation_mode: "basic never uses a case context" },
                    });
                }
                if (rejectLocale && body.locale) {
                    throw badRequest({
                        error:  "Invalid locale",
                        errors: { locale: "locale must be one of es-CL, en-US" },
                    });
                }
                sessions += 1;
                const session = { session_id: `ats-${sessions}`, warnings: [], degraded: false };
                if (body.locale) {
                    // ethicapp-ai-additions#233 reports the BCP 47 tag.
                    session.locale = body.locale.replace("_", "-");
                }
                if (body.evaluation_mode) {
                    // ethicapp-ai-additions#211: the requested mode narrows the
                    // mode the context selects.
                    const enhanced = body.evaluation_mode === "enhanced" && Boolean(body.case_context);
                    Object.assign(session, {
                        requestedMode: body.evaluation_mode,
                        mode:          enhanced ? "enhanced" : "basic",
                        ...(enhanced ? {} : {
                            missing: body.evaluation_mode === "basic"
                                ? []
                                : ["evidenceInventory", "claimTypology"],
                        }),
                    });
                } else if (body.case_context && ignoreContext) {
                    // A tutor that predates ethicapp-ai-additions#209.
                    session.warnings.push({
                        field: "case_context", verdict: "unsupported", message: "unknown",
                    });
                    session.degraded = true;
                } else if (body.case_context) {
                    session.mode = "enhanced";
                }
                return session;
            }
            if (method === "DELETE") {
                return {};
            }
            if (noPreviousAnalysis && pathname.endsWith("/arguments/compare")) {
                throw badRequest({ error: "No previous analysis for this user" });
            }

            tasks += 1;
            return { task_id: `task-${tasks}` };
        },
    };

    return { client, requests };
}

function badRequest(responseBody) {
    const error = new Error("HTTP 400");
    error.statusCode = 400;
    error.responseBody = responseBody;
    return error;
}

// The registry the tutor mode reads: which of the two analysis adapters the
// session's pinned policy version allows, and the tutor's descriptor fields
// (`evaluation_mode` only with `declaresEvaluationMode`, #870).
function fakeRegistry(usable = [INVENTORY_ID, TYPOLOGY_ID], { declaresEvaluationMode = false } = {}) {
    const calls = [];
    const fields = [{ key: "llm_tier" }, ...(declaresEvaluationMode ? [{ key: "evaluation_mode" }] : [])];
    return {
        calls,
        async getSessionPolicyVersion(sessionId) {
            calls.push({ sessionId });
            return { id: 3 };
        },
        async usableServiceIds(serviceIds, options) {
            calls.push({ serviceIds, options });
            return serviceIds.filter(id => usable.includes(id));
        },
        async getServiceInstanceConfiguration(serviceId, locale, options) {
            calls.push({ descriptor: serviceId, options });
            return { available: true, stale: false, fields };
        },
    };
}

// A tutor with ethicapp-ai-additions#211, which declares evaluation_mode.
function modeAwareRegistry(usable = [INVENTORY_ID, TYPOLOGY_ID]) {
    return fakeRegistry(usable, { declaresEvaluationMode: true });
}

async function registerAdapter({
    tutor,
    typologyDocument = TYPOLOGY_DOCUMENT,
    typologyStatus = "ready",
    inventoryRow = { status: "ready", document: INVENTORY },
    registry = fakeRegistry(),
    now = () => 0,
    languageCode = "es_CL",
    // The phase's current item instances (epic #1414), or a failing read.
    currentItemInstanceIds = async () => [101, 102],
    // The activity's design snapshot when a session is created: a text
    // correction rewrites it (#1431).
    sessionDesign = () => DESIGN,
}) {
    const subscribers = new Map();
    const published = [];

    await atsFeedback.register({
        subscribe:               (hookName, handler) => subscribers.set(hookName, handler),
        publishStudentResult:    async payload => { published.push(payload); return true; },
        aiAdditionsClient:       tutor.client,
        atsFeedbackDependencies: {
            loadSessionContext: async () => ({
                sessionTitle:       "Activity",
                sessionDescription: "",
                designId:           12,
                design:             sessionDesign(),
                activityId:         77,
                languageCode,
                caseId:             34,
                caseText:           "Case text.",
            }),
            resolveItemText:     async context => `Runtime question ${context.itemInstanceId}`,
            loadActivityLocale:  async () => "es_CL",
            // The activity's copies (#1369, #1376): the launch copies a ready
            // typology with the inventory it was generated against, so both
            // exist or neither does; without them the case's live inventory
            // only gives the reason.
            loadTutorModeInputs: args => loadTutorModeInputs(args, {
                registry,
                getActivityAnalysisRow: async ({ activityId, serviceId }) => {
                    const copied = activityId === 77 && typologyDocument && typologyStatus === "ready"
                        && inventoryRow?.status === "ready" && inventoryRow.document;
                    if (!copied) {
                        return null;
                    }
                    return {
                        service_id: serviceId,
                        document:   serviceId === TYPOLOGY_ID ? typologyDocument : inventoryRow.document,
                        source:     "launch",
                    };
                },
                getDesignAnalysisRow: async () => {
                    throw new Error("a session never reads the design's analysis");
                },
                getCaseAnalysisRow: async () => inventoryRow,
            }),
            now,
            loadCurrentItemInstanceIds: currentItemInstanceIds,
        },
    });

    async function dispatch(hookName, context) {
        const callbacks = [];
        const reports = [];
        await subscribers.get(hookName)(context, {
            callback:            async result => { callbacks.push(result); },
            reportInstantiation: async report => { reports.push(report); },
        });
        return { callbacks, reports };
    }

    return { dispatch, published };
}

// `serviceConfiguration` is the phase's configuration of the tutor, as the
// registry passes it to the handler (#734).
// `itemInstanceId` is 101 or 102, items of phase 2 (#1376). `iteration`
// counts the participant's submissions to the item from 1 (V56), and
// `itemRevision`, 1 here, the item's text corrections (#1431).
function response(itemInstanceId, userId, comment, serviceConfiguration = {}, iteration = 1) {
    return {
        contextVersion: 2,
        sessionId:      5,
        phaseId:        20,
        phaseNumber:    2,
        groupId:        7,
        userId,
        responseId:     itemInstanceId * 100 + userId,
        itemInstanceId,
        itemRevision:   1,
        itemKey:        ITEM_KEYS[itemInstanceId] ?? itemKey(2, 9),
        itemType:       "semantic-differential",
        body:           { value: 4, justification: comment },
        iteration,
        correlationId:  `job-${itemInstanceId}-${userId}`,
        serviceConfiguration,
    };
}

// A context queued before #1431: no `itemRevision`.
function withoutRevision(context) {
    const queued = { ...context };
    delete queued.itemRevision;
    return queued;
}

function sessionCreations(requests) {
    return requests.filter(request => request.pathname === "/sessions" && request.method === "POST");
}

async function quietly(run) {
    const originalWarn = console.warn;
    const warnings = [];
    console.warn = (...args) => { warnings.push(args); };
    try {
        return { result: await run(), warnings };
    } finally {
        console.warn = originalWarn;
    }
}

test("each question of a phase has its own tutor session, with its own text", async () => {
    const tutor = fakeTutor();
    const { dispatch } = await registerAdapter({ tutor, typologyDocument: null });

    await dispatch("student-response-submitted", response(101, 1, "First answer to Q1."));
    await dispatch("student-response-submitted", response(102, 1, "First answer to Q2."));
    await dispatch("student-response-submitted", response(101, 2, "Another student on Q1."));

    const creations = sessionCreations(tutor.requests);
    assert.deepEqual(creations.map(request => request.body.question), [Q1, Q2]);
    assert.ok(creations.every(request => request.body.case_text === "Case text."));

    const submissions = tutor.requests.filter(request => request.pathname.endsWith("/arguments"));
    assert.deepEqual(submissions.map(request => request.pathname), [
        "/sessions/ats-1/arguments",
        "/sessions/ats-2/arguments",
        "/sessions/ats-1/arguments",
    ]);
    assert.equal(submissions[1].body.client_context.itemInstanceId, 102);
    assert.equal(submissions[1].body.client_context.itemKey, itemKey(2, 2));
    assert.equal(submissions[1].body.client_context.responseId, 10201);
    assert.equal(submissions[1].body.client_context.groupId, 7);
});

test("a later answer to the same question is compared in that question's session", async () => {
    const tutor = fakeTutor();
    const { dispatch } = await registerAdapter({ tutor, typologyDocument: null });

    await dispatch("student-response-submitted", response(101, 1, "Q1, first."));
    await dispatch("student-response-submitted", response(102, 1, "Q2, first."));
    await dispatch("student-response-submitted", response(101, 1, "Q1, revised.", {}, 2));

    const paths = tutor.requests.map(request => request.pathname);
    assert.deepEqual(paths, [
        "/sessions",
        "/sessions/ats-1/arguments",
        "/sessions",
        "/sessions/ats-2/arguments",
        "/sessions/ats-1/arguments/compare",
    ]);
});

test("the response's iteration, not the adapter's memory, chooses analysis or comparison", async () => {
    const tutor = fakeTutor();
    // A resubmission reaching a new adapter instance (a restart, or another
    // instance of the backend) is still compared.
    const { dispatch } = await registerAdapter({ tutor, typologyDocument: null });
    await dispatch("student-response-submitted", response(101, 1, "Q1, revised.", {}, 2));
    // A first submission is analysed, even after other responses of the
    // same participant to the item went through this instance.
    await dispatch("student-response-submitted", response(101, 1, "Q1, first again.", {}, 1));

    const submissions = tutor.requests.filter(request => request.method === "POST"
        && request.pathname !== "/sessions");
    assert.deepEqual(submissions.map(request => request.pathname), [
        "/sessions/ats-1/arguments/compare",
        "/sessions/ats-1/arguments",
    ]);
    assert.equal(atsFeedback.isResubmission({ iteration: 3 }), true);
    assert.equal(atsFeedback.isResubmission({ iteration: 1 }), false);
    assert.equal(atsFeedback.isResubmission({}), false);
    assert.equal(atsFeedback.isResubmission({ iteration: "2.5" }), false);
});

test("a resubmission whose tutor session has no previous analysis is analysed instead", async () => {
    const tutor = fakeTutor({ noPreviousAnalysis: true });
    const { dispatch } = await registerAdapter({ tutor, typologyDocument: null });

    await dispatch("student-response-submitted", response(101, 1, "Q1, revised.", {}, 2));

    const submissions = tutor.requests.filter(request => request.method === "POST"
        && request.pathname !== "/sessions");
    assert.deepEqual(submissions.map(request => request.pathname), [
        "/sessions/ats-1/arguments/compare",
        "/sessions/ats-1/arguments",
    ]);
});

test("an up-to-date typology and an inventory open an enhanced session with case_context", async () => {
    const tutor = fakeTutor();
    const { dispatch } = await registerAdapter({ tutor });

    const first = await dispatch("student-response-submitted", response(101, 1, "Q1."));
    const second = await dispatch("student-response-submitted", response(102, 1, "Q2."));

    const [enhanced, basic] = sessionCreations(tutor.requests);
    assert.deepEqual(enhanced.body.case_context, {
        schemaVersion:     "tutor-case-context/v1",
        evidenceInventory: INVENTORY,
        claimTypology:     {
            schemaVersion: "tutor-claim-typology/v1",
            focalAction:   "tell his mother",
            types:         [{
                id:                 "AF1",
                label:              "Tell her",
                description:        "Argues for telling.",
                stance:             "in_favor",
                relatedEvidenceIds: ["EV1"],
            }],
        },
    });
    assert.equal(Object.hasOwn(enhanced.body, "claim_typology"), false,
        "the deprecated claim_typology is never sent");
    assert.equal(Object.hasOwn(basic.body, "case_context"), false,
        "a basic session receives no context");
    assert.equal(Object.hasOwn(basic.body, "claim_typology"), false);

    assert.equal(first.reports[0].questionKey, itemKey(2, 1));
    assert.equal(first.reports[0].tutorMode, "enhanced");
    assert.equal(first.reports[0].tutorModeReason, null);
    assert.equal(first.reports[0].caseContext, "used");
    assert.equal(second.reports[0].questionKey, itemKey(2, 2));
    assert.equal(second.reports[0].tutorMode, "basic",
        "questions of one phase can differ");
    assert.equal(second.reports[0].tutorModeReason, "typology-out-of-date");
    assert.equal(Object.hasOwn(second.reports[0], "caseContext"), false);
});

test("the session follows the policy version it is pinned to", async () => {
    const tutor = fakeTutor();
    const registry = fakeRegistry();
    const { dispatch } = await registerAdapter({ tutor, registry });

    await dispatch("student-response-submitted", response(101, 1, "Q1."));

    assert.deepEqual(registry.calls, [
        { sessionId: 5 },
        { serviceIds: [INVENTORY_ID, TYPOLOGY_ID], options: { policyVersion: { id: 3 } } },
        { descriptor: "argumentation-tutor-system", options: { policyVersion: { id: 3 } } },
    ]);
});

test("each missing or failed input opens a basic session with its reason", async () => {
    const cases = [
        { name: "no inventory", options: { inventoryRow: null }, reason: "no-inventory" },
        {
            name:    "failed inventory",
            options: { inventoryRow: { status: "failed", document: null } },
            reason:  "inventory-failed",
        },
        {
            name:    "inventory switched off",
            options: { registry: fakeRegistry([TYPOLOGY_ID]) },
            reason:  "inventory-disabled",
        },
        { name: "no typology analysis", options: { typologyDocument: null }, reason: "no-typology" },
        // A typology still in flight or failed at launch was not copied.
        {
            name:    "typology not ready at launch",
            options: { typologyDocument: { ...TYPOLOGY_DOCUMENT, typologies: [] }, typologyStatus: "processing" },
            reason:  "no-typology",
        },
        {
            name:    "typology switched off",
            options: { registry: fakeRegistry([INVENTORY_ID]) },
            reason:  "typology-disabled",
        },
    ];

    for (const { name, options, reason } of cases) {
        const tutor = fakeTutor();
        const { dispatch } = await registerAdapter({ tutor, ...options });

        const { reports } = await dispatch("student-response-submitted", response(101, 1, "Q1."));

        const [creation] = sessionCreations(tutor.requests);
        assert.deepEqual(Object.keys(creation.body).sort(),
            ["case_id", "case_text", "case_title", "locale", "question"], name);
        assert.equal(reports[0].tutorMode, "basic", name);
        assert.equal(reports[0].tutorModeReason, reason, name);
    }
});

test("a question outside the design's tutor questions uses its runtime text", async () => {
    const tutor = fakeTutor();
    const { dispatch } = await registerAdapter({ tutor });

    const { reports } = await dispatch("student-response-submitted", response(999, 1, "Answer."));

    const [creation] = sessionCreations(tutor.requests);
    assert.equal(creation.body.question, "Runtime question 999");
    assert.equal(Object.hasOwn(creation.body, "case_context"), false);
    assert.equal(reports[0].questionKey, itemKey(2, 9));
    assert.equal(reports[0].tutorMode, "basic");
    assert.equal(reports[0].tutorModeReason, "no-typology");
});

test("a failure to read the inputs opens a basic session", async () => {
    const tutor = fakeTutor();
    const subscribers = new Map();
    await atsFeedback.register({
        subscribe:               (hookName, handler) => subscribers.set(hookName, handler),
        publishStudentResult:    async () => true,
        aiAdditionsClient:       tutor.client,
        atsFeedbackDependencies: {
            loadSessionContext:  async () => ({ designId: 12, design: DESIGN, caseId: 34 }),
            resolveItemText:     async () => "",
            loadTutorModeInputs: async () => { throw new Error("policy unavailable"); },
        },
    });

    const reports = [];
    const { warnings } = await quietly(() => subscribers.get("student-response-submitted")(
        response(101, 1, "Q1."),
        { callback: async () => {}, reportInstantiation: async report => { reports.push(report); } }
    ));

    assert.equal(sessionCreations(tutor.requests).length, 1);
    assert.equal(reports[0].tutorMode, "basic");
    assert.equal(reports[0].tutorModeReason, "inventory-failed");
    assert.equal(warnings.length, 1);
});

test("a tutor that rejects the context gets the session without it, logged once", async () => {
    const tutor = fakeTutor({ rejectContext: true });
    const { dispatch } = await registerAdapter({
        tutor,
        typologyDocument: {
            ...TYPOLOGY_DOCUMENT,
            typologies: [
                typologyFor(itemKey(2, 1), Q1, "tell his mother"),
                typologyFor(itemKey(2, 2), Q2, "act as a school"),
            ],
        },
    });

    const { result, warnings } = await quietly(async () => [
        await dispatch("student-response-submitted", response(101, 1, "Q1.")),
        await dispatch("student-response-submitted", response(102, 1, "Q2.")),
    ]);

    const creations = sessionCreations(tutor.requests);
    assert.equal(creations.length, 4, "each question tries with the context, then without it");
    assert.equal(Object.hasOwn(creations[1].body, "case_context"), false);
    assert.deepEqual(result.map(({ reports }) => reports[0].tutorModeReason),
        ["context-rejected", "context-rejected"]);
    assert.deepEqual(result.map(({ reports }) => reports[0].caseContext), ["rejected", "rejected"]);
    assert.equal(result[0].reports[0].caseContextRejection.error, "Invalid case context");
    assert.deepEqual(result.map(({ callbacks }) => callbacks.length), [0, 0],
        "the jobs stay dispatched until the tutor's callbacks");
    assert.equal(warnings.length, 1);
});

test("a tutor without context support is not offered one again for a while", async () => {
    let clock = 0;
    const tutor = fakeTutor({ ignoreContext: true });
    const { dispatch } = await registerAdapter({
        tutor,
        now:              () => clock,
        typologyDocument: {
            ...TYPOLOGY_DOCUMENT,
            typologies: [
                typologyFor(itemKey(2, 1), Q1, "tell his mother"),
                typologyFor(itemKey(2, 2), Q2, "act as a school"),
            ],
        },
    });

    const { result: [first, second], warnings } = await quietly(async () => [
        await dispatch("student-response-submitted", response(101, 1, "Q1.")),
        await dispatch("student-response-submitted", response(102, 1, "Q2.")),
    ]);

    assert.equal(first.reports[0].caseContext, "unsupported");
    assert.equal(first.reports[0].tutorModeReason, "tutor-unsupported");
    assert.equal(Object.hasOwn(second.reports[0], "caseContext"), false, "withheld, not offered");
    assert.equal(second.reports[0].tutorModeReason, "tutor-unsupported");
    assert.equal(Object.hasOwn(sessionCreations(tutor.requests)[1].body, "case_context"), false);
    assert.equal(warnings.length, 1);

    clock = atsFeedback.CASE_CONTEXT_UNSUPPORTED_RETRY_MS;
    await quietly(() => dispatch("phase-ended", { sessionId: 5, phaseId: 20 }));
    await quietly(() => dispatch("student-response-submitted", response(101, 1, "Q1 again.")));
    assert.ok(sessionCreations(tutor.requests)[2].body.case_context,
        "the context is offered again once the window has passed");
});

test("a running session keeps its mode", async () => {
    const tutor = fakeTutor();
    const { dispatch } = await registerAdapter({ tutor, inventoryRow: null });

    const first = await dispatch("student-response-submitted", response(101, 1, "Q1."));
    const later = await dispatch("student-response-submitted", response(101, 2, "Another student."));

    assert.equal(first.reports[0].tutorModeReason, "no-inventory");
    assert.equal(later.reports.length, 0, "no new session, no new report");
    assert.equal(sessionCreations(tutor.requests).length, 1);
});

test("phase-ended deletes the tutor session of every question of the phase", async () => {
    const tutor = fakeTutor();
    const { dispatch } = await registerAdapter({ tutor, typologyDocument: null });

    await dispatch("student-response-submitted", response(101, 1, "Q1."));
    await dispatch("student-response-submitted", response(102, 1, "Q2."));
    const { callbacks } = await dispatch("phase-ended", { sessionId: 5, phaseId: 20 });

    const deletions = tutor.requests.filter(request => request.method === "DELETE");
    assert.deepEqual(deletions.map(request => request.pathname).sort(),
        ["/sessions/ats-1", "/sessions/ats-2"]);
    assert.equal(callbacks[0].status, "completed");
    assert.equal(callbacks[0].payload.clearedAtsSessions, 2);
    // No submission counters are kept (#1376): the iteration decides.
    assert.equal(Object.hasOwn(callbacks[0].payload, "clearedSubmissionCounters"), false);

    await dispatch("student-response-submitted", response(101, 1, "Q1 after the phase."));
    assert.equal(sessionCreations(tutor.requests).length, 3, "a new session after the phase ended");
});

// The response context of the instance a phase restart materialized for the
// item of instance `oldInstanceId` (epic #1414): same item key, new id, and
// iterations counted again from 1.
function restartedResponse(oldInstanceId, newInstanceId, userId, comment, iteration = 1) {
    return {
        ...response(oldInstanceId, userId, comment, {}, iteration),
        itemInstanceId: newInstanceId,
        responseId:     newInstanceId * 100 + userId,
    };
}

test("tutorSessionKey: the session, phase, item instance and revision (epic #1414, #1431)", () => {
    assert.equal(atsFeedback.tutorSessionKey(response(101, 1, "Q1.")), "5:20:101:r1");
    assert.equal(atsFeedback.tutorSessionKey({ ...response(101, 1, "Q1."), itemRevision: 2 }),
        "5:20:101:r2");
    assert.equal(atsFeedback.tutorSessionKey(restartedResponse(101, 201, 1, "Q1.")), "5:20:201:r1");
    // A context queued before #1431, without a revision, keeps its key.
    const queuedBefore = withoutRevision(response(101, 1, "Q1."));
    assert.equal(atsFeedback.tutorSessionKey(queuedBefore), "5:20:101");
    assert.equal(atsFeedback.tutorSessionKey({ ...queuedBefore, itemRevision: 0 }), "5:20:101");
    // A context without an item instance falls back to its question key.
    assert.equal(atsFeedback.tutorSessionKey({ sessionId: 5, phaseId: 20, itemKey: ITEM_KEYS[101] }),
        `5:20:${ITEM_KEYS[101]}`);
    assert.equal(atsFeedback.tutorSessionKey({ sessionId: 5, phaseId: 20 }), "5:20:phase");
    assert.equal(atsFeedback.tutorPhaseKeyPrefix({ sessionId: 5, phaseId: 20 }), "5:20:");
});

test("the tutor key changes with the item instance: a new instance of an item gets its own session (epic #1414)", async () => {
    const tutor = fakeTutor();
    const { dispatch } = await registerAdapter({ tutor, typologyDocument: null });

    const first = await dispatch("student-response-submitted", response(101, 1, "Q1, old run."));
    const second = await dispatch("student-response-submitted",
        restartedResponse(101, 201, 1, "Q1, new run."));

    const creations = sessionCreations(tutor.requests);
    assert.equal(creations.length, 2);
    // Both sessions are about the same question, the item's key.
    assert.deepEqual(creations.map(request => request.body.question), [Q1, Q1]);
    assert.deepEqual([first.reports[0].questionKey, second.reports[0].questionKey],
        [ITEM_KEYS[101], ITEM_KEYS[101]]);
    const submissions = tutor.requests.filter(request => request.pathname.endsWith("/arguments"));
    assert.deepEqual(submissions.map(request => request.pathname),
        ["/sessions/ats-1/arguments", "/sessions/ats-2/arguments"]);
    assert.equal(submissions[1].body.client_context.itemInstanceId, 201);
});

test("a resubmission after a phase restart starts a new tutor session with iteration 1 (epic #1414)", async () => {
    const tutor = fakeTutor();
    const { dispatch } = await registerAdapter({
        tutor, typologyDocument: null, currentItemInstanceIds: async () => [201],
    });

    // The old run: a first answer and a revision, compared in its session.
    await dispatch("student-response-submitted", response(101, 1, "Q1, first."));
    await dispatch("student-response-submitted", response(101, 1, "Q1, revised.", {}, 2));
    // The restart's phase-ended: the same phase, which restarts.
    const ended = await dispatch("phase-ended", {
        contextVersion: 2, sessionId:      5, phaseId:        20, startedPhaseId: 20, endedPhaseId:   20,
        reason:         "restart",
    });
    // The participant answers the new instance of the item: iteration 1.
    await dispatch("student-response-submitted", restartedResponse(101, 201, 1, "Q1, new run."));
    await dispatch("student-response-submitted",
        restartedResponse(101, 201, 1, "Q1, new run revised.", 2));

    assert.equal(ended.callbacks[0].status, "completed");
    assert.equal(ended.callbacks[0].payload.reason, "restart");
    assert.deepEqual(ended.callbacks[0].payload.atsSessions, [{
        questionKey:    ITEM_KEYS[101], itemInstanceId: 101, itemRevision:   1, atsSessionId:   "ats-1",
        deleted:        true, reason:         null,
    }]);
    const submissions = tutor.requests.filter(request => request.method !== "DELETE"
        && request.pathname !== "/sessions");
    assert.deepEqual(submissions.map(request => request.pathname), [
        "/sessions/ats-1/arguments",
        "/sessions/ats-1/arguments/compare",
        // A new session, analysed first, then compared there.
        "/sessions/ats-2/arguments",
        "/sessions/ats-2/arguments/compare",
    ]);
    assert.equal(sessionCreations(tutor.requests).length, 2);
});

const RESTART_ENDED = Object.freeze({
    contextVersion: 2, sessionId:      5, phaseId:        20, startedPhaseId: 20, endedPhaseId:   20,
    reason:         "restart",
});

test("a restart's phase-ended keeps the session of a new instance answered before it ran (epic #1414)", async () => {
    const tutor = fakeTutor();
    const loads = [];
    const { dispatch } = await registerAdapter({
        tutor,
        typologyDocument:       null,
        currentItemInstanceIds: async (phaseId) => { loads.push(phaseId); return [201, 202]; },
    });

    await dispatch("student-response-submitted", response(101, 1, "Q1, old run."));
    await dispatch("student-response-submitted", response(102, 1, "Q2, old run."));
    // The restart committed; a participant answers the new instance of Q1
    // before its phase-ended runs.
    await dispatch("student-response-submitted", restartedResponse(101, 201, 1, "Q1, new run."));
    const ended = await dispatch("phase-ended", RESTART_ENDED);
    await dispatch("student-response-submitted",
        restartedResponse(101, 201, 1, "Q1, new run revised.", 2));

    assert.deepEqual(loads, [20]);
    const deletions = tutor.requests.filter(request => request.method === "DELETE");
    assert.deepEqual(deletions.map(request => request.pathname).sort(),
        ["/sessions/ats-1", "/sessions/ats-2"]);
    assert.deepEqual(ended.callbacks[0].payload.atsSessions.map(entry => entry.itemInstanceId)
        .sort(), [101, 102]);
    assert.equal(ended.callbacks[0].payload.clearedAtsSessions, 2);
    // The new instance's revision is compared in its kept session.
    assert.equal(tutor.requests.at(-1).pathname, "/sessions/ats-3/arguments/compare");
    assert.equal(sessionCreations(tutor.requests).length, 3);
});

test("an ordinary phase-ended clears every session of the phase by prefix (epic #1414)", async () => {
    const tutor = fakeTutor();
    const { dispatch } = await registerAdapter({
        tutor,
        typologyDocument:       null,
        currentItemInstanceIds: async () => assert.fail("an ordinary end reads no instances"),
    });

    await dispatch("student-response-submitted", response(101, 1, "Q1."));
    await dispatch("student-response-submitted", restartedResponse(101, 201, 1, "Q1, other."));
    // Another phase's session stays.
    await dispatch("student-response-submitted", { ...response(102, 1, "Q2."), phaseId: 21 });
    const ended = await dispatch("phase-ended", {
        sessionId: 5, phaseId: 20, startedPhaseId: 21, endedPhaseId: 20, reason: "start",
    });

    assert.equal(ended.callbacks[0].payload.clearedAtsSessions, 2);
    const deletions = tutor.requests.filter(request => request.method === "DELETE");
    assert.deepEqual(deletions.map(request => request.pathname).sort(),
        ["/sessions/ats-1", "/sessions/ats-2"]);
});

test("a restart's phase-ended that cannot read the current instances clears by prefix (epic #1414)", async () => {
    const tutor = fakeTutor();
    const { dispatch } = await registerAdapter({
        tutor,
        typologyDocument:       null,
        currentItemInstanceIds: async () => { throw new Error("database unavailable"); },
    });

    await dispatch("student-response-submitted", response(101, 1, "Q1, old run."));
    await dispatch("student-response-submitted", restartedResponse(101, 201, 1, "Q1, new run."));
    const { result: ended, warnings } = await quietly(() => dispatch("phase-ended", RESTART_ENDED));

    assert.equal(ended.callbacks[0].payload.clearedAtsSessions, 2);
    assert.equal(warnings.length, 1);
});

test("keyItemInstanceId: the instance a key names, with or without a revision (#1431)", () => {
    const prefix = atsFeedback.tutorPhaseKeyPrefix({ sessionId: 5, phaseId: 20 });

    assert.equal(atsFeedback.keyItemInstanceId("5:20:101:r3", prefix), 101);
    assert.equal(atsFeedback.keyItemInstanceId("5:20:101", prefix), 101);
    assert.equal(atsFeedback.keyItemInstanceId(`5:20:${ITEM_KEYS[101]}`, prefix), null);
    assert.equal(atsFeedback.keyItemInstanceId("5:20:phase", prefix), null);
    assert.equal(atsFeedback.keyItemInstanceId("5:20:101:r0", prefix), null);
    assert.equal(atsFeedback.keyItemInstanceId("5:201:101:r1", prefix), null);
});

// The design snapshot after a text correction of Q1 (epic #1414): the same
// item key, a new text, for which the copied claim typology is out of date.
const CORRECTED_Q1 = "Should Sebastián tell his father?";

function correctedDesign() {
    const item = DESIGN.phases[1].items[0];
    return withSnapshotItemDefinition(DESIGN, {
        phaseIndex: 1,
        itemKey:    ITEM_KEYS[101],
        definition: { ...item.definition, q_text: CORRECTED_Q1 },
    });
}

// A response to revision `itemRevision` of the item of instance 101.
function revisedResponse(userId, comment, itemRevision, iteration = 1) {
    return { ...response(101, userId, comment, {}, iteration), itemRevision };
}

test("a response after a text correction opens a new tutor session with the corrected text, in the basic mode (#1431)", async () => {
    const tutor = fakeTutor({ noPreviousAnalysis: true });
    let design = DESIGN;
    const { dispatch } = await registerAdapter({ tutor, sessionDesign: () => design });

    const before = await dispatch("student-response-submitted", revisedResponse(1, "Q1.", 1));
    // The correction commits: the snapshot has the new text, the instance
    // revision 2.
    design = correctedDesign();
    const after = await dispatch("student-response-submitted", revisedResponse(2, "Q1 again.", 2));
    // A participant who answered revision 1 answers revision 2: a
    // resubmission, whose new session has no previous analysis.
    const resubmitted = await dispatch("student-response-submitted",
        revisedResponse(1, "Q1, answered again.", 2, 2));

    const creations = sessionCreations(tutor.requests);
    assert.deepEqual(creations.map(request => request.body.question), [Q1, CORRECTED_Q1]);
    assert.ok(creations[0].body.case_context, "the launched text had an up-to-date typology");
    assert.equal(Object.hasOwn(creations[1].body, "case_context"), false);
    assert.equal(before.reports[0].tutorMode, "enhanced");
    assert.deepEqual([after.reports[0].tutorMode, after.reports[0].tutorModeReason],
        ["basic", "typology-out-of-date"]);
    assert.equal(after.reports[0].questionKey, ITEM_KEYS[101], "the item key is kept");
    assert.equal(resubmitted.reports.length, 0, "no third session");
    const submissions = tutor.requests.filter(request => request.method === "POST"
        && request.pathname !== "/sessions");
    assert.deepEqual(submissions.map(request => request.pathname), [
        "/sessions/ats-1/arguments",
        "/sessions/ats-2/arguments",
        "/sessions/ats-2/arguments/compare",
        "/sessions/ats-2/arguments",
    ]);
});

test("a resubmission that opens the corrected item's session reports its instantiation once (#1442)", async () => {
    const tutor = fakeTutor({ noPreviousAnalysis: true });
    let design = DESIGN;
    const { dispatch } = await registerAdapter({
        tutor, registry: modeAwareRegistry(), sessionDesign: () => design,
    });

    await dispatch("student-response-submitted", revisedResponse(1, "Q1.", 1));
    design = correctedDesign();
    // The first response to revision 2 is a resubmission: the comparison
    // creates the session, ATS answers "no previous analysis", and the
    // response is analysed instead.
    const resubmitted = await dispatch("student-response-submitted",
        revisedResponse(1, "Q1, answered again.", 2, 2));

    const submissions = tutor.requests.filter(request => request.method === "POST"
        && request.pathname !== "/sessions");
    assert.deepEqual(submissions.map(request => request.pathname), [
        "/sessions/ats-1/arguments",
        "/sessions/ats-2/arguments/compare",
        "/sessions/ats-2/arguments",
    ]);
    assert.equal(sessionCreations(tutor.requests).length, 2);
    assert.equal(resubmitted.reports.length, 1, "the new session is reported once");
    const [report] = resubmitted.reports;
    assert.equal(report.questionKey, ITEM_KEYS[101]);
    assert.equal(report.tutorMode, "basic");
    assert.equal(report.tutorModeReason, "typology-out-of-date");
    assert.equal(report.requestedMode, "enhanced");
});

test("a resubmission that falls back on an existing tutor session reports nothing (#1442)", async () => {
    const tutor = fakeTutor({ noPreviousAnalysis: true });
    let design = DESIGN;
    const { dispatch } = await registerAdapter({ tutor, sessionDesign: () => design });

    await dispatch("student-response-submitted", revisedResponse(1, "Q1.", 1));
    design = correctedDesign();
    // Another participant's first response opens the session of revision 2.
    const opened = await dispatch("student-response-submitted", revisedResponse(2, "Q1 again.", 2));
    const resubmitted = await dispatch("student-response-submitted",
        revisedResponse(1, "Q1, answered again.", 2, 2));

    assert.equal(opened.reports.length, 1);
    assert.equal(resubmitted.reports.length, 0, "the session was already reported");
    assert.deepEqual(tutor.requests.slice(-2).map(request => request.pathname), [
        "/sessions/ats-2/arguments/compare",
        "/sessions/ats-2/arguments",
    ]);
});

test("a response to the previous revision, still in flight, keeps the old tutor session (#1431)", async () => {
    const tutor = fakeTutor();
    let design = DESIGN;
    const { dispatch } = await registerAdapter({ tutor, sessionDesign: () => design });

    await dispatch("student-response-submitted", revisedResponse(1, "Q1.", 1));
    design = correctedDesign();
    await dispatch("student-response-submitted", revisedResponse(2, "Q1 corrected.", 2));
    // Stored before the correction, dispatched after it.
    const late = await dispatch("student-response-submitted", revisedResponse(3, "Q1, late.", 1));

    assert.equal(late.reports.length, 0, "no new session");
    assert.equal(sessionCreations(tutor.requests).length, 2);
    assert.equal(tutor.requests.at(-1).pathname, "/sessions/ats-1/arguments");
    assert.equal(tutor.requests.at(-1).body.client_context.responseId, 10103);
});

test("phase-ended deletes the tutor sessions of every revision, and those keyed without one (#1431)", async () => {
    const tutor = fakeTutor();
    const { dispatch } = await registerAdapter({ tutor, typologyDocument: null });

    await dispatch("student-response-submitted", revisedResponse(1, "Q1.", 1));
    await dispatch("student-response-submitted", revisedResponse(1, "Q1 corrected.", 2));
    // A job queued before #1431 has no revision.
    await dispatch("student-response-submitted", withoutRevision(response(102, 1, "Q2.")));
    const ended = await dispatch("phase-ended", { sessionId: 5, phaseId: 20 });

    const deletions = tutor.requests.filter(request => request.method === "DELETE");
    assert.deepEqual(deletions.map(request => request.pathname).sort(),
        ["/sessions/ats-1", "/sessions/ats-2", "/sessions/ats-3"]);
    assert.deepEqual(ended.callbacks[0].payload.atsSessions
        .map(entry => [entry.itemInstanceId, entry.itemRevision]),
    [[101, 1], [101, 2], [102, null]]);

    await dispatch("student-response-submitted", revisedResponse(1, "Q1 after the phase.", 2));
    assert.equal(sessionCreations(tutor.requests).length, 4, "a new session after the phase ended");
});

test("a restart's phase-ended keeps the sessions of current instances at every revision (#1431)", async () => {
    const tutor = fakeTutor();
    const { dispatch } = await registerAdapter({
        tutor, typologyDocument: null, currentItemInstanceIds: async () => [201],
    });
    const restarted = itemRevision => ({
        ...restartedResponse(101, 201, 1, `Q1, new run r${itemRevision}.`), itemRevision,
    });
    const oldWithoutRevision = withoutRevision(response(101, 2, "Q1, queued before."));
    const newWithoutRevision = withoutRevision(restartedResponse(101, 201, 2, "Q1."));

    // ats-1 to ats-3: the old instance at revisions 1 and 2, and keyed
    // without one.
    await dispatch("student-response-submitted", revisedResponse(1, "Q1.", 1));
    await dispatch("student-response-submitted", revisedResponse(1, "Q1 corrected.", 2));
    await dispatch("student-response-submitted", oldWithoutRevision);
    // ats-4 to ats-6: the new instance, answered and corrected before the
    // restart's phase-ended ran.
    await dispatch("student-response-submitted", restarted(1));
    await dispatch("student-response-submitted", restarted(2));
    await dispatch("student-response-submitted", newWithoutRevision);
    const ended = await dispatch("phase-ended", RESTART_ENDED);
    const later = await dispatch("student-response-submitted", restarted(2));

    const deletions = tutor.requests.filter(request => request.method === "DELETE");
    assert.deepEqual(deletions.map(request => request.pathname).sort(),
        ["/sessions/ats-1", "/sessions/ats-2", "/sessions/ats-3"]);
    assert.ok(ended.callbacks[0].payload.atsSessions.every(entry => entry.itemInstanceId === 101));
    assert.equal(later.reports.length, 0, "the new instance keeps its session");
    assert.equal(tutor.requests.at(-1).pathname, "/sessions/ats-5/arguments");
});

test("findTutorQuestion: the question unit of an item of a tutor phase, by item key (#1376)", () => {
    assert.deepEqual(atsFeedback.findTutorQuestion(DESIGN, itemKey(2, 2)), {
        id:             itemKey(2, 2),
        phaseKey:       phaseKey(2),
        phaseNumber:    2,
        questionNumber: 2,
        text:           Q2,
        textHash:       sha256Text(Q2),
    });
    assert.equal(atsFeedback.findTutorQuestion(DESIGN, itemKey(1, 1)), null,
        "a phase without the tutor has no tutor question");
    assert.equal(atsFeedback.findTutorQuestion(null, itemKey(2, 1)), null);
    assert.equal(atsFeedback.findTutorQuestion(DESIGN, undefined), null);
});

test("the evaluation's claim type, mode and evidence are recorded with the result, not sent to the student", async () => {
    const tutor = fakeTutor();
    const { dispatch, published } = await registerAdapter({ tutor });

    const { callbacks } = await dispatch("callback-received", {
        requestPayload: {
            sessionId:          5,
            phaseId:            20,
            questionId:         101,
            groupId:            7,
            userId:             1,
            summary:            "Good argument.",
            claimTypeId:        "AF1",
            claimTypeRationale: "Argues for telling his mother.",
            tutorMode:          "enhanced",
            evidenceFactIds:    ["EV1"],
            unsupportedClaims:  [{ statement: "She will be fired.", exclusionId: "EX1" }],
        },
    });

    assert.equal(callbacks[0].status, "completed");
    assert.equal(callbacks[0].payload.claimTypeId, "AF1");
    assert.equal(callbacks[0].payload.claimTypeRationale, "Argues for telling his mother.");
    assert.equal(callbacks[0].payload.tutorMode, "enhanced");
    assert.deepEqual(callbacks[0].payload.evidenceFactIds, ["EV1"]);
    assert.deepEqual(callbacks[0].payload.unsupportedClaims,
        [{ statement: "She will be fired.", exclusionId: "EX1" }]);
    const studentPayload = JSON.stringify(published);
    for (const key of ["claimType", "tutorMode", "evidenceFactIds", "unsupportedClaims"]) {
        assert.equal(studentPayload.includes(key), false, key);
    }

    const withoutType = await dispatch("callback-received", {
        requestPayload: { sessionId: 5, phaseId: 20, questionId: 101, groupId: 7, userId: 1 },
    });
    assert.equal(Object.hasOwn(withoutType.callbacks[0].payload, "claimTypeId"), false);
    assert.equal(Object.hasOwn(withoutType.callbacks[0].payload, "tutorMode"), false);
});

// ─── The phase's requested mode (#870) ───────────────────────────────────────

const BASIC_PHASE = Object.freeze({ evaluation_mode: "basic" });
const ENHANCED_PHASE = Object.freeze({ evaluation_mode: "enhanced" });

test("a phase set to basic opens basic sessions with basic-selected, no context and evaluation_mode", async () => {
    const tutor = fakeTutor();
    const { dispatch } = await registerAdapter({ tutor, registry: modeAwareRegistry() });

    const first = await dispatch("student-response-submitted", response(101, 1, "Q1.", BASIC_PHASE));
    const second = await dispatch("student-response-submitted", response(102, 1, "Q2.", BASIC_PHASE));

    for (const creation of sessionCreations(tutor.requests)) {
        assert.equal(creation.body.evaluation_mode, "basic");
        assert.equal(Object.hasOwn(creation.body, "case_context"), false,
            "a basic phase sends no context, though Q1 has a usable typology");
        assert.equal(Object.hasOwn(creation.body, "claim_typology"), false);
    }
    for (const { reports } of [first, second]) {
        assert.equal(reports[0].tutorMode, "basic");
        assert.equal(reports[0].tutorModeReason, "basic-selected");
        assert.equal(reports[0].requestedMode, "basic");
        assert.equal(reports[0].tutorRequestedMode, "basic", "the tutor reports the requested mode");
        assert.equal(Object.hasOwn(reports[0], "caseContext"), false);
        assert.equal(Object.hasOwn(reports[0], "tutorModeMissing"), false);
    }
});

test("a phase set to enhanced, or without a value, behaves as in #869 and sends evaluation_mode", async () => {
    for (const configuration of [ENHANCED_PHASE, {}, { evaluation_mode: " Enhanced " }]) {
        const tutor = fakeTutor();
        const { dispatch } = await registerAdapter({ tutor, registry: modeAwareRegistry() });

        const first = await dispatch("student-response-submitted", response(101, 1, "Q1.", configuration));
        const second = await dispatch("student-response-submitted", response(102, 1, "Q2.", configuration));

        const [enhanced, basic] = sessionCreations(tutor.requests);
        const name = JSON.stringify(configuration);
        assert.equal(enhanced.body.evaluation_mode, "enhanced", name);
        assert.equal(enhanced.body.case_context.schemaVersion, "tutor-case-context/v1", name);
        assert.equal(basic.body.evaluation_mode, "enhanced", name);
        assert.equal(Object.hasOwn(basic.body, "case_context"), false, name);

        assert.equal(first.reports[0].tutorMode, "enhanced", name);
        assert.equal(first.reports[0].tutorModeReason, null, name);
        assert.equal(first.reports[0].requestedMode, "enhanced", name);
        assert.equal(first.reports[0].caseContext, "used", name);
        assert.equal(second.reports[0].tutorMode, "basic", name);
        assert.equal(second.reports[0].tutorModeReason, "typology-out-of-date", name);
        assert.equal(second.reports[0].requestedMode, "enhanced", name);
        assert.deepEqual(second.reports[0].tutorModeMissing, ["evidenceInventory", "claimTypology"], name);
    }
});

test("a phase set to enhanced keeps every fallback reason of #869", async () => {
    const cases = [
        { options: { inventoryRow: null }, reason: "no-inventory" },
        { options: { inventoryRow: { status: "failed", document: null } }, reason: "inventory-failed" },
        { options: { registry: modeAwareRegistry([TYPOLOGY_ID]) }, reason: "inventory-disabled" },
        { options: { typologyDocument: null }, reason: "no-typology" },
        {
            options: { typologyDocument: { ...TYPOLOGY_DOCUMENT, typologies: [] }, typologyStatus: "failed" },
            reason:  "no-typology",
        },
        { options: { registry: modeAwareRegistry([INVENTORY_ID]) }, reason: "typology-disabled" },
    ];

    for (const { options, reason } of cases) {
        const tutor = fakeTutor();
        const { dispatch } = await registerAdapter({ tutor, registry: modeAwareRegistry(), ...options });

        const { reports } = await dispatch("student-response-submitted", response(101, 1, "Q1.", ENHANCED_PHASE));

        const [creation] = sessionCreations(tutor.requests);
        assert.deepEqual(Object.keys(creation.body).sort(),
            ["case_id", "case_text", "case_title", "evaluation_mode", "locale", "question"], reason);
        assert.equal(creation.body.evaluation_mode, "enhanced", reason);
        assert.equal(reports[0].tutorMode, "basic", reason);
        assert.equal(reports[0].tutorModeReason, reason, reason);
        assert.equal(reports[0].requestedMode, "enhanced", reason);
    }
});

test("a tutor whose descriptor does not declare evaluation_mode is not sent it", async () => {
    const tutor = fakeTutor();
    const { dispatch } = await registerAdapter({ tutor, registry: fakeRegistry() });

    const basic = await dispatch("student-response-submitted", response(101, 1, "Q1.", BASIC_PHASE));
    const enhanced = await dispatch("student-response-submitted", response(102, 1, "Q2.", ENHANCED_PHASE));

    const creations = sessionCreations(tutor.requests);
    assert.ok(creations.every(creation => !Object.hasOwn(creation.body, "evaluation_mode")));
    assert.equal(Object.hasOwn(creations[0].body, "case_context"), false, "basic still sends no context");
    assert.equal(basic.reports[0].tutorModeReason, "basic-selected");
    assert.equal(basic.reports[0].requestedMode, "basic");
    assert.equal(Object.hasOwn(basic.reports[0], "tutorRequestedMode"), false);
    assert.equal(enhanced.reports[0].tutorModeReason, "typology-out-of-date");
    assert.equal(enhanced.reports[0].requestedMode, "enhanced");
});

test("a failure to read the inputs keeps the phase's requested mode", async () => {
    const tutor = fakeTutor();
    const subscribers = new Map();
    await atsFeedback.register({
        subscribe:               (hookName, handler) => subscribers.set(hookName, handler),
        publishStudentResult:    async () => true,
        aiAdditionsClient:       tutor.client,
        atsFeedbackDependencies: {
            loadSessionContext:  async () => ({ designId: 12, design: DESIGN, caseId: 34 }),
            resolveItemText:     async () => "",
            loadTutorModeInputs: async () => { throw new Error("policy unavailable"); },
        },
    });

    const reports = [];
    await quietly(() => subscribers.get("student-response-submitted")(
        response(101, 1, "Q1.", BASIC_PHASE),
        { callback: async () => {}, reportInstantiation: async report => { reports.push(report); } }
    ));

    assert.equal(reports[0].tutorModeReason, "basic-selected");
    assert.equal(reports[0].requestedMode, "basic");
    assert.equal(Object.hasOwn(sessionCreations(tutor.requests)[0].body, "evaluation_mode"), false,
        "the descriptor was not read, so the field is not sent");
});

test("the evaluation's requested mode is recorded with the result", async () => {
    const tutor = fakeTutor();
    const { dispatch } = await registerAdapter({ tutor });

    const { callbacks } = await dispatch("callback-received", {
        requestPayload: {
            sessionId:     5,
            phaseId:       20,
            questionId:    101,
            groupId:       7,
            userId:        1,
            summary:       "Fine.",
            tutorMode:     "basic",
            requestedMode: "basic",
        },
    });

    assert.equal(callbacks[0].payload.tutorMode, "basic");
    assert.equal(callbacks[0].payload.requestedMode, "basic");
});

// ─── The activity's locale (#1133) ──────────────────────────────────────────

test("each tutor session is created with the activity's locale", async () => {
    const cases = [
        { languageCode: "es_CL", locale: "es_CL", reported: "es-CL" },
        { languageCode: "en_US", locale: "en_US", reported: "en-US" },
        // The canonical rule: Spanish is es_CL, anything else en_US.
        { languageCode: "es_AR", locale: "es_CL", reported: "es-CL" },
        { languageCode: "en_GB", locale: "en_US", reported: "en-US" },
        // A design without a language takes the column default.
        { languageCode: null, locale: "es_CL", reported: "es-CL" },
    ];

    for (const { languageCode, locale, reported } of cases) {
        const tutor = fakeTutor();
        const { dispatch } = await registerAdapter({ tutor, typologyDocument: null, languageCode });

        const { reports } = await dispatch("student-response-submitted", response(101, 1, "Q1."));
        await dispatch("student-response-submitted", response(102, 1, "Q2."));

        const creations = sessionCreations(tutor.requests);
        assert.equal(creations.length, 2, String(languageCode));
        assert.ok(creations.every(creation => creation.body.locale === locale),
            String(languageCode));
        assert.equal(reports[0].locale, reported, String(languageCode));
        assert.equal(Object.hasOwn(reports[0], "localeRejection"), false);
    }
});

test("the locale is kept when the tutor rejects the configured settings", async () => {
    const tutor = fakeTutor();
    const rejectingTier = {
        ...tutor.client,
        requestJson: async (pathname, options) => {
            if (pathname === "/sessions" && options.body.llm_tier) {
                tutor.requests.push({ pathname, ...options });
                throw badRequest({
                    error: "Invalid configuration", errors: { llm_tier: "unknown" },
                });
            }
            return tutor.client.requestJson(pathname, options);
        },
    };
    const { dispatch } = await registerAdapter({
        tutor: { ...tutor, client: rejectingTier }, typologyDocument: null, languageCode: "en_US",
    });

    const { result: { reports } } = await quietly(() => dispatch(
        "student-response-submitted", response(101, 1, "Q1.", { llm_tier: "unknown" })
    ));

    const creations = sessionCreations(tutor.requests);
    assert.deepEqual(creations.map(creation => [creation.body.llm_tier, creation.body.locale]),
        [["unknown", "en_US"], [undefined, "en_US"]]);
    assert.equal(reports[0].configurationRejected, true);
    assert.equal(reports[0].locale, "en-US");
});

test("a locale the tutor refuses is dropped, and the session created without it", async () => {
    const tutor = fakeTutor({ rejectLocale: true });
    const { dispatch } = await registerAdapter({ tutor, languageCode: "en_US" });

    const { result: { reports }, warnings } = await quietly(() => dispatch(
        "student-response-submitted", response(101, 1, "Q1.")
    ));

    const creations = sessionCreations(tutor.requests);
    assert.equal(creations.length, 2);
    assert.equal(creations[0].body.locale, "en_US");
    assert.equal(Object.hasOwn(creations[1].body, "locale"), false);
    // The case context and the tier are not what the tutor refused.
    assert.ok(creations[1].body.case_context, "the case context is kept");
    assert.equal(reports[0].tutorMode, "enhanced");
    assert.equal(reports[0].configurationRejected, false);
    assert.deepEqual(reports[0].localeRejection, {
        error:  "Invalid locale",
        errors: { locale: "locale must be one of es-CL, en-US" },
    });
    assert.equal(Object.hasOwn(reports[0], "locale"), false);
    assert.equal(warnings.length, 1);
});
