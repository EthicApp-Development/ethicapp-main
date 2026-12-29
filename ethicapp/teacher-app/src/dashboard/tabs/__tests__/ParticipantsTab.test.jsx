// The dashboard's Participantes tab (#1530): the session's users, live from
// the store, named through the page's hidden names.
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { I18nContext } from '@ethicapp/shared/i18n/i18nContext.js';
import { createCatalogTranslator } from '@ethicapp/shared/i18n/translator.js';
import { TEACHER_CATALOGS } from '../../../i18n/catalogs.js';
import { HiddenNamesProvider, useHiddenNames } from '../../responses/hiddenNames.jsx';
import { LOAD_STATUS } from '../../state/activityStore.js';
import { createServer, setupStore } from '../../state/__tests__/activityFixtures.js';
import ParticipantsTab from '../ParticipantsTab.jsx';

const SPANISH = Object.freeze({ locale: 'es_CL', t: createCatalogTranslator(TEACHER_CATALOGS, 'es_CL', 'en_US') });
const ENGLISH = Object.freeze({ locale: 'en_US', t: createCatalogTranslator(TEACHER_CATALOGS, 'en_US', 'en_US') });

// The responses toolbar's switch, which the tab follows.
function HideNamesSwitch() {
  const { namesHidden, setNamesHidden } = useHiddenNames();
  return (
    <button type="button" aria-pressed={namesHidden} onClick={() => setNamesHidden(!namesHidden)}>
      hide names
    </button>
  );
}

async function renderTab({ i18n = SPANISH, change = () => {} } = {}) {
  const server = createServer();
  server.users = [
    { id: 1, name: 'Ana', role: 'A', mail: 'ana@example.cl', device: 'Chrome' },
    { id: 2, name: 'Beto', role: 'A', mail: 'beto@example.cl', device: 'Firefox' },
    { id: 9, name: 'Profesora Díaz', role: 'P', mail: 'diaz@example.cl', device: 'Safari' }
  ];
  change(server);
  const setup = setupStore({ server });
  setup.store.start();
  const view = render(
    <I18nContext.Provider value={i18n}>
      <HiddenNamesProvider store={setup.store}>
        <HideNamesSwitch />
        <ParticipantsTab store={setup.store} />
      </HiddenNamesProvider>
    </I18nContext.Provider>
  );
  await waitFor(() => expect(setup.store.getState().status).toBe(LOAD_STATUS.READY));
  return { ...setup, ...view };
}

// Each body row's cells, as text.
function tableRows() {
  return within(screen.getByRole('table')).getAllByRole('row').slice(1)
    .map((row) => within(row).getAllByRole('cell').map((cell) => cell.textContent));
}

const columnHeaders = () => within(screen.getByRole('table')).getAllByRole('columnheader').map((cell) => cell.textContent);

describe('ParticipantsTab', () => {
  it('lists the session\'s users by name, with their email, role and device', async () => {
    await renderTab();

    expect(columnHeaders()).toEqual(['Nombre', 'Email', 'Rol', 'Dispositivo']);
    expect(tableRows()).toEqual([
      ['Ana', 'ana@example.cl', 'Participante', 'Chrome'],
      ['Beto', 'beto@example.cl', 'Participante', 'Firefox'],
      ['Profesora Díaz', 'diaz@example.cl', 'Docente', 'Safari']
    ]);
    expect(screen.getByRole('columnheader', { name: 'Nombre' })).toHaveAttribute('aria-sort', 'ascending');
  });

  it('says "participant" in English too, never "student"', async () => {
    await renderTab({ i18n: ENGLISH });

    expect(tableRows().map((row) => row[2])).toEqual(['Participant', 'Participant', 'Teacher']);
  });

  it('orders by role or by name, each way', async () => {
    await renderTab();

    fireEvent.click(screen.getByRole('button', { name: 'Nombre' }));
    expect(screen.getByRole('columnheader', { name: 'Nombre' })).toHaveAttribute('aria-sort', 'descending');
    expect(tableRows().map((row) => row[0])).toEqual(['Profesora Díaz', 'Beto', 'Ana']);

    fireEvent.click(screen.getByRole('button', { name: 'Rol' }));
    expect(screen.getByRole('columnheader', { name: 'Nombre' })).not.toHaveAttribute('aria-sort');
    expect(screen.getByRole('columnheader', { name: 'Rol' })).toHaveAttribute('aria-sort', 'ascending');
    expect(tableRows().map((row) => row[2])).toEqual(['Participante', 'Participante', 'Docente']);
  });

  it('shows a participant who joins without a reload', async () => {
    const { socket } = await renderTab();

    act(() => socket.serverEmit('onStudentJoined', { id: 3, name: 'Carla', mail: 'carla@example.cl', role: 'A' }));

    await waitFor(() => expect(tableRows().map((row) => row[0])).toEqual(['Ana', 'Beto', 'Carla', 'Profesora Díaz']));
  });

  it('names participants by number while names are hidden, ordered by it, without emails', async () => {
    const { server, socket, client } = await renderTab();

    fireEvent.click(screen.getByRole('button', { name: 'hide names' }));

    // Beto's number is 4 and Ana's 37; the teacher keeps their name.
    await waitFor(() => expect(tableRows()).toEqual([
      ['Profesora Díaz', 'Docente', 'Safari'],
      ['Participante 04', 'Participante', 'Firefox'],
      ['Participante 37', 'Participante', 'Chrome']
    ]));
    expect(columnHeaders()).toEqual(['Nombre', 'Rol', 'Dispositivo']);
    expect(screen.queryByText(/Ana|Beto|@example/)).toBeNull();
    expect(client.calls).toContain('GET /sessions/10/pseudonyms');

    // A participant who joins gets a number, read again from the server.
    server.pseudonyms = [...server.pseudonyms, { userId: 3, number: 12 }];
    act(() => socket.serverEmit('onStudentJoined', { id: 3, name: 'Carla', role: 'A' }));

    await waitFor(() => expect(tableRows().map((row) => row[0]))
      .toEqual(['Profesora Díaz', 'Participante 04', 'Participante 12', 'Participante 37']));
    expect(screen.queryByText('Carla')).toBeNull();

    // Shown again, by name.
    fireEvent.click(screen.getByRole('button', { name: 'hide names' }));
    expect(tableRows().map((row) => row[0])).toEqual(['Ana', 'Beto', 'Carla', 'Profesora Díaz']);
  });

  it('says so before anyone joins', async () => {
    await renderTab({ change: (server) => { server.users = []; } });

    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.getByText('Todavía no se ha unido ningún participante a la actividad.')).toBeInTheDocument();
  });
});
