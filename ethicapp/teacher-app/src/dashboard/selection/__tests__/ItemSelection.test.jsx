// The selection from the item panels to the table (#1533): the marks, the
// toolbar's chip, the table's highlight and "Mostrar solo estos", over the
// dashboard state's fake server and socket and the item views' fixtures:
// in phase 40, I1 has Ana 2, Beto 2 and Carla 4 (Dani has not answered);
// phase 41 has groups 1 (Ana, Beto) and 2 (Carla, Dani).
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nContext } from '@ethicapp/shared/i18n/i18nContext.js';
import { LOAD_STATUS } from '../../state/activityStore.js';
import { response, setupStore } from '../../state/__tests__/activityFixtures.js';
import { HiddenNamesProvider } from '../../responses/hiddenNames.jsx';
import ResponsesView from '../../responses/table/ResponsesView.jsx';
import { RESULTS_VIEW_STORAGE_KEY, RESULTS_VIEWS } from '../../responses/table/useResultsView.js';
import {
  ENGLISH,
  SPANISH,
  installFakeResizeObserver,
  installStorage,
  itemsServer,
  panel
} from '../../itemViews/__tests__/itemViewsTestSupport.jsx';

beforeEach(() => {
  // The teacher last chose Por ítem.
  installStorage({ [RESULTS_VIEW_STORAGE_KEY]: RESULTS_VIEWS.ITEMS });
  installFakeResizeObserver();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

async function renderSelection({ phaseId, server = itemsServer(), i18n = SPANISH } = {}) {
  const setup = setupStore({ server });
  setup.store.start();
  const tree = (id, language = i18n) => (
    <I18nContext.Provider value={language}>
      <HiddenNamesProvider store={setup.store}>
        <ResponsesView store={setup.store} phaseId={id} />
      </HiddenNamesProvider>
    </I18nContext.Provider>
  );
  const view = render(tree(phaseId));
  await waitFor(() => expect(setup.store.getState().status).toBe(LOAD_STATUS.READY));
  await screen.findByRole('region', { name: i18n === ENGLISH ? 'Responses by item' : 'Respuestas por ítem' });
  return {
    ...setup,
    ...view,
    showPhase: (id) => view.rerender(tree(id)),
    showLanguage: (language) => view.rerender(tree(phaseId, language))
  };
}

const bar = (name) => within(panel('I1')).getByRole('button', { name });
const chip = () => screen.queryByRole('group', { name: 'Participantes seleccionados' });
const chipText = () => chip().querySelector('.responses-selection-text').textContent;
const showOnly = () => screen.getByRole('button', { name: 'Mostrar solo estos' });

function byParticipant() {
  fireEvent.click(screen.getByRole('button', { name: 'Por participante' }));
}

function byItem() {
  fireEvent.click(screen.getByRole('button', { name: 'Por ítem' }));
}

function byGroup() {
  fireEvent.click(within(panel('I1')).getByRole('button', { name: 'Por grupo' }));
}

// The first cell of each body row of the table.
function rowNames() {
  const [, body] = screen.getAllByRole('rowgroup');
  return within(body).getAllByRole('row').map((row) => within(row).getAllByRole('cell')[0].textContent);
}

function highlightedNames() {
  return [...document.querySelectorAll('tr.responses-row-highlighted')].map((row) => row.cells[0].textContent);
}

describe('selecting a mark', () => {
  it('names the selection in the chip and highlights its participants in Por participante', async () => {
    await renderSelection({ phaseId: 40 });

    fireEvent.click(bar('Valor 2: 2 participantes'));

    expect(bar('Valor 2: 2 participantes')).toHaveAttribute('aria-pressed', 'true');
    expect(chipText()).toBe('I1 · 2 · 22 participantes');
    expect(within(chip()).getByRole('button', { name: 'Quitar la selección' })).toBeInTheDocument();
    // The filter belongs to the table.
    expect(screen.queryByRole('button', { name: 'Mostrar solo estos' })).not.toBeInTheDocument();

    byParticipant();

    expect(highlightedNames()).toEqual(['Ana', 'Beto']);
    expect(screen.getByRole('cell', { name: 'Ana' }).closest('tr')).toHaveAttribute('data-highlighted', 'true');
    expect(chipText()).toBe('I1 · 2 · 22 participantes');
    expect(showOnly()).toHaveAttribute('aria-pressed', 'false');
    expect(rowNames()).toEqual(['Ana', 'Beto', 'Carla', 'Dani']);

    // It survives the way back.
    byItem();
    expect(bar('Valor 2: 2 participantes')).toHaveAttribute('aria-pressed', 'true');
  });

  it('replaces the selection with another mark, and clears it on the same mark', async () => {
    await renderSelection({ phaseId: 40 });

    fireEvent.click(bar('Valor 2: 2 participantes'));
    fireEvent.click(bar('Valor 4: 1 participantes'));

    expect(bar('Valor 2: 2 participantes')).toHaveAttribute('aria-pressed', 'false');
    expect(bar('Valor 4: 1 participantes')).toHaveAttribute('aria-pressed', 'true');
    expect(chipText()).toBe('I1 · 4 · 11 participante');

    fireEvent.click(bar('Valor 4: 1 participantes'));

    expect(bar('Valor 4: 1 participantes')).toHaveAttribute('aria-pressed', 'false');
    expect(chip()).toBeNull();
  });

  it('selects a group\'s members in Por grupo', async () => {
    await renderSelection({ phaseId: 41 });
    byGroup();

    fireEvent.click(within(panel('I1')).getByRole('button', { name: 'Grupo 2' }));

    expect(within(panel('I1')).getByRole('button', { name: 'Grupo 2' })).toHaveAttribute('aria-pressed', 'true');
    expect(chipText()).toBe('I1 · Grupo 2 · 22 participantes');
    byParticipant();
    expect(highlightedNames()).toEqual(['Carla', 'Dani']);
  });

  it('clears the selection with ✕', async () => {
    await renderSelection({ phaseId: 40 });
    fireEvent.click(bar('Valor 2: 2 participantes'));
    byParticipant();

    fireEvent.click(screen.getByRole('button', { name: 'Quitar la selección' }));

    expect(chip()).toBeNull();
    expect(highlightedNames()).toEqual([]);
    byItem();
    expect(bar('Valor 2: 2 participantes')).toHaveAttribute('aria-pressed', 'false');
  });
});

describe('clearing the selection with the phase', () => {
  it('clears it when the next phase starts', async () => {
    const { server, socket, notices } = await renderSelection({ phaseId: 41 });
    byGroup();
    fireEvent.click(within(panel('I1')).getByRole('button', { name: 'Grupo 1' }));
    expect(chip()).not.toBeNull();

    server.startPhase3();
    act(() => socket.serverEmit('onPhaseTransition', { sessionId: 10, phaseId: 42, phaseNumber: 3, reason: 'teacher' }));

    await waitFor(() => expect(notices).toContainEqual(expect.objectContaining({ phaseId: 42, reason: 'teacher' })));
    expect(chip()).toBeNull();
    expect(within(panel('I1')).getByRole('button', { name: 'Grupo 1' })).toHaveAttribute('aria-pressed', 'false');
  });

  it('clears it when its own phase restarts, and keeps it when another phase restarts', async () => {
    const { socket, notices, showPhase } = await renderSelection({ phaseId: 40 });
    fireEvent.click(bar('Valor 2: 2 participantes'));

    act(() => socket.serverEmit('onPhaseTransition', { sessionId: 10, phaseId: 41, phaseNumber: 2, reason: 'restart' }));
    await waitFor(() => expect(notices).toContainEqual(expect.objectContaining({ phaseId: 41, reason: 'restart' })));
    expect(chipText()).toBe('I1 · 2 · 22 participantes');

    showPhase(41);
    await screen.findByRole('heading', { level: 3, name: 'Fase 2 · Grupal' });
    byGroup();
    fireEvent.click(within(panel('I1')).getByRole('button', { name: 'Grupo 1' }));
    const restarts = notices.length;
    act(() => socket.serverEmit('onPhaseTransition', { sessionId: 10, phaseId: 41, phaseNumber: 2, reason: 'restart' }));
    await waitFor(() => expect(notices.length).toBeGreaterThan(restarts));
    expect(chip()).toBeNull();
  });

  it('clears it when the table shows another phase', async () => {
    const { showPhase } = await renderSelection({ phaseId: 40 });
    fireEvent.click(bar('Valor 2: 2 participantes'));

    showPhase(41);
    await screen.findByRole('heading', { level: 3, name: 'Fase 2 · Grupal' });
    expect(chip()).toBeNull();

    showPhase(40);
    await screen.findByRole('heading', { level: 3, name: 'Fase 1 · Individual' });
    expect(chip()).toBeNull();
    expect(bar('Valor 2: 2 participantes')).toHaveAttribute('aria-pressed', 'false');
  });
});

describe('following the activity', () => {
  it('follows a response that arrives after the click, in the chip, the highlight and the filter', async () => {
    const { socket } = await renderSelection({ phaseId: 40 });
    fireEvent.click(bar('Valor 2: 2 participantes'));
    byParticipant();
    fireEvent.click(showOnly());
    expect(rowNames()).toEqual(['Ana', 'Beto']);

    // Dani picks 2, and Beto changes to 4.
    act(() => socket.serverEmit('onResponseSubmitted', { ...response(80, 4, 2), phaseId: 40 }));
    act(() => socket.serverEmit('onResponseSubmitted', { ...response(80, 2, 4), phaseId: 40 }));

    await waitFor(() => expect(chipText()).toBe('I1 · 2 · 22 participantes'));
    await waitFor(() => expect(rowNames()).toEqual(['Ana', 'Dani']));
    expect(highlightedNames()).toEqual(['Ana', 'Dani']);

    fireEvent.click(showOnly());
    expect(highlightedNames()).toEqual(['Ana', 'Dani']);
    byItem();
    expect(bar('Valor 2: 2 participantes')).toHaveAttribute('aria-pressed', 'true');
  });

  it('follows a new member\'s answer behind a dot of Por grupo', async () => {
    const { socket } = await renderSelection({ phaseId: 41 });
    byGroup();
    fireEvent.click(within(panel('I1')).getByRole('button', { name: 'Grupo 1, valor 4: 1 integrantes' }));
    expect(chipText()).toBe('I1 · Grupo 1 · 4 · 11 participante');

    act(() => socket.serverEmit('onResponseSubmitted', { ...response(90, 2, 4), phaseId: 41 }));

    await waitFor(() => expect(chipText()).toBe('I1 · Grupo 1 · 4 · 22 participantes'));
    expect(within(panel('I1')).getByRole('button', { name: 'Grupo 1, valor 4: 2 integrantes' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('keeps the mark pressed and names it in the new language', async () => {
    const { showLanguage } = await renderSelection({ phaseId: 41 });
    byGroup();
    fireEvent.click(within(panel('I1')).getByRole('button', { name: 'Grupo 1' }));

    showLanguage(ENGLISH);

    expect(within(panel('I1')).getByRole('button', { name: 'Group 1' })).toHaveAttribute('aria-pressed', 'true');
    const group = screen.getByRole('group', { name: 'Selected participants' });
    expect(group.querySelector('.responses-selection-text').textContent).toBe('I1 · Group 1 · 22 participants');
  });

  describe('after an item correction', () => {
    // I1 of phase 40 gets a scale of `points` (5 before).
    async function correctPoints(setup, points) {
      const { server, socket, notices } = setup;
      const before = notices.length;
      const [phase1, ...others] = server.descriptor.phases;
      const [first, ...rest] = phase1.items;
      server.descriptor = {
        ...server.descriptor,
        phases: [{ ...phase1, items: [{ ...first, definition: { ...first.definition, points } }, ...rest] }, ...others]
      };
      act(() => socket.serverEmit('onItemsCorrected', { sessionId: 10, phaseId: 40, phaseNumber: 1, items: [] }));
      await waitFor(() => expect(notices.slice(before)).toContainEqual(expect.objectContaining({ type: 'itemsCorrected' })));
    }

    it('clears the selection when its mark is gone', async () => {
      const setup = await renderSelection({ phaseId: 40 });
      fireEvent.click(bar('Valor 4: 1 participantes'));

      await correctPoints(setup, 3);

      await waitFor(() => expect(chip()).toBeNull());
      expect(within(panel('I1')).queryByRole('button', { name: /^Valor 4/u })).not.toBeInTheDocument();

      // Cleared, not only hidden: the point coming back does not bring it back.
      await correctPoints(setup, 5);
      await waitFor(() => expect(bar('Valor 4: 1 participantes')).toHaveAttribute('aria-pressed', 'false'));
      expect(chip()).toBeNull();
    });

    it('keeps the selection when its mark still exists', async () => {
      const setup = await renderSelection({ phaseId: 40 });
      fireEvent.click(bar('Valor 2: 2 participantes'));

      await correctPoints(setup, 3);

      await waitFor(() => expect(within(panel('I1')).queryByRole('button', { name: /^Valor 4/u })).not.toBeInTheDocument());
      expect(chipText()).toBe('I1 · 2 · 22 participantes');
      expect(bar('Valor 2: 2 participantes')).toHaveAttribute('aria-pressed', 'true');
    });
  });
});

describe('"Mostrar solo estos"', () => {
  it('leaves only the selected participants, and ✕ brings back the full table', async () => {
    await renderSelection({ phaseId: 40 });
    fireEvent.click(bar('Valor 2: 2 participantes'));
    byParticipant();

    fireEvent.click(showOnly());

    expect(showOnly()).toHaveAttribute('aria-pressed', 'true');
    expect(rowNames()).toEqual(['Ana', 'Beto']);

    fireEvent.click(showOnly());
    expect(rowNames()).toEqual(['Ana', 'Beto', 'Carla', 'Dani']);

    fireEvent.click(showOnly());
    fireEvent.click(screen.getByRole('button', { name: 'Quitar la selección' }));
    expect(rowNames()).toEqual(['Ana', 'Beto', 'Carla', 'Dani']);
  });

  it('hides the group rows in a team phase', async () => {
    await renderSelection({ phaseId: 41 });
    byGroup();
    fireEvent.click(within(panel('I1')).getByRole('button', { name: 'Grupo 1' }));
    byParticipant();
    expect(rowNames()).toEqual(['Ana', 'Beto', 'Grupo 1', 'Carla', 'Dani', 'Grupo 2']);

    fireEvent.click(showOnly());

    expect(rowNames()).toEqual(['Ana', 'Beto']);
  });

  it('starts off with each new selection', async () => {
    await renderSelection({ phaseId: 40 });
    fireEvent.click(bar('Valor 2: 2 participantes'));
    byParticipant();
    fireEvent.click(showOnly());

    byItem();
    fireEvent.click(bar('Valor 4: 1 participantes'));
    byParticipant();

    expect(showOnly()).toHaveAttribute('aria-pressed', 'false');
    expect(rowNames()).toEqual(['Ana', 'Beto', 'Carla', 'Dani']);
    expect(highlightedNames()).toEqual(['Carla']);
  });

  it('is off for a selection of nobody', async () => {
    await renderSelection({ phaseId: 40 });
    fireEvent.click(bar('Valor 1: 0 participantes'));
    byParticipant();

    expect(chipText()).toBe('I1 · 1 · 00 participantes');
    expect(showOnly()).toBeDisabled();
  });

  it('searches among the selected participants', async () => {
    await renderSelection({ phaseId: 40 });
    fireEvent.click(bar('Valor 2: 2 participantes'));
    byParticipant();
    fireEvent.click(showOnly());
    const search = screen.getByRole('searchbox');

    fireEvent.change(search, { target: { value: 'be' } });
    await waitFor(() => expect(rowNames()).toEqual(['Beto']));

    fireEvent.change(search, { target: { value: 'carla' } });
    expect(await screen.findByRole('status')).toHaveTextContent('Ningún participante seleccionado coincide con «carla».');

    // Without the filter, the search finds her.
    fireEvent.click(showOnly());
    await waitFor(() => expect(rowNames()).toEqual(['Carla']));
    expect(screen.queryByRole('status')).not.toBeInTheDocument();

    fireEvent.click(showOnly());
    fireEvent.click(screen.getByRole('button', { name: 'Limpiar búsqueda' }));
    await waitFor(() => expect(rowNames()).toEqual(['Ana', 'Beto']));
  });

  it('applies to a search already typed', async () => {
    await renderSelection({ phaseId: 41 });
    byGroup();
    fireEvent.click(within(panel('I1')).getByRole('button', { name: 'Grupo 1' }));
    byParticipant();
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'a' } });
    // The search keeps the group rows of the members it finds.
    await waitFor(() => expect(rowNames()).toEqual(['Ana', 'Grupo 1', 'Carla', 'Dani', 'Grupo 2']));

    fireEvent.click(showOnly());

    await waitFor(() => expect(rowNames()).toEqual(['Ana']));
  });
});

describe('names in the chip', () => {
  it('lists the selected participants as the table names them, pseudonyms while names are hidden', async () => {
    await renderSelection({ phaseId: 40 });
    fireEvent.click(bar('Valor 2: 2 participantes'));
    const label = () => chip().querySelector('.responses-selection-chip');

    expect(label()).toHaveAttribute('title', 'Seleccionados: Ana, Beto');

    fireEvent.click(screen.getByRole('switch', { name: 'Ocultar nombres' }));

    await waitFor(() => expect(label()).toHaveAttribute('title', 'Seleccionados: Participante 04, Participante 37'));
    expect(chip().textContent).not.toMatch(/Ana|Beto/u);
  });

  it('gives each member\'s group in a team phase', async () => {
    await renderSelection({ phaseId: 41 });
    byGroup();
    fireEvent.click(within(panel('I1')).getByRole('button', { name: 'Grupo 1' }));
    fireEvent.click(screen.getByRole('switch', { name: 'Ocultar nombres' }));

    await waitFor(() => expect(chip().querySelector('.responses-selection-chip'))
      .toHaveAttribute('title', 'Seleccionados: Integrante A (Grupo 1), Integrante B (Grupo 1)'));
  });
});

describe('the selection in English', () => {
  it('names the chip, ✕ and the filter in English', async () => {
    await renderSelection({ phaseId: 40, i18n: ENGLISH });
    fireEvent.click(within(panel('I1')).getByRole('button', { name: 'Value 2: 2 participants' }));
    fireEvent.click(screen.getByRole('button', { name: 'By participant' }));

    const group = screen.getByRole('group', { name: 'Selected participants' });
    expect(group.querySelector('.responses-selection-text').textContent).toBe('I1 · 2 · 22 participants');
    expect(within(group).getByRole('button', { name: 'Clear the selection' })).toBeInTheDocument();
    fireEvent.click(within(group).getByRole('button', { name: 'Show only these' }));
    expect(rowNames()).toEqual(['Ana', 'Beto']);
    expect(group.querySelector('.responses-selection-chip')).toHaveAttribute('title', 'Selected: Ana, Beto');
  });
});
