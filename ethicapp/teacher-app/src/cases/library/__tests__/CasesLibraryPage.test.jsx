import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { browserLocation } from '../../../designs/designLinks.js';
import { createDesignsApi } from '../../../designs/api/designsApi.js';
import { createFakeClient, ok, refusal, renderAt } from '../../../designs/library/__tests__/designsTestSupport.jsx';
import { createCasesApi } from '../../api/casesApi.js';
import { deleteNotice } from '../../model/index.js';
import { LANGUAGES, caseItem, libraryCases } from '../../model/__tests__/modelFixtures.js';
import CasesLibraryPage from '../CasesLibraryPage.jsx';
import { CASES_LIST_NOTICE_STATE, casesListTarget, forgetCasesList } from '../casesListLocation.js';
import { DOCUMENT_PROCESSING_POLL_MS } from '../useCasesLibrary.js';

const SCOPES = { public: 'shared', archived: 'archived' };

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

/**
 * The page at `path` over a fake client whose answers come from a store of
 * the three lists, which the actions change; `handlers` replace answers,
 * and `uses` are the answers of GET /cases/:id/uses, by id.
 */
function renderPage({ lists = libraryCases(), path = '/cases', handlers = {}, uses = {} } = {}) {
  const store = clone(lists);
  let nextId = 100;
  const all = () => [...store.own, ...store.archived, ...store.shared];
  const find = (id) => all().find((item) => item.id === id);
  const perCase = {};
  for (const item of all()) {
    const { id } = item;
    Object.assign(perCase, {
      [`GET /cases/${id}/uses`]: () => ok(uses[id] ?? { ownDesigns: [], activityCount: 0 }),
      [`GET /cases/${id}/document-processing`]: () => ok({ caseId: id, documentProcessing: { status: 'completed', pageCount: 3 } }),
      [`POST /cases/${id}/duplicate`]: () => {
        const copy = { ...clone(find(id)), id: nextId++, title: `${find(id).title} (copia)`, visibility: 'private', public: false, archived: false };
        store.own.push(copy);
        return ok(copy);
      },
      [`POST /cases/${id}/import`]: () => {
        const copy = { ...clone(find(id)), id: nextId++, creator: 10, importedFromCaseId: id, visibility: 'private', public: false };
        store.own.push(copy);
        return ok(copy);
      },
      [`PATCH /cases/${id}/archive`]: ({ body }) => {
        const target = find(id);
        store.own = store.own.filter((entry) => entry.id !== id);
        store.archived = store.archived.filter((entry) => entry.id !== id);
        target.archived = body.archived;
        (body.archived ? store.archived : store.own).push(target);
        return ok({ id, archived: body.archived });
      },
      [`PATCH /cases/${id}/visibility`]: ({ body }) => {
        const target = find(id);
        target.visibility = body.visibility;
        target.public = body.visibility === 'public';
        return ok({
          id, visibility: body.visibility, public: target.public, affectedDesignIds: [], designsKeepingAccess: 0
        });
      },
      [`DELETE /cases/${id}`]: () => {
        store.own = store.own.filter((entry) => entry.id !== id);
        store.archived = store.archived.filter((entry) => entry.id !== id);
        return { status: 'ok' };
      }
    });
  }
  const fake = createFakeClient({
    'GET /cases': ({ query }) => ok(clone(store[SCOPES[query?.scope] ?? 'own'])),
    'GET /languages': () => ok(LANGUAGES),
    ...perCase,
    ...handlers
  });
  const services = { casesApi: createCasesApi(fake.client), designsApi: createDesignsApi(fake.client) };
  const view = renderAt(<CasesLibraryPage services={services} />, { path, routePath: '/cases' });
  return { ...view, fake, store };
}

const location = () => screen.getByTestId('location').textContent;
const tabs = () => screen.getByRole('navigation', { name: 'cases_tabs_label' });
const tab = (key) => within(tabs()).getByRole('link', { name: new RegExp(`^${key}`) });
const loaded = () => waitFor(() => expect(tab('cases_tab_mine')).toHaveAccessibleName(/\d+$/));
const titleLink = (title) => screen.getByRole('link', { name: title });
const rowOf = (title) => titleLink(title).closest('tr');
const rowTitles = () => screen.getAllByRole('row').slice(1).map((row) => within(row).getAllByRole('link')[0].textContent);
const menuOf = (row) => within(row).getByRole('button', { name: /^cases_more_actions: / });
const openMenu = (row) => {
  fireEvent.click(menuOf(row));
  return screen.getByRole('menu');
};
const entry = (menu, key) => within(menu).getByRole('menuitem', { name: new RegExp(`^${key}`) });
const notice = () => screen.getAllByRole('status').find((region) => region.classList.contains('cases-notice-region'));
const sharingRegion = () => screen.getAllByRole('status').find((region) => region.classList.contains('cases-sharing-region'));
const shareSwitch = (title) => screen.getByRole('switch', { name: `cases_share_switch_label: ${title}` });
const searchBox = () => screen.getByRole('searchbox', { name: 'cases_search_label' });

async function typeSearch(box, text) {
  fireEvent.change(box, { target: { value: text } });
  await act(async () => {
    vi.advanceTimersByTime(300);
  });
}

describe('CasesLibraryPage', () => {
  beforeEach(() => {
    forgetCasesList();
    vi.spyOn(browserLocation, 'assign').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('counts the cases of each tab, and leads the head to a new case, the shared cases and a new design', async () => {
    renderPage();

    expect(screen.getByText('loading')).toBeInTheDocument();
    await loaded();
    expect(screen.getByRole('heading', { level: 2, name: 'cases_page_title' })).toBeInTheDocument();
    expect(tab('cases_tab_mine')).toHaveAccessibleName('cases_tab_mine 4');
    expect(tab('cases_tab_shared')).toHaveAccessibleName('cases_tab_shared 2');
    expect(tab('cases_tab_archived')).toHaveAccessibleName('cases_tab_archived 1');
    expect(tab('cases_tab_mine')).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('link', { name: /^cases_page_design_link/ })).toHaveAttribute('href', '/designs/new');
    // Newest first.
    expect(rowTitles()).toEqual(['Vacunas', 'Robots', 'Ética de datos', 'Copia de Agua']);

    fireEvent.click(screen.getByRole('button', { name: 'cases_import_shared' }));
    expect(location()).toBe('/cases?tab=shared');
    expect(tab('cases_tab_shared')).toHaveAttribute('aria-current', 'page');

    // The new case page is React since #1608.
    fireEvent.click(screen.getByRole('button', { name: 'cases_new' }));
    expect(location()).toBe('/cases/new');
  });

  it('shows a row\'s details, status, designs, sharing and actions', async () => {
    renderPage();
    await loaded();

    const ready = rowOf('Ética de datos');
    expect(ready).toHaveTextContent('cases_meta_pages_other[4] · Español');
    expect(ready).toHaveTextContent('cases_status_ready');
    expect(ready).toHaveTextContent('cases_designs_none');
    expect(shareSwitch('Ética de datos')).toHaveAttribute('aria-checked', 'false');
    expect(within(ready).getByRole('button', { name: 'cases_action_edit' })).toBeInTheDocument();
    expect(titleLink('Ética de datos')).toHaveAttribute('href', '/cases/1');

    const inUse = rowOf('Vacunas');
    expect(inUse).toHaveTextContent('cases_status_in_use_other[2]');
    expect(inUse).toHaveTextContent('cases_designs_one[1]');
    expect(shareSwitch('Vacunas')).toHaveAttribute('aria-checked', 'true');
    expect(shareSwitch('Vacunas')).toBeEnabled();
    expect(within(inUse).getByRole('button', { name: 'cases_action_duplicate_to_edit' })).toBeInTheDocument();

    const menu = openMenu(inUse);
    expect(within(menu).getAllByRole('menuitem').map((item) => item.querySelector('.cases-menu-label').textContent)).toEqual([
      'cases_action_view', 'cases_new_design_action', 'cases_action_duplicate', 'cases_action_archive', 'cases_action_delete'
    ]);
    expect(entry(menu, 'cases_action_delete')).toHaveAttribute('aria-disabled', 'true');
    expect(entry(menu, 'cases_action_delete')).toHaveTextContent('cases_delete_in_use_other[2]');
    fireEvent.click(entry(menu, 'cases_action_delete'));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });

  it('keeps the tab in the URL, and a tab\'s link drops the filters', async () => {
    renderPage({ path: '/cases?status=in-use&q=Vac' });
    await loaded();
    expect(searchBox()).toHaveValue('Vac');
    expect(rowTitles()).toEqual(['Vacunas']);

    fireEvent.click(tab('cases_tab_archived'));
    expect(location()).toBe('/cases?tab=archived');
    expect(screen.queryByRole('searchbox')).not.toBeInTheDocument();
    expect(within(rowOf('Viejo')).getByRole('button', { name: 'cases_action_restore' })).toBeInTheDocument();
    expect(shareSwitch('Viejo')).toBeDisabled();
    expect(shareSwitch('Viejo')).toHaveAccessibleDescription('cases_sharing_disabled_archived');

    fireEvent.click(tab('cases_tab_mine'));
    expect(location()).toBe('/cases');
    expect(searchBox()).toHaveValue('');
  });

  it('filters My cases by search and status, both in the URL, and clears them', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    renderPage();
    await loaded();

    await typeSearch(searchBox(), 'Robo');
    expect(location()).toBe('/cases?q=Robo');
    expect(rowTitles()).toEqual(['Robots']);
    expect(screen.getByText('cases_showing[1,1]')).toBeInTheDocument();

    await typeSearch(searchBox(), '');
    expect(location()).toBe('/cases');

    const chips = screen.getByRole('group', { name: 'cases_filter_label' });
    expect(within(chips).getByRole('button', { name: /^cases_filter_all/ })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(within(chips).getByRole('button', { name: /^cases_filter_in_use/ }));
    expect(location()).toBe('/cases?status=in-use');
    expect(rowTitles()).toEqual(['Vacunas']);

    await typeSearch(searchBox(), 'nada parecido');
    expect(location()).toBe('/cases?status=in-use&q=nada+parecido');
    const noMatches = screen.getAllByRole('status').find((region) => region.classList.contains('cases-no-matches'));
    expect(noMatches).toHaveTextContent('cases_filter_no_matches');
    fireEvent.click(within(noMatches).getByRole('button', { name: 'cases_filter_clear' }));
    expect(location()).toBe('/cases');
    expect(searchBox()).toHaveValue('');
    expect(rowTitles()).toHaveLength(4);
  });

  it('shows twenty cases, and twenty more with Show more', async () => {
    const own = Array.from({ length: 21 }, (_, index) => caseItem({
      id: index + 1,
      title: `Caso ${index + 1}`,
      createdAt: new Date(Date.UTC(2026, 11, 1, 10, index)).toISOString()
    }));
    renderPage({ lists: { own, shared: [], archived: [] } });
    await loaded();

    expect(screen.getByText('cases_showing[20,21]')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Caso 1' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'cases_show_more' }));
    expect(screen.getByText('cases_showing[21,21]')).toBeInTheDocument();
    expect(titleLink('Caso 1')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'cases_show_more' })).not.toBeInTheDocument();
  });

  it('opens the case', async () => {
    renderPage();
    await loaded();

    fireEvent.click(entry(openMenu(rowOf('Ética de datos')), 'cases_action_view'));
    expect(location()).toBe('/cases/1');
    expect(browserLocation.assign).not.toHaveBeenCalled();
  });

  it('opens the editor', async () => {
    renderPage();
    await loaded();

    fireEvent.click(within(rowOf('Ética de datos')).getByRole('button', { name: 'cases_action_edit' }));
    expect(location()).toBe('/cases/1/edit');
    expect(browserLocation.assign).not.toHaveBeenCalled();
  });

  it('opens a new design with the case', async () => {
    renderPage();
    await loaded();

    fireEvent.click(entry(openMenu(rowOf('Ética de datos')), 'cases_new_design_action'));
    expect(location()).toBe('/designs/new?caseId=1');
  });

  it('shows the notice the case view sent after a delete, once', async () => {
    renderPage({ path: { pathname: '/cases', search: '?q=agua', state: { [CASES_LIST_NOTICE_STATE]: deleteNotice('Agua') } } });
    await loaded();

    expect(notice()).toHaveTextContent('cases_notice_deleted[Agua]');
    // The state is cleared, the URL kept.
    expect(location()).toBe('/cases?q=agua');
    expect(rowTitles()).toEqual(['Copia de Agua']);
  });

  it('names the copy after a duplicate, with Edit copy', async () => {
    const { fake } = renderPage();
    await loaded();

    fireEvent.click(entry(openMenu(rowOf('Ética de datos')), 'cases_action_duplicate'));
    await waitFor(() => expect(notice()).toHaveTextContent('cases_notice_duplicated[Ética de datos (copia)]'));
    expect(titleLink('Ética de datos (copia)')).toBeInTheDocument();
    expect(fake.callsTo('GET', '/cases')).toHaveLength(6);
    fireEvent.click(within(notice()).getByRole('button', { name: 'cases_notice_edit_copy' }));
    // The editor is React since #1608.
    expect(location()).toBe('/cases/100/edit');
  });

  it('opens the copy of a case in use in its editor', async () => {
    renderPage();
    await loaded();

    fireEvent.click(within(rowOf('Vacunas')).getByRole('button', { name: 'cases_action_duplicate_to_edit' }));
    await waitFor(() => expect(location()).toBe('/cases/100/edit'));
  });

  it('archives a case with Undo, and restores it from Archived', async () => {
    renderPage();
    await loaded();

    fireEvent.click(entry(openMenu(rowOf('Ética de datos')), 'cases_action_archive'));
    await waitFor(() => expect(notice()).toHaveTextContent('cases_notice_archived[Ética de datos]'));
    expect(screen.queryByRole('link', { name: 'Ética de datos' })).not.toBeInTheDocument();
    expect(tab('cases_tab_archived')).toHaveAccessibleName('cases_tab_archived 2');

    fireEvent.click(within(notice()).getByRole('button', { name: 'cases_notice_undo' }));
    await waitFor(() => expect(notice()).toHaveTextContent('cases_notice_restored[Ética de datos]'));
    expect(titleLink('Ética de datos')).toBeInTheDocument();

    fireEvent.click(tab('cases_tab_archived'));
    fireEvent.click(within(rowOf('Viejo')).getByRole('button', { name: 'cases_action_restore' }));
    await waitFor(() => expect(notice()).toHaveTextContent('cases_notice_restored[Viejo]'));
    expect(screen.getByText('empty_archived_cases_message')).toBeInTheDocument();
  });

  it('asks before deleting, names the designs that lose the case, and deletes it', async () => {
    const { fake } = renderPage({
      uses: { 1: { ownDesigns: [{ id: 7, title: 'Diseño A' }, { id: 8, title: null, archived: true }], activityCount: 0 } }
    });
    await loaded();

    fireEvent.click(entry(openMenu(rowOf('Ética de datos')), 'cases_action_delete'));
    const dialog = await screen.findByRole('dialog', { name: 'cases_delete_dialog_title[Ética de datos]' });
    await waitFor(() => expect(dialog).toHaveTextContent('cases_delete_dialog_designs_other[2]'));
    expect(within(dialog).getAllByRole('listitem').map((item) => item.textContent)).toEqual([
      'Diseño A', 'cases_delete_dialog_design_untitled · cases_delete_dialog_design_archived'
    ]);
    expect(dialog).toHaveTextContent('cases_delete_dialog_copies');

    // Cancel keeps the case.
    fireEvent.click(within(dialog).getAllByRole('button', { name: 'cancel' }).at(-1));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(fake.callsTo('DELETE', '/cases/1')).toHaveLength(0);
    await waitFor(() => expect(menuOf(rowOf('Ética de datos'))).toBeEnabled());

    fireEvent.click(entry(openMenu(rowOf('Ética de datos')), 'cases_action_delete'));
    const again = await screen.findByRole('dialog');
    await waitFor(() => expect(within(again).getByRole('button', { name: 'cases_delete_dialog_confirm' })).toBeEnabled());
    fireEvent.click(within(again).getByRole('button', { name: 'cases_delete_dialog_confirm' }));
    await waitFor(() => expect(notice()).toHaveTextContent('cases_notice_deleted[Ética de datos]'));
    expect(fake.callsTo('DELETE', '/cases/1')).toHaveLength(1);
    expect(screen.queryByRole('link', { name: 'Ética de datos' })).not.toBeInTheDocument();
  });

  it('offers to archive instead, except for an archived case', async () => {
    renderPage();
    await loaded();

    fireEvent.click(entry(openMenu(rowOf('Ética de datos')), 'cases_action_delete'));
    const dialog = await screen.findByRole('dialog');
    await waitFor(() => expect(dialog).toHaveTextContent('cases_delete_dialog_designs_none'));
    fireEvent.click(within(dialog).getByRole('button', { name: 'cases_delete_dialog_archive' }));
    await waitFor(() => expect(notice()).toHaveTextContent('cases_notice_archived[Ética de datos]'));

    fireEvent.click(tab('cases_tab_archived'));
    fireEvent.click(entry(openMenu(rowOf('Viejo')), 'cases_action_delete'));
    const archivedDialog = await screen.findByRole('dialog', { name: 'cases_delete_dialog_title[Viejo]' });
    expect(within(archivedDialog).queryByRole('button', { name: 'cases_delete_dialog_archive' })).not.toBeInTheDocument();
  });

  it('says why the server would refuse a delete, and reloads the lists after a coded refusal', async () => {
    const { fake } = renderPage({
      uses: { 3: { ownDesigns: [], activityCount: 1 } },
      handlers: {
        'DELETE /cases/1': () => {
          throw refusal(409, 'CASE_USED_BY_LAUNCHED_ACTIVITY');
        }
      }
    });
    await loaded();

    fireEvent.click(entry(openMenu(rowOf('Robots')), 'cases_action_delete'));
    const refused = await screen.findByRole('dialog');
    await waitFor(() => expect(refused).toHaveTextContent('cases_delete_dialog_refused cases_delete_in_use_one[1].'));
    expect(within(refused).queryByRole('button', { name: 'cases_delete_dialog_confirm' })).not.toBeInTheDocument();
    fireEvent(refused, new Event('cancel', { cancelable: true }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    fireEvent.click(entry(openMenu(rowOf('Ética de datos')), 'cases_action_delete'));
    const dialog = await screen.findByRole('dialog');
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'cases_delete_dialog_confirm' })).toBeEnabled());
    fireEvent.click(within(dialog).getByRole('button', { name: 'cases_delete_dialog_confirm' }));
    await waitFor(() => expect(notice()).toHaveTextContent('cases_notice_delete_used_by_activity'));
    expect(fake.callsTo('GET', '/cases')).toHaveLength(6);
    expect(titleLink('Ética de datos')).toBeInTheDocument();
  });

  it('asks before sharing a case, and says what stopping did to the designs', async () => {
    const { fake } = renderPage({
      handlers: {
        'PATCH /cases/2/visibility': () => ok({ id: 2, visibility: 'private', public: false, affectedDesignIds: [7], designsKeepingAccess: 0 })
      }
    });
    await loaded();

    fireEvent.click(shareSwitch('Ética de datos'));
    const dialog = await screen.findByRole('dialog', { name: 'case_publication_notice_title' });
    expect(dialog).toHaveTextContent('case_publication_notice_body');
    fireEvent.click(within(dialog).getAllByRole('button', { name: 'cancel' }).at(-1));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(shareSwitch('Ética de datos')).toHaveAttribute('aria-checked', 'false');
    expect(fake.callsTo('PATCH', '/cases/1/visibility')).toHaveLength(0);

    await waitFor(() => expect(shareSwitch('Ética de datos')).toBeEnabled());
    fireEvent.click(shareSwitch('Ética de datos'));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'case_publication_notice_confirm' }));
    await waitFor(() => expect(shareSwitch('Ética de datos')).toHaveAttribute('aria-checked', 'true'));
    expect(fake.callsTo('PATCH', '/cases/1/visibility')[0].body).toEqual({ visibility: 'public' });
    await waitFor(() => expect(shareSwitch('Ética de datos')).toBeEnabled());

    // Stopping asks nothing, and says what it did to the designs.
    fireEvent.click(shareSwitch('Vacunas'));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await waitFor(() => expect(sharingRegion()).toHaveTextContent('ethical_cases_designs_made_private_one[1]'));
    expect(sharingRegion()).toHaveTextContent('ethical_cases_designs_keeping_access_none[0]');
    expect(fake.callsTo('PATCH', '/cases/2/visibility')[0].body).toEqual({ visibility: 'private' });
  });

  it('says a sharing change failed, and shows the case as it was', async () => {
    renderPage({
      handlers: {
        'PATCH /cases/2/visibility': () => {
          throw refusal(500, null);
        }
      }
    });
    await loaded();

    fireEvent.click(shareSwitch('Vacunas'));
    await waitFor(() => expect(notice()).toHaveTextContent('ethical_cases_save_error'));
    expect(shareSwitch('Vacunas')).toHaveAttribute('aria-checked', 'true');
  });

  it('lists the cases other teachers share, searches them outside the URL, and imports one', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    renderPage({ path: '/cases?tab=shared' });
    await loaded();

    expect(screen.getByText('cases_shared_banner_choose')).toBeInTheDocument();
    // "Agua" has a copy in My cases.
    const imported = rowOf('Agua');
    expect(imported).toHaveTextContent('cases_shared_imported');
    expect(within(imported).getByRole('link', { name: 'cases_shared_view_copy: Agua' })).toHaveAttribute('href', '/cases/4');
    expect(within(imported).getByRole('link', { name: 'cases_new_design_action: Agua' })).toHaveAttribute('href', '/designs/new?caseId=40');

    await typeSearch(screen.getByRole('searchbox', { name: 'cases_shared_search_label' }), 'Ener');
    expect(location()).toBe('/cases?tab=shared');
    expect(rowTitles()).toEqual(['Energía']);
    await typeSearch(screen.getByRole('searchbox', { name: 'cases_shared_search_label' }), 'nada');
    expect(screen.getByText('cases_shared_no_matches')).toBeInTheDocument();
    await typeSearch(screen.getByRole('searchbox', { name: 'cases_shared_search_label' }), '');

    fireEvent.click(within(rowOf('Energía')).getByRole('button', { name: 'cases_shared_action_import: Energía' }));
    await waitFor(() => expect(notice()).toHaveTextContent('cases_notice_imported[Energía]'));
    expect(within(rowOf('Energía')).getByRole('link', { name: 'cases_shared_view_copy: Energía' })).toHaveAttribute('href', '/cases/100');
    expect(tab('cases_tab_mine')).toHaveAccessibleName('cases_tab_mine 5');

    fireEvent.click(within(notice()).getByRole('button', { name: 'cases_notice_show_in_mine' }));
    expect(location()).toBe('/cases');
    expect(titleLink('Energía')).toBeInTheDocument();
  });

  it('says a case is no longer shared, and drops its row', async () => {
    const lists = libraryCases();
    const { store } = renderPage({
      lists,
      path: '/cases?tab=shared',
      handlers: {
        'POST /cases/41/import': () => {
          store.shared = store.shared.filter((item) => item.id !== 41);
          throw refusal(403, 'CASE_NOT_IMPORTABLE');
        }
      }
    });
    await loaded();

    fireEvent.click(screen.getByRole('button', { name: 'cases_shared_action_import: Energía' }));
    await waitFor(() => expect(notice()).toHaveTextContent('cases_notice_import_not_importable'));
    await waitFor(() => expect(screen.queryByRole('link', { name: 'Energía' })).not.toBeInTheDocument());
  });

  it('says when each tab has no cases', async () => {
    renderPage({ lists: { own: [], shared: [], archived: [] } });
    await loaded();

    expect(screen.getByText('empty_cases_message')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'empty_cases_link' })).toHaveAttribute('href', '/cases/new');
    expect(screen.queryByRole('searchbox')).not.toBeInTheDocument();
    fireEvent.click(tab('cases_tab_shared'));
    expect(screen.getByText('cases_shared_empty')).toBeInTheDocument();
    fireEvent.click(tab('cases_tab_archived'));
    expect(screen.getByText('empty_archived_cases_message')).toBeInTheDocument();
  });

  it('says the cases could not be loaded', async () => {
    renderPage({
      handlers: {
        'GET /cases': () => {
          throw refusal(500, null);
        }
      }
    });

    expect(await screen.findByText('cases_load_failed')).toBeInTheDocument();
    expect(tab('cases_tab_mine')).toHaveAccessibleName('cases_tab_mine');
  });

  it('shows a case whose PDF is being rendered as ready once it is', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { fake } = renderPage();
    await loaded();
    expect(rowOf('Robots')).toHaveTextContent('cases_status_processing');

    // The poll starts in an effect that may run after the lists show, so
    // each try lets the poll's time pass again (waitFor's own timer is fake
    // too, and would expire).
    for (let attempt = 0; attempt < 3 && !rowOf('Robots').textContent.includes('cases_status_ready'); attempt += 1) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(DOCUMENT_PROCESSING_POLL_MS);
      });
    }
    expect(rowOf('Robots')).toHaveTextContent('cases_status_ready');
    // Robots, and Viejo in Archived.
    expect(fake.callsTo('GET', '/cases/3/document-processing')).toHaveLength(1);
    expect(fake.callsTo('GET', '/cases/5/document-processing')).toHaveLength(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(DOCUMENT_PROCESSING_POLL_MS * 2);
    });
    expect(fake.callsTo('GET', '/cases/3/document-processing')).toHaveLength(1);
  });

  it('remembers its last URL for the case view\'s "← Cases"', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    expect(casesListTarget()).toEqual({ kind: 'react', to: '/cases' });
    renderPage({ path: '/cases?status=shared' });
    await loaded();
    expect(casesListTarget()).toEqual({ kind: 'react', to: '/cases?status=shared' });

    await typeSearch(searchBox(), 'Vac');
    expect(casesListTarget()).toEqual({ kind: 'react', to: '/cases?status=shared&q=Vac' });
    fireEvent.click(tab('cases_tab_archived'));
    expect(casesListTarget()).toEqual({ kind: 'react', to: '/cases?tab=archived' });

    forgetCasesList();
    expect(casesListTarget()).toEqual({ kind: 'react', to: '/cases' });
  });
});
