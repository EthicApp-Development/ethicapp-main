// What the item views' tests share (#1532): the dashboard state's fake
// server and socket (src/dashboard/state/__tests__/activityFixtures.js) with
// semantic differential items, the teacher catalogs, a fake ResizeObserver
// and a fake localStorage.
import { render, screen, waitFor, within } from '@testing-library/react';
import { expect, vi } from 'vitest';
import { I18nContext } from '@ethicapp/shared/i18n/i18nContext.js';
import { createCatalogTranslator } from '@ethicapp/shared/i18n/translator.js';
import { TEACHER_CATALOGS } from '../../../i18n/catalogs.js';
import { createServer, item, response, setupStore } from '../../state/__tests__/activityFixtures.js';
import { LOAD_STATUS } from '../../state/activityStore.js';
import { HiddenNamesProvider } from '../../responses/hiddenNames.jsx';
import { createFakeStorage } from '../../responses/__tests__/fakeStorage.js';
import ResponsesView from '../../responses/table/ResponsesView.jsx';

export const SPANISH = Object.freeze({ locale: 'es_CL', t: createCatalogTranslator(TEACHER_CATALOGS, 'es_CL', 'en_US') });
export const ENGLISH = Object.freeze({ locale: 'en_US', t: createCatalogTranslator(TEACHER_CATALOGS, 'en_US', 'en_US') });

// A semantic differential item of 5 points with its poles.
function sdItem(itemInstanceId, position, { justify = false } = {}) {
  const base = item(itemInstanceId, position);
  return {
    ...base,
    definition: { q_text: `Pregunta ${itemInstanceId}`, points: 5, just_required: justify, l_pole: 'Nada', r_pole: 'Mucho' }
  };
}

/**
 * The fixtures' activity with four participants and two semantic
 * differentials in the individual phase (40): Ana 2 with a justification,
 * Beto 2, Carla 4 under I1 (item 80); Ana 5 under I2 (item 81). The team
 * phase (41) has a rankable list and a semantic differential (item 90), and
 * two groups: Ana and Beto (4 and 2), Carla and Dani (1 and 5).
 */
export function itemsServer() {
  const server = createServer();
  server.users = [...server.users, { id: 3, name: 'Carla', role: 'A' }, { id: 4, name: 'Dani', role: 'A' }];
  const [phase1, phase2] = server.descriptor.phases;
  server.descriptor = {
    ...server.descriptor,
    phases: [
      { ...phase1, items: [sdItem(80, 0, { justify: true }), sdItem(81, 1)] },
      { ...phase2, items: [phase2.items[0], sdItem(90, 0)] }
    ]
  };
  server.responses = [
    { phaseId: 40, phaseNumber: 1, responses: [response(80, 1, 2, 'Porque'), response(80, 2, 2), response(80, 3, 4), response(81, 1, 5)] },
    {
      phaseId: 41,
      phaseNumber: 2,
      responses: [
        response(90, 1, 4), response(90, 2, 2), response(90, 3, 1), response(90, 4, 5),
        { ...response(91, 1, null), body: { order: ['a', 'b'] } }
      ]
    }
  ];
  server.groups[41] = [
    { id: 7, number: 1, participants: [1, 2], members: [{ id: 1, anon_mask: 'A' }, { id: 2, anon_mask: 'B' }] },
    { id: 9, number: 2, participants: [3, 4], members: [{ id: 3, anon_mask: 'A' }, { id: 4, anon_mask: 'B' }] }
  ];
  return server;
}

/**
 * A ResizeObserver whose observed elements change size when a test says
 * so: `FakeResizeObserver.resize(width)` reports `width` to every observer.
 */
export function installFakeResizeObserver() {
  const observers = new Set();

  class FakeResizeObserver {
    constructor(callback) {
      this.callback = callback;
      this.elements = new Set();
    }

    observe(element) {
      this.elements.add(element);
      observers.add(this);
    }

    disconnect() {
      observers.delete(this);
    }
  }

  vi.stubGlobal('ResizeObserver', FakeResizeObserver);
  return {
    resize(width) {
      for (const observer of [...observers]) {
        observer.callback([...observer.elements].map((target) => ({ target, contentRect: { width } })), observer);
      }
    }
  };
}

/** Installs a fake localStorage holding `entries`, and returns it. */
export function installStorage(entries = {}) {
  const storage = createFakeStorage(entries);
  vi.stubGlobal('localStorage', storage);
  return storage;
}

/**
 * Renders the Respuestas tab of the phase `phaseId` over the fake server,
 * once the store is ready.
 */
export async function renderResponses({ phaseId, server = itemsServer(), i18n = SPANISH, ...props } = {}) {
  const current = setupStore({ server });
  current.store.start();
  const view = render(
    <I18nContext.Provider value={i18n}>
      <HiddenNamesProvider store={current.store}>
        <ResponsesView store={current.store} phaseId={phaseId} {...props} />
      </HiddenNamesProvider>
    </I18nContext.Provider>
  );
  await waitFor(() => expect(current.store.getState().status).toBe(LOAD_STATUS.READY));
  await screen.findByRole('heading', { level: 3 });
  return { ...current, ...view };
}

/** The panel of the item whose short code is `code` ("I1"). */
export function panel(code) {
  const heading = screen.getAllByRole('heading', { level: 4 }).find((candidate) => candidate.textContent.startsWith(code));
  if (!heading) {
    throw new Error(`No panel ${code}`);
  }
  return heading.closest('section');
}

/** The counts on a Distribución's bars, by value. */
export function barCounts(section) {
  return Object.fromEntries(within(section).getAllByRole('button', { name: /^(Valor|Value) \d/ })
    .map((bar) => [bar.querySelector('.item-sd-bar-value').textContent, bar.querySelector('.item-sd-bar-count').textContent]));
}
