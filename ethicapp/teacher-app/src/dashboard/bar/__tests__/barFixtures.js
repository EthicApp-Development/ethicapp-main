// A loaded activity store for the bar's tests (#1527), over the dashboard
// state's fake server, API client and socket (state/__tests__/activityFixtures.js).
import { act, fireEvent } from '@testing-library/react';
import { expect, vi } from 'vitest';
import { LOAD_STATUS } from '../../state/activityStore.js';
import { createServer, setupStore } from '../../state/__tests__/activityFixtures.js';

export const SERVER_NOW = '2026-12-29T10:05:00.000Z';
export const SERVER_NOW_MS = Date.parse(SERVER_NOW);

/**
 * A started store over a server that `change(server)` adjusts first. The
 * activity is named, described and has an access code, as the descriptor
 * gives them.
 */
export async function loadedStore(change = () => {}) {
  const server = createServer();
  server.descriptor = {
    ...server.descriptor,
    name: 'Ética en la práctica',
    description: 'Sección 3',
    code: 'k00211'
  };
  change(server);
  const setup = setupStore({ server, now: () => SERVER_NOW_MS });
  setup.stop = setup.store.start();
  setup.socket.simulateConnect();
  await vi.waitFor(() => expect(setup.store.getState().status).toBe(LOAD_STATUS.READY));
  return setup;
}

/** Holds `button` with the keyboard for 2.5 s, on fake timers. */
export function holdWithKeyboard(button, ms = 2500) {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  try {
    fireEvent.keyDown(button, { key: 'Enter' });
    act(() => {
      vi.advanceTimersByTime(ms);
    });
    fireEvent.keyUp(button, { key: 'Enter' });
  } finally {
    vi.useRealTimers();
  }
}
