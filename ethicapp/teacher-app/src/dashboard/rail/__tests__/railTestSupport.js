// A page around the rail for its tests (#1528): the activity store over the
// state tests' fake server and socket (../../state/__tests__/
// activityFixtures.js), the page's selection (useSelectedPhase), the
// teacher catalogs in a chosen locale, the rail's API over the same fake
// client, and a router with the app's basename for the rail's links.
import { Fragment, createElement as h } from 'react';
import { render, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { expect, vi } from 'vitest';
import TeacherI18nProvider from '../../../i18n/TeacherI18nProvider.jsx';
import { createFakeSocket } from '../../../realtime/__tests__/fakeSocket.js';
import { TeacherRealtimeContext } from '../../../realtime/TeacherRealtimeContext.js';
import { createTeacherRealtime } from '../../../realtime/teacherRealtime.js';
import { LOAD_STATUS } from '../../state/activityStore.js';
import { useActivitySnapshot, useActivityStore, useSelectedPhase } from '../../state/hooks.js';
import {
  SESSION_ID,
  createFakeApiClient,
  createServer
} from '../../state/__tests__/activityFixtures.js';
import DashboardRail from '../DashboardRail.jsx';
import PhasePills from '../PhasePills.jsx';
import { createRailApi } from '../railApi.js';

export { SESSION_ID };

function RailPage({ client, railApi, layout, railFolded, pills, showRail }) {
  const store = useActivityStore(SESSION_ID, { api: client });
  const state = useActivitySnapshot(store);
  const { selectedPhaseId, selectPhase } = useSelectedPhase(store);
  const props = { store, selectedPhaseId, onSelectPhase: selectPhase };

  return h(
    Fragment,
    null,
    h('output', { 'data-testid': 'load-status' }, state.status),
    h('output', { 'data-testid': 'selected-phase' }, selectedPhaseId ?? '-'),
    pills && h(PhasePills, props),
    showRail && h(DashboardRail, { ...props, api: railApi, layout, railFolded })
  );
}

/**
 * Renders the rail on a fake activity. `server` and `client` can be changed
 * before the render (`server.descriptor`, `client.handlers`); `rerender`
 * takes new page options and keeps the store.
 */
export async function renderRail({
  server = createServer(),
  locale = 'en_US',
  layout = 'wide',
  railFolded = false,
  pills = false,
  showRail = true,
  prepare
} = {}) {
  const client = createFakeApiClient(server);
  client.handlers[`GET /activities/${SESSION_ID}/launch-notice`] = () => ({ servicesNotRunning: [] });
  client.handlers[`GET /designs/${server.descriptor.designId}/case`] = () => ({ status: 'ok', result: null });
  prepare?.({ server, client });
  const socket = createFakeSocket();
  const realtime = createTeacherRealtime({
    connect: () => socket,
    checkSession: async () => ({}),
    logger: { warn: vi.fn(), error: vi.fn() }
  });
  const railApi = createRailApi(client);
  let options = { layout, railFolded, pills, showRail };
  const page = () => h(
    TeacherRealtimeContext.Provider,
    { value: realtime },
    h(
      TeacherI18nProvider,
      { loadProfileLocale: async () => null, initialLocale: () => locale },
      h(
        MemoryRouter,
        { basename: '/teacher', initialEntries: [`/teacher/activities/${SESSION_ID}`] },
        h(RailPage, { client, railApi, ...options })
      )
    )
  );

  const view = render(page());
  await waitFor(() => expect(view.getByTestId('load-status')).toHaveTextContent(LOAD_STATUS.READY));

  return {
    ...view,
    server,
    client,
    socket,
    rerender(next) {
      options = { ...options, ...next };
      view.rerender(page());
    }
  };
}

/** The server's design, with `phases` changed as `change(phases)` gives. */
export function withDesignPhases(server, change) {
  const design = server.descriptor.design;
  server.descriptor = {
    ...server.descriptor,
    design: { ...design, phases: change(design.phases.map((phase) => ({ ...phase }))) }
  };
}
