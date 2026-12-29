// The Respuestas tab's Por ítem view (#1532): the switch and its memory, the
// panel container, the fallback panel and the semantic differential's views,
// over the dashboard state's fake server and socket.
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { I18nContext } from '@ethicapp/shared/i18n/i18nContext.js';
import { response, setupStore } from '../../state/__tests__/activityFixtures.js';
import { LOAD_STATUS } from '../../state/activityStore.js';
import { selectPhaseData } from '../../state/selectors.js';
import { RESULTS_VIEW_STORAGE_KEY, RESULTS_VIEWS } from '../../responses/table/useResultsView.js';
import ItemPanels from '../ItemPanels.jsx';
import {
  ENGLISH,
  SPANISH,
  barCounts,
  installFakeResizeObserver,
  installStorage,
  itemsServer,
  panel,
  renderResponses
} from './itemViewsTestSupport.jsx';

afterEach(() => {
  vi.unstubAllGlobals();
});

const byItem = () => screen.getByRole('button', { name: 'Por ítem' });
const byParticipant = () => screen.getByRole('button', { name: 'Por participante' });

// The cells of a table's body, row by row.
function tableRows(table) {
  return within(table).getAllByRole('row').slice(1).map((row) => (
    [...row.querySelectorAll('th, td')].map((cell) => cell.textContent)
  ));
}

describe('the Por ítem / Por participante switch', () => {
  it('opens on Por participante the first time in a phase of semantic differentials only', async () => {
    installStorage();
    await renderResponses({ phaseId: 40 });

    expect(byParticipant()).toHaveAttribute('aria-pressed', 'true');
    expect(byItem()).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('table')).toBeInTheDocument();
    expect(screen.getByRole('searchbox')).toBeInTheDocument();
  });

  it('opens on Por ítem the first time in a phase with a rankable list, without the search', async () => {
    installStorage();
    await renderResponses({ phaseId: 41 });

    expect(byItem()).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('region', { name: 'Respuestas por ítem' })).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(screen.queryByRole('searchbox')).not.toBeInTheDocument();
    // The heading, the counts and "Ocultar nombres" stay.
    expect(screen.getByRole('heading', { level: 3, name: 'Fase 2 · Grupal' })).toBeInTheDocument();
    expect(screen.getByText('4 de 4 respondieron todo')).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: 'Ocultar nombres' })).toBeInTheDocument();
  });

  it('keeps the teacher\'s choice in the browser, and opens on it on the next visit', async () => {
    const storage = installStorage();
    const first = await renderResponses({ phaseId: 40 });

    fireEvent.click(byItem());

    expect(screen.getByRole('region', { name: 'Respuestas por ítem' })).toBeInTheDocument();
    expect(storage.getItem(RESULTS_VIEW_STORAGE_KEY)).toBe(RESULTS_VIEWS.ITEMS);
    first.unmount();

    // A new visit, in a phase whose first-time view is the other one.
    await renderResponses({ phaseId: 40 });
    expect(byItem()).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(byParticipant());
    expect(storage.getItem(RESULTS_VIEW_STORAGE_KEY)).toBe(RESULTS_VIEWS.PARTICIPANTS);
    expect(screen.getByRole('table')).toBeInTheDocument();
  });

  it('opens on the first-time view when the browser refuses its storage', async () => {
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      }
    });
    await renderResponses({ phaseId: 41 });

    expect(byItem()).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(byParticipant());
    expect(screen.getByRole('table')).toBeInTheDocument();
  });
});

describe('the item panels', () => {
  it('give each semantic differential of an individual phase a narrow panel, two to a row', async () => {
    installStorage({ [RESULTS_VIEW_STORAGE_KEY]: RESULTS_VIEWS.ITEMS });
    const resize = installFakeResizeObserver();
    await renderResponses({ phaseId: 40 });
    act(() => resize.resize(1200));

    const region = screen.getByRole('region', { name: 'Respuestas por ítem' });
    expect(region).not.toHaveClass('item-panels-one-column');
    const sections = within(region).getAllByRole('region');
    expect(sections).toHaveLength(2);
    expect(sections.map((section) => section.className)).toEqual([
      expect.stringContaining('item-panel-narrow'),
      expect.stringContaining('item-panel-narrow')
    ]);

    const first = panel('I1');
    expect(within(first).getByRole('heading', { level: 4 })).toHaveAccessibleName('Ítem 1: Pregunta 80');
    expect(within(first).getByTitle('Pregunta 80')).toHaveTextContent('Pregunta 80');
    expect(within(first).getByText('Diferencial semántico')).toBeInTheDocument();
    expect(within(first).getByTitle('3 de 4 respondieron')).toHaveTextContent('3/4');
    // One view fits an individual phase: no switch.
    expect(within(first).queryByRole('group')).not.toBeInTheDocument();
  });

  it('take the whole row each below 900 px of main column', async () => {
    installStorage({ [RESULTS_VIEW_STORAGE_KEY]: RESULTS_VIEWS.ITEMS });
    const resize = installFakeResizeObserver();
    await renderResponses({ phaseId: 40 });

    act(() => resize.resize(850));

    const region = screen.getByRole('region', { name: 'Respuestas por ítem' });
    expect(region).toHaveClass('item-panels-one-column');
    expect(panel('I1')).toHaveClass('item-panel-wide');
    expect(panel('I2')).toHaveClass('item-panel-wide');

    act(() => resize.resize(900));
    expect(region).not.toHaveClass('item-panels-one-column');
    expect(panel('I1')).toHaveClass('item-panel-narrow');

    // A hidden column measures 0 and keeps what it had.
    act(() => resize.resize(0));
    expect(region).not.toHaveClass('item-panels-one-column');
  });

  it('expand one panel to the whole column, and go back to all the items', async () => {
    installStorage({ [RESULTS_VIEW_STORAGE_KEY]: RESULTS_VIEWS.ITEMS });
    await renderResponses({ phaseId: 40 });

    fireEvent.click(within(panel('I2')).getByRole('button', { name: 'Ampliar este ítem' }));

    const back = screen.getByRole('button', { name: '← Todos los ítems' });
    expect(back).toHaveFocus();
    expect(screen.getAllByRole('heading', { level: 4 })).toHaveLength(1);
    expect(panel('I2')).toHaveClass('item-panel-expanded', 'item-panel-wide');

    fireEvent.click(back);

    expect(screen.getAllByRole('heading', { level: 4 })).toHaveLength(2);
    expect(within(panel('I2')).getByRole('button', { name: 'Ampliar este ítem' })).toHaveFocus();
  });

  it('give an item of a type without views the fallback panel: answers out of participants', async () => {
    installStorage();
    await renderResponses({ phaseId: 41 });

    const fallback = panel('I2');
    // Its text from the definition, which the dashboard cannot describe yet.
    expect(within(fallback).getByRole('heading', { level: 4 })).toHaveAccessibleName('Ítem 2: Ordena');
    expect(within(fallback).getByText('Lista ordenable')).toBeInTheDocument();
    expect(within(fallback).getByText('1 de 4 participantes respondieron')).toBeInTheDocument();
    expect(within(fallback).getByText(/Este tipo de pregunta aún no está disponible/)).toBeInTheDocument();
    expect(fallback).toHaveClass('item-panel-narrow');

    fireEvent.click(within(fallback).getByRole('button', { name: 'Ver como tabla' }));
    expect(tableRows(within(fallback).getByRole('table'))).toEqual([['1', '4']]);
  });

  it('update when a response arrives', async () => {
    installStorage({ [RESULTS_VIEW_STORAGE_KEY]: RESULTS_VIEWS.ITEMS });
    const { socket } = await renderResponses({ phaseId: 40 });
    expect(barCounts(panel('I1'))).toEqual({ 1: '0', 2: '2', 3: '0', 4: '1', 5: '0' });

    act(() => socket.serverEmit('onResponseSubmitted', { ...response(80, 4, 5, 'Así'), phaseId: 40 }));

    await waitFor(() => expect(barCounts(panel('I1'))).toEqual({ 1: '0', 2: '2', 3: '0', 4: '1', 5: '1' }));
    expect(within(panel('I1')).getByTitle('4 de 4 respondieron')).toBeInTheDocument();
    expect(within(panel('I1')).getByText('2 justificaciones')).toBeInTheDocument();
    // The table counts the same answers.
    fireEvent.click(byParticipant());
    expect(within(screen.getByRole('cell', { name: 'Dani' }).closest('tr')).getByText('5')).toBeInTheDocument();
  });
});

describe('a semantic differential\'s Distribución', () => {
  it('draws a bar per point with its count, the poles, the mean and the figures under it', async () => {
    installStorage({ [RESULTS_VIEW_STORAGE_KEY]: RESULTS_VIEWS.ITEMS });
    await renderResponses({ phaseId: 40 });
    const first = panel('I1');

    // Ana 2, Beto 2, Carla 4: mean 2.67, standard deviation 0.94.
    expect(barCounts(first)).toEqual({ 1: '0', 2: '2', 3: '0', 4: '1', 5: '0' });
    expect(within(first).getByRole('button', { name: 'Valor 2: 2 participantes' })).toHaveAttribute('aria-pressed', 'false');
    expect(within(first).getByText('← Nada')).toBeInTheDocument();
    expect(within(first).getByText('Mucho →')).toBeInTheDocument();
    expect(within(first).getByText('x̄ 2.67')).toBeInTheDocument();
    expect(first.querySelector('.item-sd-mean').style.left).toBe(`${((8 / 3 - 0.5) / 5) * 100}%`);
    const figures = first.querySelector('.item-sd-figures');
    expect(figures).toHaveTextContent('x̄ 2.67');
    expect(figures).toHaveTextContent('DE 0.94');
    expect(figures).toHaveTextContent('CV 0.35');
    expect(figures).toHaveTextContent('1 justificación');
    expect(within(first).getByText(
      '3 respuestas en una escala de 1 a 5. Participantes por valor: 1: 0, 2: 2, 3: 0, 4: 1, 5: 0. Promedio: 2.67.'
    )).toBeInTheDocument();
  });

  it('shows the same numbers as a plain table with ▦', async () => {
    installStorage({ [RESULTS_VIEW_STORAGE_KEY]: RESULTS_VIEWS.ITEMS });
    await renderResponses({ phaseId: 40 });
    const first = panel('I1');
    const bars = barCounts(first);
    const figures = first.querySelector('.item-sd-figures').textContent;

    fireEvent.click(within(first).getByRole('button', { name: 'Ver como tabla' }));

    expect(within(first).getByRole('button', { name: 'Ver como tabla' })).toHaveAttribute('aria-pressed', 'true');
    const rows = tableRows(within(first).getByRole('table'));
    expect(rows.slice(0, 5)).toEqual(Object.entries(bars).map(([value, count]) => [
      value === '1' ? '1 (Nada)' : value === '5' ? '5 (Mucho)' : value,
      count
    ]));
    expect(rows.slice(5)).toEqual([
      ['Promedio', '2.67'],
      ['Desviación estándar', '0.94'],
      ['Coeficiente de Variación', '0.35'],
      ['Justificaciones', '1']
    ]);
    for (const [, number] of rows.slice(5, 8)) {
      expect(figures).toContain(number);
    }
  });
});

describe('a semantic differential in a team phase', () => {
  it('offers Distribución and Por grupo; Por grupo shows each member\'s value, the group mean and its CV', async () => {
    installStorage();
    await renderResponses({ phaseId: 41 });
    const sd = panel('I1');
    const views = within(sd).getByRole('group', { name: 'Vista del ítem' });

    expect(within(views).getAllByRole('button').map((button) => button.textContent)).toEqual(['Distribución', 'Por grupo']);
    expect(within(views).getByRole('button', { name: 'Distribución' })).toHaveAttribute('aria-pressed', 'true');
    // Distribución counts every member.
    expect(barCounts(sd)).toEqual({ 1: '1', 2: '1', 3: '0', 4: '1', 5: '1' });

    fireEvent.click(within(views).getByRole('button', { name: 'Por grupo' }));

    const rows = within(sd).getAllByRole('listitem');
    expect(rows).toHaveLength(2);
    // Ana and Beto: 4 and 2, A: 3.00, CV: 0.33.
    const first = within(rows[0]);
    expect(first.getByRole('button', { name: 'Grupo 1' })).toBeInTheDocument();
    expect(first.getByRole('button', { name: 'Grupo 1, valor 2: 1 integrantes' })).toHaveTextContent('2');
    expect(first.getByRole('button', { name: 'Grupo 1, valor 4: 1 integrantes' })).toHaveTextContent('4');
    expect(first.getByText('A: 3.00')).toBeInTheDocument();
    expect(first.getByText('CV: 0.33')).toHaveClass('text-bg-success');
    expect(rows[0].querySelector('.item-sd-group-tick').style.left).toBe('50%');
    // Carla and Dani: 1 and 5, A: 3.00, CV: 0.67, over 0.5.
    const second = within(rows[1]);
    expect(second.getByText(/CV: 0.67/)).toHaveClass('text-bg-danger');
    expect(second.getByText(/CV: 0.67/)).toHaveTextContent('CV: 0.67 ▲ (coeficiente de variación sobre 0.5)');
    expect(within(sd).getByText(/Valores de los integrantes de cada grupo en una escala de 1 a 5/)).toBeInTheDocument();
  });

  it('shows Por grupo\'s numbers with ▦, as the table\'s group rows give them', async () => {
    installStorage();
    await renderResponses({ phaseId: 41 });
    const sd = panel('I1');
    fireEvent.click(within(sd).getByRole('button', { name: 'Por grupo' }));
    fireEvent.click(within(sd).getByRole('button', { name: 'Ver como tabla' }));

    expect(tableRows(within(sd).getByRole('table'))).toEqual([
      ['Grupo 1', '2, 4', '3.00', '0.33'],
      ['Grupo 2', '1, 5', '3.00', '0.67 ▲ (coeficiente de variación sobre 0.5)']
    ]);

    fireEvent.click(byParticipant());
    const groupRow = screen.getByRole('cell', { name: 'Grupo 2' }).closest('tr');
    expect(within(groupRow).getByText('A: 3.00')).toBeInTheDocument();
    expect(within(groupRow).getByText('CV: 0.67')).toBeInTheDocument();
  });

  it('says when a group has no answers yet', async () => {
    installStorage();
    const server = itemsServer();
    server.responses[1].responses = server.responses[1].responses.filter((entry) => entry.userId <= 2);
    await renderResponses({ phaseId: 41, server });
    const sd = panel('I1');

    fireEvent.click(within(sd).getByRole('button', { name: 'Por grupo' }));

    expect(within(within(sd).getAllByRole('listitem')[1]).getByText('Sin respuestas')).toBeInTheDocument();
  });

  it('marks several members with the same value on one dot', async () => {
    installStorage();
    const server = itemsServer();
    server.responses[1].responses = [response(90, 1, 3), response(90, 2, 3)];
    await renderResponses({ phaseId: 41, server });
    const sd = panel('I1');

    fireEvent.click(within(sd).getByRole('button', { name: 'Por grupo' }));

    const dot = within(sd).getByRole('button', { name: 'Grupo 1, valor 3: 2 integrantes' });
    expect(dot).toHaveTextContent('3×2');
  });
});

describe('the marks of the semantic differential views', () => {
  async function renderPanels(onSelect, phaseId) {
    const setup = setupStore({ server: itemsServer() });
    setup.store.start();
    await waitFor(() => expect(setup.store.getState().status).toBe(LOAD_STATUS.READY));
    await waitFor(() => expect(selectPhaseData(setup.store.getState(), phaseId, SPANISH.t)).not.toBeNull());
    const phase = selectPhaseData(setup.store.getState(), phaseId, SPANISH.t);
    render(
      <I18nContext.Provider value={SPANISH}>
        <ItemPanels store={setup.store} phaseId={phaseId} phase={phase} selection={null} onSelect={onSelect} />
      </I18nContext.Provider>
    );
  }

  it('select a bar by its point', async () => {
    const onSelect = vi.fn();
    await renderPanels(onSelect, 40);

    fireEvent.click(within(panel('I1')).getByRole('button', { name: 'Valor 2: 2 participantes' }));

    expect(onSelect).toHaveBeenCalledWith({ itemKey: 'k80', itemInstanceId: 80, viewKey: 'distribution', markKey: '2' });
  });

  it('select a group by its id, or a dot by its group and point', async () => {
    const onSelect = vi.fn();
    await renderPanels(onSelect, 41);
    const sd = panel('I1');
    fireEvent.click(within(sd).getByRole('button', { name: 'Por grupo' }));

    fireEvent.click(within(sd).getByRole('button', { name: 'Grupo 2' }));
    fireEvent.click(within(sd).getByRole('button', { name: 'Grupo 2, valor 5: 1 integrantes' }));

    expect(onSelect.mock.calls).toEqual([
      [{ itemKey: 'k90', itemInstanceId: 90, viewKey: 'groups', markKey: 'group:9' }],
      [{ itemKey: 'k90', itemInstanceId: 90, viewKey: 'groups', markKey: 'group:9:5' }]
    ]);
  });
});

describe('the item panels in English', () => {
  it('name the switch, the views and the figures in English', async () => {
    installStorage();
    await renderResponses({ phaseId: 41, i18n: ENGLISH });
    const sd = panel('I1');

    expect(screen.getByRole('button', { name: 'By item' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(sd).getByText('Semantic differential')).toBeInTheDocument();
    expect(within(sd).getByRole('button', { name: 'By group' })).toBeInTheDocument();
    expect(sd.querySelector('.item-sd-figures')).toHaveTextContent('SD 1.58');
    expect(within(panel('I2')).getByText('1 of 4 participants answered')).toBeInTheDocument();
  });
});
