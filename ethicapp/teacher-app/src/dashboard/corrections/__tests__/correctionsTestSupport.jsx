// What the corrections' tests share (#1534): the dashboard state's fake
// server, API client and socket (src/dashboard/state/__tests__/
// activityFixtures.js) with a design whose phases hold the descriptor's
// items, the corrections API over that client, and the teacher catalogs.
import { render, waitFor } from '@testing-library/react';
import { expect } from 'vitest';
import { I18nContext } from '@ethicapp/shared/i18n/i18nContext.js';
import { createCatalogTranslator } from '@ethicapp/shared/i18n/translator.js';
import { activityDesignView } from '@ethicapp/teacher-helpers/activity-design-view.js';
import { TEACHER_CATALOGS } from '../../../i18n/catalogs.js';
import { createServer, refusal, setupStore } from '../../state/__tests__/activityFixtures.js';
import { LOAD_STATUS } from '../../state/activityStore.js';
import { createCorrectionsApi } from '../correctionsApi.js';

export const SPANISH = Object.freeze({ locale: 'es_CL', t: createCatalogTranslator(TEACHER_CATALOGS, 'es_CL', 'en_US') });
export const ENGLISH = Object.freeze({ locale: 'en_US', t: createCatalogTranslator(TEACHER_CATALOGS, 'en_US', 'en_US') });

/** A semantic differential of the design snapshot. */
export function sd(key, text, extra = {}) {
  return {
    key,
    type: 'semantic-differential',
    definitionSchema: 'semantic-differential/v1',
    definition: {
      q_text: text,
      l_pole: 'Nada',
      r_pole: 'Mucho',
      points: 5,
      just_required: false,
      justification_minimum_length_required: false,
      min_just_length: 0,
      ...extra
    }
  };
}

const RANKABLE = Object.freeze({
  key: 'k91',
  type: 'rankable-list',
  definitionSchema: 'rankable-list/v1',
  definition: { q_text: 'Ordena', elements: [] }
});

/**
 * The fixtures' activity, phase 1 finished, phase 2 in progress and phase 3
 * not started, with a design snapshot whose phases hold the same items as
 * the descriptor's instances (Q80, Q90 and the rankable list, Q95).
 */
export function correctionsServer() {
  const server = createServer();
  const design = {
    schemaVersion: 'ethicapp-design/v2',
    phases: [
      { key: 'p1', mode: 'individual', instructions: 'Lee el caso.', items: [sd('k80', 'Q80')] },
      { key: 'p2', mode: 'team', chat: true, instructions: 'Discutan.', items: [sd('k90', 'Q90'), RANKABLE] },
      { key: 'p3', mode: 'team', chat: true, instructions: 'Concluyan.', items: [sd('k95', 'Q95')] }
    ]
  };
  const sdInstance = (entry) => (entry.itemType === 'semantic-differential'
    ? { ...entry, definition: sd(entry.itemKey, `Q${entry.itemInstanceId}`).definition }
    : entry);
  server.descriptor = {
    ...server.descriptor,
    design,
    phases: server.descriptor.phases.map((phase) => ({ ...phase, items: phase.items.map(sdInstance) }))
  };
  return server;
}

/**
 * A loaded store over `server`, and the corrections API over the same fake
 * client. `sent` lists each correction or restart request as
 * `{ call: 'PATCH /path', body }`; `answer(call, result)` answers it with
 * `result` (a function of the body, which may throw a refusal()).
 */
export async function setupCorrections({ server = correctionsServer() } = {}) {
  const setup = setupStore({ server });
  setup.store.start();
  setup.socket.simulateConnect();
  await waitFor(() => expect(setup.store.getState().status).toBe(LOAD_STATUS.READY));
  const sent = [];
  const answer = (call, result) => {
    setup.client.handlers[call] = (body) => {
      sent.push({ call, body });
      return typeof result === 'function' ? result(body) : result;
    };
  };
  return { ...setup, api: createCorrectionsApi(setup.client), sent, answer };
}

/** The Diseño tab's view of the store's activity (activityDesignView). */
export function designView(store) {
  const { descriptor } = store.getState();
  return activityDesignView(descriptor.design, descriptor);
}

/** A refusal answer: throws the API client's error for `status` and `code`. */
export function refuse(status, code, extra = {}) {
  return () => {
    throw refusal(status, code ? { code, ...extra } : extra);
  };
}

export function renderIn(i18n, ui) {
  return render(<I18nContext.Provider value={i18n}>{ui}</I18nContext.Provider>);
}
