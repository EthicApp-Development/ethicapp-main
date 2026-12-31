// The AI analyses of a case, answered by the test: the Compose stack runs no
// AI Additions, so the case-scoped services of Case Analyst (`EXTERNAL.md`)
// cannot analyse anything there. `routeCaseAnalyses` answers the case view's
// requests with `page.route`, shaped as ethicapp answers them
// (controllers/case-analyses.js, controllers/external-services.js), and
// keeps the analyses as the requests change them, so a page adds, polls and
// removes analyses as it would on a real installation.
//
// The fixtures are written in both UI languages, as the services' manifests
// and adapters give their texts.

const TIMESTAMP = "2026-11-03T14:30:00.000Z";

/** The case-scoped services the fixtures know, by id. */
export const CASE_ANALYSIS_SERVICES = Object.freeze({
    evaluation: {
        id:        "case-analyst-evaluation",
        component: "case-evaluation",
        es_CL:     { label: "Evaluación del caso", tabTitle: "Evaluación del caso" },
        en_US:     { label: "Case evaluation", tabTitle: "Case evaluation" },
    },
    evidenceInventory: {
        id:        "case-analyst-evidence-inventory",
        component: "case-evidence-inventory",
        es_CL:     { label: "Inventario de evidencia", tabTitle: "Inventario de evidencia" },
        en_US:     { label: "Evidence inventory", tabTitle: "Evidence inventory" },
    },
    topicListing: {
        id:        "case-analyst-topic-listing",
        component: "case-topic-listing",
        es_CL:     { label: "Temas del caso", tabTitle: "Temas del caso" },
        en_US:     { label: "Topic listing", tabTitle: "Topic listing" },
    },
    mock: {
        id:        "mock-case-analysis",
        component: "mock-case-analysis",
        es_CL:     { label: "Análisis de prueba", tabTitle: "Análisis de prueba" },
        en_US:     { label: "Mock case analysis", tabTitle: "Mock analysis" },
    },
});

function translations(service) {
    return {
        es_CL: { ...service.es_CL, description: `Descripción de ${service.es_CL.label}.` },
        en_US: { ...service.en_US, description: `Description of ${service.en_US.label}.` },
    };
}

/** A service's tab title in `locale`. */
export function analysisTitle(service, locale) {
    return service[locale].tabTitle;
}

/** A service's label in `locale`, as the "Add analysis" dialog lists it. */
export function analysisLabel(service, locale) {
    return service[locale].label;
}

/** A service as GET /external-services?scope=case lists it. */
export function listedService(service) {
    return {
        id:          service.id,
        description: `${service.en_US.label} (e2e fixture).`,
        hooks:       ["case-created"],
        globalHooks: [],
        scopes:      ["case"],
        ui:          { component: service.component, translations: translations(service) },
        descriptor:  { name: service.en_US.label, usesLlm: true },
        requires:    [],
        usable:      true,
    };
}

// The documents of a ready analysis, by component.

/** A `case-evaluation/v1` document (#844). */
export function caseEvaluationDocument() {
    return {
        synthesis: {
            finalFeedback: {
                summary:         "The case presents a clear dilemma with two defensible positions.",
                recommendations: [{
                    priority:       1,
                    recommendation: "Give the nurse's colleague a voice of her own.",
                    caseEvidence:   ["The colleague says nothing during the meeting."],
                }],
            },
            selectedIssues: [{
                priority:        1,
                issue:           "The decision is resolved too early.",
                selectionReason: "Readers have little room to weigh the options.",
                caseEvidence:    ["She decided at once."],
                recommendation:  "Delay the decision until the last paragraph.",
                supportedBy:     [{ evaluator: "prompt001", criterion: "decision_complexity" }],
            }],
        },
        evaluations: [{
            evaluator: "prompt001",
            results:   [{
                criterion:  "decision_complexity",
                feedback:   "The options are few and one is clearly better.",
                evidence:   ["She decided at once."],
                suggestion: "Add a cost to the better option.",
            }],
        }],
    };
}

/** An `evidence-inventory/v1` document (#652). */
export function evidenceInventoryDocument() {
    return {
        facts: [{
            id:               "EV1",
            group:            "Setting",
            label:            "Hospital ward",
            statement:        "The case takes place in a public hospital ward.",
            sourceQuote:      "in the ward of a public hospital",
            sourceQuoteFound: true,
            countingNote:     "",
        }],
        exclusions: [{
            id:        "EX1",
            label:     "Salary",
            statement: "The nurse's salary.",
            reason:    "The case never mentions it.",
        }],
    };
}

/** A `topic-listing/v1` document (#845). */
export function topicListingDocument() {
    return {
        topics: [
            { id: "T1", topic: "Informed consent", description: "Whether the patient agreed." },
            {
                id:          "T2",
                topic:       "Loyalty to colleagues",
                description: "What the nurse owes the team.",
            },
        ],
    };
}

/** A mock analysis document. */
export function mockAnalysisDocument() {
    return { wordCount: 120, excerpt: "A nurse in a public hospital ward..." };
}

const DOCUMENTS = {
    "case-analyst-evaluation":         caseEvaluationDocument,
    "case-analyst-evidence-inventory": evidenceInventoryDocument,
    "case-analyst-topic-listing":      topicListingDocument,
    "mock-case-analysis":              mockAnalysisDocument,
};

/**
 * An analysis of the case as the stub keeps it: `status` "requested",
 * "processing", "ready" or "failed"; a ready one gets its service's fixture
 * document unless `document` is given.
 */
export function analysis(service, { status = "ready", errorCode = null, document } = {}) {
    const ready = status === "ready";
    return {
        service,
        status,
        errorCode,
        errorMessage: null,
        requestedAt:  TIMESTAMP,
        generatedAt:  ready ? TIMESTAMP : null,
        reviewedAt:   null,
        updatedAt:    TIMESTAMP,
        document:     ready ? (document ?? DOCUMENTS[service.id]?.() ?? {}) : null,
    };
}

function summaryOf(entry) {
    return {
        serviceId:      entry.service.id,
        status:         entry.status,
        stale:          false,
        documentSchema: entry.document ? `${entry.service.component}/v1` : null,
        errorCode:      entry.errorCode,
        errorMessage:   entry.errorMessage,
        requestedAt:    entry.requestedAt,
        generatedAt:    entry.generatedAt,
        reviewedAt:     entry.reviewedAt,
        updatedAt:      entry.updatedAt,
        ui:             {
            component:    entry.service.component,
            translations: translations(entry.service),
        },
        usable: true,
    };
}

function ok(result, status = 200) {
    return { status, json: { status: "ok", result } };
}

/**
 * Answers the listing of the case-scoped services
 * (GET /external-services?scope=case) with `services`, entries of
 * CASE_ANALYSIS_SERVICES: the services the case form and "Add analysis" offer.
 */
export async function routeCaseAnalysisServices(page, services) {
    await page.route(/\/external-services(\?.*)?$/, async route => {
        const url = new URL(route.request().url());
        if (route.request().method() !== "GET" || url.pathname !== "/external-services"
            || !url.searchParams.getAll("scope").includes("case")) {
            await route.fallback();
            return;
        }
        await route.fulfill(ok(services.map(listedService)));
    });
}

/**
 * Answers the analyses requests of case `caseId`, starting from `analyses`
 * (`analysis(...)`), and the case-scoped services listing from `services`
 * (entries of CASE_ANALYSIS_SERVICES). Resolves with the stub:
 * `{ analyses, requests, finish(service, status) }`, where `requests` lists
 * the requests answered (`"POST /cases/1/analyses"`…) and `finish` ends a
 * generation, as the service's callback would, for the page's next poll.
 */
export async function routeCaseAnalyses(page, caseId, { analyses = [], services = [] } = {}) {
    const entries = [...analyses];
    const requests = [];
    const known = new Map(Object.values(CASE_ANALYSIS_SERVICES)
        .map(service => [service.id, service]));

    await routeCaseAnalysisServices(page, services);

    const analysesPath = new RegExp(`/cases/${caseId}/analyses(/[^/?]+)?(/generate)?(\\?.*)?$`);
    await page.route(analysesPath, async route => {
        const request = route.request();
        const method = request.method();
        const path = new URL(request.url()).pathname;
        const [, serviceId = null, generate = null] =
            path.match(new RegExp(`^/cases/${caseId}/analyses(?:/([^/]+))?(/generate)?$`)) ?? [];
        requests.push(`${method} ${path}`);
        const entry = entries.find(candidate => candidate.service.id === serviceId);

        if (!serviceId && method === "GET") {
            await route.fulfill(ok(entries.map(summaryOf)));
        } else if (!serviceId && method === "POST") {
            for (const id of request.postDataJSON()?.serviceIds ?? []) {
                if (!entries.some(candidate => candidate.service.id === id) && known.has(id)) {
                    entries.push(analysis(known.get(id), { status: "requested" }));
                }
            }
            await route.fulfill(ok(entries.map(summaryOf), 202));
        } else if (!entry) {
            await route.fulfill({
                status: 404,
                json:   { status: "err", code: "CASE_ANALYSIS_NOT_FOUND", message: "Not chosen." },
            });
        } else if (generate && method === "POST") {
            Object.assign(entry, {
                status: "requested", errorCode: null, updatedAt: new Date().toISOString(),
            });
            await route.fulfill(ok(summaryOf(entry), 202));
        } else if (method === "GET") {
            await route.fulfill(ok({ ...summaryOf(entry), document: entry.document }));
        } else if (method === "DELETE") {
            entries.splice(entries.indexOf(entry), 1);
            await route.fulfill({ status: 204, body: "" });
        } else {
            await route.fallback();
        }
    });

    return {
        analyses: entries,
        requests,
        finish(service, status = "ready") {
            const entry = entries.find(candidate => candidate.service.id === service.id);
            Object.assign(entry, analysis(service, { status }), {
                updatedAt: new Date().toISOString(),
            });
        },
    };
}
