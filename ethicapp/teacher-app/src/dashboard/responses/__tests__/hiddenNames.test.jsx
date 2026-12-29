// The page's hidden names (#1529): the provider and useHiddenNames(), which
// the side panel, the chat and the Participantes tab read too.
import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { I18nContext } from '@ethicapp/shared/i18n/i18nContext.js';
import { createCatalogTranslator } from '@ethicapp/shared/i18n/translator.js';
import { TEACHER_CATALOGS } from '../../../i18n/catalogs.js';
import { LOAD_STATUS } from '../../state/activityStore.js';
import { usePhaseData } from '../../state/hooks.js';
import { setupStore } from '../../state/__tests__/activityFixtures.js';
import { participantDisplayName, rowsByPseudonym } from '../hiddenNameDisplay.js';
import { HiddenNamesProvider, useHiddenNames } from '../hiddenNames.jsx';

const SPANISH = Object.freeze({ locale: 'es_CL', t: createCatalogTranslator(TEACHER_CATALOGS, 'es_CL', 'en_US') });

function wrapperFor(store) {
  return function Wrapper({ children }) {
    return (
      <I18nContext.Provider value={SPANISH}>
        <HiddenNamesProvider store={store}>{children}</HiddenNamesProvider>
      </I18nContext.Provider>
    );
  };
}

function useNamesAndPhases(store) {
  return {
    names: useHiddenNames(),
    individual: usePhaseData(store, 40),
    team: usePhaseData(store, 41)
  };
}

async function renderNames() {
  const setup = setupStore();
  setup.store.start();
  const hook = renderHook(() => useNamesAndPhases(setup.store), { wrapper: wrapperFor(setup.store) });
  await waitFor(() => expect(setup.store.getState().status).toBe(LOAD_STATUS.READY));
  await waitFor(() => expect(hook.result.current.team).not.toBeNull());
  return { ...setup, ...hook };
}

describe('useHiddenNames', () => {
  it('starts with names shown, and gives the names and rows as they are', async () => {
    const { result, client } = await renderNames();
    const { names, team } = result.current;

    expect(names.namesHidden).toBe(false);
    expect(names.displayName({ id: 1, name: 'Ana' }, team)).toBe('Ana');
    expect(names.displayRows(team)).toBe(team.state);
    expect(client.calls).not.toContain('GET /sessions/10/pseudonyms');
  });

  it('gives letters in a phase with groups and numbers elsewhere while names are hidden', async () => {
    const { result } = await renderNames();

    act(() => result.current.names.setNamesHidden(true));
    await waitFor(() => expect(result.current.names.numbers.size).toBe(2));
    const { names, individual, team } = result.current;

    // A session user, as the chat and the Participantes tab hold them.
    expect(names.displayName({ id: 1, name: 'Ana' }, team)).toBe('Integrante A');
    expect(names.displayName({ id: 2, name: 'Beto' }, team)).toBe('Integrante B');
    expect(names.displayName({ id: 1, name: 'Ana' }, individual)).toBe('Participante 37');
    expect(names.displayName({ id: 2, name: 'Beto' }, null)).toBe('Participante 04');
    // A table row.
    expect(names.displayName(team.state[0], team)).toBe('Integrante A');
    expect(names.displayRows(individual).map((row) => row.userName)).toEqual(['Participante 04', 'Participante 37']);
    expect(names.displayRows(individual)).toBe(names.displayRows(individual));
    // The phase's own rows keep the names.
    expect(individual.state.map((row) => row.userName)).toEqual(['Ana', 'Beto']);
  });

  it('turns off again when the activity changes', () => {
    const first = setupStore();
    const second = setupStore();
    const current = { store: first.store };
    const Wrapper = ({ children }) => (
      <HiddenNamesProvider store={current.store}>{children}</HiddenNamesProvider>
    );
    const { result, rerender } = renderHook(() => useHiddenNames(), { wrapper: Wrapper });

    act(() => result.current.setNamesHidden(true));
    expect(result.current.namesHidden).toBe(true);

    current.store = second.store;
    rerender();
    expect(result.current.namesHidden).toBe(false);
  });

  it('needs a provider', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(() => renderHook(() => useHiddenNames())).toThrow(/HiddenNamesProvider/);
    vi.restoreAllMocks();
  });
});

describe('the hidden name rules', () => {
  const translate = SPANISH.t;
  const numbers = new Map([[1, 37], [2, 4], [3, 12]]);
  const team = {
    descriptor: { mode: 'team' },
    state: [
      { userId: 1, userName: 'Ana', groupId: 7, groupNumber: 1, groupLetter: 'B' },
      { userId: 2, userName: 'Beto', groupId: 7, groupNumber: 1, groupLetter: 'A' },
      { groupStatistics: true, groupId: 7, groupNumber: 1, groupName: 'Grupo 1' },
      { userId: 3, userName: 'Carla', groupId: null, groupNumber: null, groupLetter: null }
    ]
  };

  it('order members by letter within their group, and a participant without a group by number', () => {
    expect(rowsByPseudonym(team, { numbers, translate }).map((row) => row.userName ?? row.groupName))
      .toEqual(['Integrante A', 'Integrante B', 'Grupo 1', 'Participante 12']);
  });

  it('name a participant whose number has not arrived yet as pending', () => {
    expect(participantDisplayName({ id: 9, name: 'Nadia' }, null, { namesHidden: true, numbers, translate }))
      .toBe('Participante …');
  });
});
