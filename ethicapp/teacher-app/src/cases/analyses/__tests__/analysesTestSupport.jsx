// Fakes, fixtures and rendering for the analysis tabs' tests (#1605): the
// case analyses API as a fake server that keeps the case's analyses as the
// requests change them (as e2e/teacher/support/case-analyses.js does on the
// stack), the case-scoped services, and the components in either language.
import { act, render } from '@testing-library/react';
import { vi } from 'vitest';
import { I18nContext } from '@ethicapp/shared/i18n/i18nContext.js';
import { createCatalogTranslator } from '@ethicapp/shared/i18n/translator.js';
import { ApiError } from '../../../api/apiError.js';
import { TEACHER_CATALOGS } from '../../../i18n/catalogs.js';

export const SPANISH = Object.freeze({ locale: 'es_CL', t: createCatalogTranslator(TEACHER_CATALOGS, 'es_CL', 'en_US') });
export const ENGLISH = Object.freeze({ locale: 'en_US', t: createCatalogTranslator(TEACHER_CATALOGS, 'en_US', 'en_US') });

export const TIMESTAMP = '2026-11-03T14:30:00.000Z';

/** The case-scoped services the fixtures know, by id. */
export const SERVICES = Object.freeze({
  evaluation: {
    id: 'case-analyst-evaluation',
    component: 'case-evaluation',
    es_CL: { label: 'Evaluación del caso', tabTitle: 'Evaluación del caso' },
    en_US: { label: 'Case evaluation', tabTitle: 'Case evaluation' }
  },
  evidenceInventory: {
    id: 'case-analyst-evidence-inventory',
    component: 'case-evidence-inventory',
    es_CL: { label: 'Inventario de evidencia', tabTitle: 'Inventario de evidencia' },
    en_US: { label: 'Evidence inventory', tabTitle: 'Evidence inventory' }
  },
  topicListing: {
    id: 'case-analyst-topic-listing',
    component: 'case-topic-listing',
    es_CL: { label: 'Temas del caso', tabTitle: 'Temas del caso' },
    en_US: { label: 'Topic listing', tabTitle: 'Topic listing' }
  },
  mock: {
    id: 'mock-case-analysis',
    component: 'mock-case-analysis',
    es_CL: { label: 'Análisis de prueba', tabTitle: 'Análisis de prueba' },
    en_US: { label: 'Mock case analysis', tabTitle: 'Mock analysis' }
  },
  unknown: {
    id: 'other-case-service',
    component: 'other-case-view',
    es_CL: { label: 'Otro servicio', tabTitle: 'Otro servicio' },
    en_US: { label: 'Other service', tabTitle: 'Other service' }
  }
});

function translations(service) {
  return {
    es_CL: { ...service.es_CL, description: `Descripción de ${service.es_CL.label}.` },
    en_US: { ...service.en_US, description: `Description of ${service.en_US.label}.` }
  };
}

/** A service as GET /external-services?scope=case lists it. */
export function listedService(service, { usesLlm = true } = {}) {
  return {
    id: service.id,
    scopes: ['case'],
    ui: { component: service.component, translations: translations(service) },
    descriptor: { name: service.en_US.label, usesLlm },
    usable: true
  };
}

export function caseEvaluationDocument() {
  return {
    synthesis: {
      finalFeedback: {
        summary: 'The case presents a clear dilemma with two defensible positions.',
        recommendations: [
          { priority: 2, recommendation: 'Shorten the opening.', caseEvidence: [] },
          {
            priority: 1,
            recommendation: 'Give the nurse\'s colleague a voice of her own.',
            caseEvidence: ['The colleague says nothing during the meeting.']
          }
        ]
      },
      selectedIssues: [{
        priority: 1,
        issue: 'The decision is resolved too early.',
        selectionReason: 'Readers have little room to weigh the options.',
        caseEvidence: ['She decided at once.'],
        recommendation: 'Delay the decision until the last paragraph.',
        supportedBy: [
          { evaluator: 'prompt001', criterion: 'decision_complexity' },
          { evaluator: 'prompt002', criterion: 'new_criterion' }
        ]
      }]
    },
    evaluations: [{
      evaluator: 'prompt001',
      results: [{
        criterion: 'decision_complexity',
        feedback: 'The options are few and one is clearly better.',
        evidence: ['She decided at once.'],
        suggestion: 'Add a cost to the better option.'
      }]
    }]
  };
}

export function evidenceInventoryDocument() {
  return {
    schemaVersion: 'evidence-inventory/v1',
    facts: [
      {
        id: 'EV1',
        group: 'Setting',
        label: 'Hospital ward',
        statement: 'The case takes place in a public hospital ward.',
        sourceQuote: 'in the ward of a public hospital',
        sourceQuoteFound: true,
        countingNote: ''
      },
      {
        id: 'EV2',
        group: 'People',
        label: 'Nurse',
        statement: 'A nurse sees the mistake.',
        sourceQuote: 'the nurse noticed',
        sourceQuoteFound: false,
        countingNote: 'One nurse.'
      }
    ],
    exclusions: [{ id: 'EX1', label: 'Salary', statement: 'The nurse\'s salary.', reason: 'The case never mentions it.' }]
  };
}

export function topicListingDocument() {
  return {
    schemaVersion: 'topic-listing/v1',
    language: 'en',
    topics: [
      { id: 'T1', topic: 'Informed consent', description: 'Whether the patient agreed.' },
      { id: 'T2', topic: 'Loyalty to colleagues', description: 'What the nurse owes the team.' }
    ]
  };
}

export function mockAnalysisDocument() {
  return { wordCount: 120, characterCount: 640, excerpt: 'A nurse in a public hospital ward...' };
}

const DOCUMENTS = {
  [SERVICES.evaluation.id]: caseEvaluationDocument,
  [SERVICES.evidenceInventory.id]: evidenceInventoryDocument,
  [SERVICES.topicListing.id]: topicListingDocument,
  [SERVICES.mock.id]: mockAnalysisDocument,
  [SERVICES.unknown.id]: () => ({ score: 3, notes: { length: 'short' } })
};

/**
 * An analysis as the fake server keeps it: `status` "requested",
 * "processing", "ready" or "failed"; a ready one gets its service's
 * document unless `document` is given.
 */
export function analysis(service, { status = 'ready', document, ...fields } = {}) {
  const ready = status === 'ready';
  return {
    service,
    status,
    stale: false,
    errorCode: null,
    errorMessage: null,
    requestedAt: TIMESTAMP,
    generatedAt: ready ? TIMESTAMP : null,
    reviewedAt: null,
    updatedAt: TIMESTAMP,
    usable: true,
    document: ready ? (document ?? DOCUMENTS[service.id]?.() ?? {}) : (document ?? null),
    ...fields
  };
}

/** An analysis as GET /cases/:id/analyses lists it. */
export function summaryOf(entry) {
  const { service, ...fields } = entry;
  delete fields.document;
  return {
    serviceId: service.id,
    ...fields,
    ui: { component: service.component, translations: translations(service) },
    documentSchema: entry.document ? `${service.component}/v1` : null
  };
}

/** An analysis as GET /cases/:id/analyses/:serviceId answers it. */
export function detailOf(entry) {
  return { ...withoutListFields(summaryOf(entry)), document: entry.document };
}

// The single-analysis endpoints answer no `ui` and no `usable`.
function withoutListFields(summary) {
  const reduced = { ...summary };
  delete reduced.ui;
  delete reduced.usable;
  return reduced;
}

/** A refusal of the API client. */
export function refusal(status, code = null, body = null) {
  return new ApiError({ kind: 'application', status, code, body: body ?? { status: 'err', code } });
}

/**
 * The case analyses API over a fake server holding `analyses`. Every method
 * is a spy; tests replace one answer with `mockImplementationOnce`. `finish`
 * ends a generation, as the service's callback would, for the next poll.
 */
export function fakeCaseAnalysesApi(analyses = []) {
  const entries = [...analyses];
  const known = new Map(Object.values(SERVICES).map((service) => [service.id, service]));
  const find = (serviceId) => entries.find((entry) => entry.service.id === serviceId);
  let clock = 0;
  const touch = () => new Date(Date.parse(TIMESTAMP) + (clock += 60_000)).toISOString();

  return {
    entries,
    list: vi.fn(async () => entries.map(summaryOf)),
    add: vi.fn(async (_caseId, serviceIds) => {
      for (const id of serviceIds) {
        if (!find(id) && known.has(id)) {
          entries.push(analysis(known.get(id), { status: 'requested' }));
        }
      }
      return entries.map(summaryOf);
    }),
    get: vi.fn(async (_caseId, serviceId) => {
      const entry = find(serviceId);
      if (!entry) {
        throw refusal(404, 'CASE_ANALYSIS_NOT_FOUND');
      }
      return detailOf(entry);
    }),
    generate: vi.fn(async (_caseId, serviceId) => {
      const entry = find(serviceId);
      Object.assign(entry, { status: 'requested', errorCode: null, updatedAt: touch() });
      return { outcome: 'accepted', analysis: withoutListFields(summaryOf(entry)) };
    }),
    remove: vi.fn(async (_caseId, serviceId) => {
      const entry = find(serviceId);
      if (entry) {
        entries.splice(entries.indexOf(entry), 1);
      }
    }),
    save: vi.fn(async (_caseId, serviceId, document) => {
      const entry = find(serviceId);
      Object.assign(entry, { document, reviewedAt: touch(), updatedAt: touch() });
      return detailOf(entry);
    }),
    finish(service, status = 'ready') {
      const entry = find(service.id);
      Object.assign(entry, analysis(service, { status }), { updatedAt: touch() });
    }
  };
}

/** The external services API, listing `services` (entries of SERVICES). */
export function fakeExternalServicesApi(services = []) {
  return { catalog: vi.fn(async () => services.map((service) => listedService(service))) };
}

/** A promise with its resolve and reject, to answer a request later. */
export function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

export const quietLogger = Object.freeze({ error: vi.fn(), warn: vi.fn() });

/** Renders `ui` in `language` (SPANISH by default). */
export function renderIn(ui, language = SPANISH) {
  const wrapper = ({ children }) => <I18nContext.Provider value={language}>{children}</I18nContext.Provider>;
  return render(ui, { wrapper });
}

/** Lets pending promises and timers due within `ms` run, under fake timers. */
export async function advance(ms = 0) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}
