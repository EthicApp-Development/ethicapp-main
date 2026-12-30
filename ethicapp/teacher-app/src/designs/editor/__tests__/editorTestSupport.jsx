// What the design editor's tests share (#1555): a design, a fake designs
// API that answers it, a loaded store, and the editor rendered over it.
import { StrictMode } from 'react';
import { render, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { expect, vi } from 'vitest';
import { I18nContext } from '@ethicapp/shared/i18n/i18nContext.js';
import { createCatalogTranslator } from '@ethicapp/shared/i18n/translator.js';
import { newDesignDocument, newPhase } from '@ethicapp/common/design-templates/design-v2.template.js';
import { newSemanticDifferentialItem } from '@ethicapp/common/design-templates/sd.template.js';
import { TEACHER_CATALOGS } from '../../../i18n/catalogs.js';
import { createDesignEditorStore, EDITOR_STATUS } from '../editorStore.js';
import { PhaseServicesContext } from '../phase/phaseServices.js';
import { quietPhaseServices } from '../phase/__tests__/phaseTestSupport.js';
import EditorHarness from './EditorHarness.jsx';

export const DESIGN_ID = 41;

export const ENGLISH = Object.freeze({ locale: 'en_US', t: createCatalogTranslator(TEACHER_CATALOGS, 'en_US', 'en_US') });
export const SPANISH = Object.freeze({ locale: 'es_CL', t: createCatalogTranslator(TEACHER_CATALOGS, 'es_CL', 'en_US') });

export function sdItem(text) {
  return newSemanticDifferentialItem({ q_text: text });
}

/**
 * Three phases, with keys the tests name:
 * - p1, individual, 10 min: q1, q2;
 * - p2, team of 3, random groups, an AI service whose agents receive q3,
 *   shows p1: q3;
 * - p3, team keeping p2's groups, shows p1 and p2: q4.
 */
export function sampleDesign() {
  const q1 = sdItem('Should Ana report her colleague?');
  const q2 = sdItem('How serious is the mistake?');
  const q3 = sdItem('Did your view change?');
  const q4 = sdItem('What would you do now?');
  const p1 = { ...newPhase({ items: [q1, q2] }), instructions: 'Read the case.', durationMinutes: 10 };
  const p2 = {
    ...newPhase({ items: [q3] }),
    mode: 'team',
    grouping_algorithm: 'random',
    instructions: 'Discuss.',
    prevPhasesResponse: [p1.key],
    externalServices: { enabledServiceIds: ['polyadic'], configurations: { polyadic: {} }, contextItemKeys: [q3.key] }
  };
  const p3 = {
    ...newPhase({ items: [q4] }),
    mode: 'team',
    grouping_algorithm: 'preserve',
    instructions: 'Conclude.',
    prevPhasesResponse: [p1.key, p2.key]
  };
  return {
    document: newDesignDocument('Reporting a colleague', [p1, p2, p3]),
    keys: { p1: p1.key, p2: p2.key, p3: p3.key, q1: q1.key, q2: q2.key, q3: q3.key, q4: q4.key }
  };
}

export const LANGUAGES = Object.freeze([
  { code: 'es_CL', name: 'Spanish', native_name: 'Español' },
  { code: 'en_US', name: 'English', native_name: 'English' }
]);

export const CASE = Object.freeze({ id: 7, title: 'El caso de Sebastián', authorFirstname: 'Ana', authorLastname: 'Soto' });

/** The design as GET /designs/:id answers it, with its tags. */
export function designEntry(document, extra = {}) {
  return {
    id: DESIGN_ID,
    design: document,
    caseId: CASE.id,
    languageCode: 'es_CL',
    visibility: 'private',
    userOwned: true,
    inUse: false,
    complete: true,
    completenessErrors: [],
    available: true,
    contentRevision: 3,
    tags: [{ id: 5, label: 'honestidad' }],
    ...extra
  };
}

/** A designs API answering `entry` (or rejecting with `error`). */
export function fakeDesignsApi({ entry, error = null, designCase = CASE } = {}) {
  return {
    getWithTags: vi.fn(async () => {
      if (error) {
        throw error;
      }
      return entry;
    }),
    designCase: vi.fn(async () => designCase),
    languages: vi.fn(async () => LANGUAGES)
  };
}

/** A store loaded with the sample design, or with `entry`. */
export async function loadedStore({ entry } = {}) {
  const sample = sampleDesign();
  const api = fakeDesignsApi({ entry: entry ?? designEntry(sample.document) });
  const store = createDesignEditorStore({ designId: DESIGN_ID, api });
  await store.load();
  expect(store.getState().status).toBe(EDITOR_STATUS.READY);
  return { store, api, keys: sample.keys };
}

/**
 * The editor over a loaded store, inside a router, in English unless `i18n`
 * says. `phaseServices`: what the phase's settings read (phase/phaseServices.js),
 * no AI service and no case input unless it says.
 */
export async function renderEditor({
  entry, slots, apis, i18n = ENGLISH, phaseServices = quietPhaseServices(), strict = false
} = {}) {
  const loaded = await loadedStore({ entry });
  const editor = (
    <I18nContext.Provider value={i18n}>
      <PhaseServicesContext.Provider value={phaseServices}>
        <MemoryRouter initialEntries={[`/designs/${DESIGN_ID}/edit`]}>
          <EditorHarness store={loaded.store} slots={slots} apis={apis} />
        </MemoryRouter>
      </PhaseServicesContext.Provider>
    </I18nContext.Provider>
  );
  // `strict`: in StrictMode, as the teacher app's development server runs.
  const view = render(strict ? <StrictMode>{editor}</StrictMode> : editor);
  await waitFor(() => expect(view.container.querySelector('.design-editor')).not.toBeNull());
  return { ...view, ...loaded };
}

/** The phase keys of the store's document, in order. */
export function phaseKeys(store) {
  return store.getState().document.phases.map((phase) => phase.key);
}

/** The item keys of a phase of the store's document, in order. */
export function itemKeys(store, phaseKey) {
  return store.getState().document.phases.find((phase) => phase.key === phaseKey).items.map((item) => item.key);
}

/** A DataTransfer for simulated drags. */
export function dataTransfer() {
  const data = new Map();
  return {
    effectAllowed: 'all',
    dropEffect: 'none',
    setData: (type, value) => data.set(type, value),
    getData: (type) => data.get(type) ?? '',
    setDragImage: vi.fn()
  };
}
