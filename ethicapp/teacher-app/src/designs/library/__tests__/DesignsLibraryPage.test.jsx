import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { browserLocation } from '../../designLinks.js';
import DesignsLibraryPage from '../DesignsLibraryPage.jsx';
import {
  createFakeClient,
  listedDesign,
  ok,
  refusal,
  renderAt,
  servicesOver
} from './designsTestSupport.jsx';

function renderLibrary({ designs = [], activities = [], path = '/designs', handlers = {} } = {}) {
  const store = { designs: [...designs] };
  const fake = createFakeClient({
    'GET /designs': () => ok([...store.designs]),
    'GET /activities': () => ({ status: 'ok', activities }),
    ...handlers
  });
  const view = renderAt(<DesignsLibraryPage services={servicesOver(fake.client)} />, { path });
  return { ...view, fake, store };
}

const location = () => screen.getByTestId('location').textContent;
const tabs = () => screen.getByRole('navigation', { name: 'designs_tabs_label' });
const tab = (key) => within(tabs()).getByRole('link', { name: new RegExp(`^${key}`) });
const rowOf = (title) => screen.getByRole('link', { name: title, exact: true }).closest('tr');
const loaded = () => waitFor(() => expect(tab('designs_tab_mine')).toHaveAccessibleName(/\d+$/));

describe('DesignsLibraryPage', () => {
  beforeEach(() => {
    vi.spyOn(browserLocation, 'assign').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('counts the teacher\'s, the shared and the archived designs in its tabs', async () => {
    renderLibrary({
      designs: [
        listedDesign({ id: 1, title: 'Mine' }),
        listedDesign({ id: 2, title: 'Old one', archived: true }),
        listedDesign({ id: 3, title: 'Theirs', userOwned: false, visibility: 'public', authorName: 'Ana Pérez' })
      ]
    });

    await loaded();
    expect(screen.getByRole('heading', { level: 2, name: 'designs_page_title' })).toBeInTheDocument();
    expect(tab('designs_tab_mine')).toHaveAccessibleName('designs_tab_mine 1');
    expect(tab('designs_tab_shared')).toHaveAccessibleName('designs_tab_shared 1');
    expect(tab('designs_tab_archived')).toHaveAccessibleName('designs_tab_archived 1');
    expect(tab('designs_tab_mine')).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('link', { name: 'Mine', exact: true })).toHaveAttribute('href', '/home#!/designs/1');
    expect(screen.queryByRole('link', { name: 'Old one' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: /designs_page_launch_link/ })).toHaveAttribute('href', '/home#!/activities/new');
  });

  it('shows each design\'s phases, case, status, share switch and visible action', async () => {
    renderLibrary({
      designs: [
        listedDesign({ id: 1, title: 'Ready', phases: 1, caseId: 5, associatedCase: { id: 5, title: 'The case' } }),
        listedDesign({ id: 2, title: 'Broken', complete: false }),
        listedDesign({ id: 3, title: 'Launched', inUse: true }),
        listedDesign({ id: 4, title: 'Ranking', available: false })
      ],
      activities: [{ id: 30, designId: 3 }]
    });
    await loaded();

    const ready = rowOf('Ready');
    expect(ready).toHaveTextContent('launch_wizard_phases_one[1] · launch_wizard_case_label The case');
    expect(ready).toHaveTextContent('designs_status_ready');
    expect(within(ready).getByRole('switch', { name: 'designs_share_switch_label: Ready' })).not.toBeChecked();
    expect(within(ready).getByRole('button', { name: 'designs_action_edit', exact: true })).toBeInTheDocument();

    const broken = rowOf('Broken');
    expect(broken).toHaveTextContent('designs_status_errors');
    expect(broken).toHaveTextContent('designs_no_case');
    expect(within(broken).getByRole('button', { name: 'designs_action_fix', exact: true })).toBeInTheDocument();
    expect(within(broken).getByRole('switch')).toBeDisabled();
    expect(within(broken).getByRole('switch')).toHaveAccessibleDescription('designs_sharing_disabled_errors');

    expect(rowOf('Launched')).toHaveTextContent('designs_status_in_use_one[1]');
    expect(within(rowOf('Ranking')).getByRole('button', { name: 'designs_action_view', exact: true })).toBeInTheDocument();
    expect(rowOf('Ranking')).toHaveTextContent('designs_unavailable_tooltip');

    fireEvent.click(within(ready).getByRole('button', { name: 'designs_action_edit', exact: true }));
    expect(browserLocation.assign).toHaveBeenCalledWith('/home#!/designs/1/edit');
  });

  it('keeps the tab in the URL, and its links drop the filters', async () => {
    renderLibrary({
      path: '/designs?q=abc&status=errors',
      designs: [listedDesign({ id: 1, title: 'Mine' }), listedDesign({ id: 2, title: 'Kept', archived: true })]
    });
    await loaded();

    fireEvent.click(tab('designs_tab_shared'));
    expect(location()).toBe('/designs?tab=shared');
    expect(tab('designs_tab_shared')).toHaveAttribute('aria-current', 'page');
    expect(screen.getByText('designs_shared_banner_copy')).toBeInTheDocument();
    expect(screen.getByText('designs_shared_empty')).toBeInTheDocument();

    fireEvent.click(tab('designs_tab_archived'));
    expect(location()).toBe('/designs?tab=archived');
    expect(within(rowOf('Kept')).getByRole('button', { name: 'designs_action_restore', exact: true })).toBeInTheDocument();

    fireEvent.click(tab('designs_tab_mine'));
    expect(location()).toBe('/designs');
    expect(screen.getByRole('link', { name: 'Mine', exact: true })).toBeInTheDocument();
  });

  it('filters "My designs" by search and status, both kept in the URL', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    renderLibrary({
      designs: [
        listedDesign({ id: 1, title: 'Ética ready' }),
        listedDesign({ id: 2, title: 'Ética broken', complete: false }),
        listedDesign({ id: 3, title: 'Other' })
      ]
    });
    await loaded();

    fireEvent.change(screen.getByRole('searchbox', { name: 'designs_search_label' }), { target: { value: 'etica' } });
    await act(async () => {
      vi.advanceTimersByTime(300);
    });
    expect(location()).toBe('/designs?q=etica');
    expect(screen.queryByRole('link', { name: 'Other' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Ética ready' })).toBeInTheDocument();

    const chips = screen.getByRole('group', { name: 'designs_filters_label' });
    const errorsChip = within(chips).getByRole('button', { name: /^designs_filter_errors/ });
    expect(errorsChip).toHaveTextContent('designs_filter_errors · 1');
    fireEvent.click(errorsChip);
    expect(location()).toBe('/designs?q=etica&status=errors');
    expect(errorsChip).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByRole('link', { name: 'Ética ready' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Ética broken' })).toBeInTheDocument();

    fireEvent.change(screen.getByRole('searchbox', { name: 'designs_search_label' }), { target: { value: 'nothing' } });
    await act(async () => {
      vi.advanceTimersByTime(300);
    });
    expect(screen.getByText('designs_no_matches')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'designs_clear_filters' }));
    expect(location()).toBe('/designs');
    expect(screen.getByRole('searchbox', { name: 'designs_search_label' })).toHaveValue('');
    expect(screen.getAllByRole('row')).toHaveLength(4);
  });

  it('opens filtered from a URL with a search and a status', async () => {
    renderLibrary({
      path: '/designs?q=ready&status=ready',
      designs: [listedDesign({ id: 1, title: 'ready one' }), listedDesign({ id: 2, title: 'ready broken', complete: false })]
    });
    await loaded();

    expect(screen.getByRole('searchbox', { name: 'designs_search_label' })).toHaveValue('ready');
    expect(screen.getByRole('button', { name: /^designs_filter_ready/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('link', { name: 'ready one' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'ready broken' })).not.toBeInTheDocument();
  });

  it('shows twenty rows, then more with "Show more"', async () => {
    renderLibrary({ designs: Array.from({ length: 25 }, (_, index) => listedDesign({ id: index + 1 })) });
    await loaded();

    expect(screen.getAllByRole('row')).toHaveLength(21);
    expect(screen.getByText(/designs_showing\[20,25\]/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'designs_show_more' }));
    expect(screen.getAllByRole('row')).toHaveLength(26);
    expect(screen.queryByRole('button', { name: 'designs_show_more' })).not.toBeInTheDocument();
  });

  it('duplicates a design and offers to edit the copy', async () => {
    const { fake, store } = renderLibrary({
      designs: [listedDesign({ id: 1, title: 'Source' })],
      handlers: {
        'POST /designs/1/duplicate': () => {
          store.designs.unshift(listedDesign({ id: 9, title: 'Source (copy)' }));
          return { status: 'ok', id: 9 };
        }
      }
    });
    await loaded();

    fireEvent.click(screen.getByRole('button', { name: 'designs_more_actions: Source' }));
    const entries = screen.getAllByRole('menuitem').map((entry) => entry.textContent);
    expect(entries).toEqual([
      'designs_action_view',
      'designs_action_duplicate',
      'designs_action_archive',
      'designs_action_delete'
    ]);
    fireEvent.click(screen.getByRole('menuitem', { name: 'designs_action_duplicate' }));

    const notice = await screen.findByText('designs_notice_duplicated[Source (copy)]');
    expect(notice.closest('[role="status"]')).toBeInTheDocument();
    expect(fake.callsTo('POST', '/designs/1/duplicate')).toHaveLength(1);
    expect(screen.getByRole('link', { name: 'Source (copy)' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'designs_notice_edit_copy' }));
    expect(browserLocation.assign).toHaveBeenCalledWith('/home#!/designs/9/edit');
    expect(screen.queryByText('designs_notice_duplicated[Source (copy)]')).not.toBeInTheDocument();
  });

  it('archives a design with undo, and restores it from Archived', async () => {
    const { fake, store } = renderLibrary({
      designs: [listedDesign({ id: 1, title: 'Shelved' })],
      handlers: {
        'PATCH /designs/1/archive': ({ body }) => {
          store.designs = store.designs.map((design) => ({ ...design, archived: body.archived }));
          return ok({ id: 1, archived: body.archived });
        }
      }
    });
    await loaded();

    fireEvent.click(screen.getByRole('button', { name: 'designs_more_actions: Shelved' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'designs_action_archive' }));
    await screen.findByText('designs_notice_archived[Shelved]');
    await waitFor(() => expect(screen.queryByRole('link', { name: 'Shelved' })).not.toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: 'designs_notice_undo' }));
    await screen.findByText('designs_notice_restored[Shelved]');
    expect(await screen.findByRole('link', { name: 'Shelved' })).toBeInTheDocument();
    expect(fake.callsTo('PATCH', '/designs/1/archive').map((call) => call.body)).toEqual([
      { archived: true },
      { archived: false }
    ]);
  });

  it('asks before deleting, and can archive instead', async () => {
    const { fake, store } = renderLibrary({
      designs: [listedDesign({ id: 1, title: 'Doomed' })],
      handlers: {
        'PATCH /designs/1/archive': ({ body }) => {
          store.designs = store.designs.map((design) => ({ ...design, archived: body.archived }));
          return ok({ id: 1, archived: body.archived });
        },
        'DELETE /designs/1': () => {
          store.designs = [];
          return { status: 'ok' };
        }
      }
    });
    await loaded();

    const openDelete = () => {
      fireEvent.click(screen.getByRole('button', { name: 'designs_more_actions: Doomed' }));
      fireEvent.click(screen.getByRole('menuitem', { name: 'designs_action_delete' }));
      return screen.getByRole('dialog', { name: 'designs_delete_dialog_title[Doomed]' });
    };

    let dialog = openDelete();
    expect(dialog).toHaveTextContent('designs_delete_dialog_body');
    const cancel = within(dialog).getAllByRole('button', { name: 'cancel' }).at(-1);
    expect(cancel).toHaveFocus();
    fireEvent.click(cancel);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(fake.callsTo('DELETE', '/designs/1')).toHaveLength(0);

    dialog = openDelete();
    fireEvent.click(within(dialog).getByRole('button', { name: 'designs_delete_dialog_archive' }));
    await screen.findByText('designs_notice_archived[Doomed]');

    fireEvent.click(tab('designs_tab_archived'));
    await screen.findByRole('link', { name: 'Doomed' });
    dialog = openDelete();
    expect(within(dialog).queryByRole('button', { name: 'designs_delete_dialog_archive' })).not.toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'designs_delete_dialog_confirm' }));
    await screen.findByText('designs_notice_deleted[Doomed]');
    await waitFor(() => expect(screen.queryByRole('link', { name: 'Doomed' })).not.toBeInTheDocument());
  });

  it('says why a delete failed', async () => {
    renderLibrary({
      designs: [listedDesign({ id: 1, title: 'Taken' })],
      handlers: {
        'DELETE /designs/1': () => {
          throw refusal(409, 'DESIGN_IN_USE');
        }
      }
    });
    await loaded();

    fireEvent.click(screen.getByRole('button', { name: 'designs_more_actions: Taken' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'designs_action_delete' }));
    fireEvent.click(screen.getByRole('button', { name: 'designs_delete_dialog_confirm' }));
    expect(await screen.findByText('design_delete_in_use')).toBeInTheDocument();
  });

  it('keeps Delete disabled, with its reason, for a design in use', async () => {
    renderLibrary({
      designs: [listedDesign({ id: 1, title: 'Busy', inUse: true })],
      activities: [{ id: 50, designId: 1 }, { id: 51, designid: 1 }]
    });
    await loaded();

    expect(rowOf('Busy')).toHaveTextContent('designs_status_in_use_other[2]');
    fireEvent.click(screen.getByRole('button', { name: 'designs_more_actions: Busy' }));
    const entry = screen.getByRole('menuitem', { name: /^designs_action_delete/ });
    expect(entry).toHaveAttribute('aria-disabled', 'true');
    expect(entry).toHaveTextContent('designs_delete_in_use_other[2]');
    fireEvent.click(entry);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('closes the row menu with Escape, giving the focus back to its toggle', async () => {
    renderLibrary({ designs: [listedDesign({ id: 1, title: 'Menu' })] });
    await loaded();

    const toggle = screen.getByRole('button', { name: 'designs_more_actions: Menu' });
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getAllByRole('menuitem')[0]).toHaveFocus();
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'ArrowDown' });
    expect(screen.getAllByRole('menuitem')[1]).toHaveFocus();
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(toggle).toHaveFocus();
  });

  it('imports a design another teacher shares, and marks it imported', async () => {
    const shared = listedDesign({
      id: 3,
      title: 'Shared one',
      userOwned: false,
      visibility: 'public',
      authorName: 'Ana Pérez',
      licenseCode: 'CC-BY-SA-4.0'
    });
    const closed = listedDesign({ id: 4, title: 'Closed', userOwned: false, visibility: 'public', importable: false });
    const { store } = renderLibrary({
      path: '/designs?tab=shared',
      designs: [shared, closed],
      handlers: {
        'POST /designs/3/duplicate': () => {
          store.designs = [listedDesign({ id: 12, title: 'Shared one', importedFromDesignId: 3 }), ...store.designs];
          return { status: 'ok', id: 12 };
        }
      }
    });
    await loaded();

    const row = rowOf('Shared one');
    expect(row).toHaveTextContent('Ana Pérez');
    expect(row).toHaveTextContent('CC-BY-SA-4.0');
    const closedButton = within(rowOf('Closed')).getByRole('button', { name: /designs_action_import/ });
    expect(closedButton).toBeDisabled();
    expect(closedButton).toHaveAccessibleDescription('designs_import_case_not_public');

    fireEvent.click(screen.getByRole('button', { name: 'designs_action_import: Shared one' }));
    await screen.findByText('designs_notice_imported[Shared one]');
    expect(rowOf('Shared one')).toHaveTextContent('designs_imported');
    expect(screen.getByRole('link', { name: 'designs_view_copy: Shared one' })).toHaveAttribute('href', '/home#!/designs/12');

    fireEvent.click(screen.getByRole('button', { name: 'designs_show_in_mine' }));
    expect(location()).toBe('/designs');
    expect(await screen.findByRole('link', { name: 'Shared one' })).toBeInTheDocument();
  });

  it('says when a shared design can no longer be imported', async () => {
    renderLibrary({
      path: '/designs?tab=shared',
      designs: [listedDesign({ id: 3, title: 'Gone private', userOwned: false, visibility: 'public' })],
      handlers: {
        'POST /designs/3/duplicate': () => {
          throw refusal(409, 'DESIGN_CASE_NOT_IMPORTABLE');
        }
      }
    });
    await loaded();

    fireEvent.click(screen.getByRole('button', { name: 'designs_action_import: Gone private' }));
    expect(await screen.findByText('design_import_blocked_by_case')).toBeInTheDocument();
  });

  it('says when the designs could not be loaded', async () => {
    renderLibrary({
      handlers: {
        'GET /designs': () => {
          throw refusal(500, null);
        }
      }
    });

    expect(await screen.findByText('designs_load_failed')).toBeInTheDocument();
  });

  it('publishes a private case once for the designs that use it', async () => {
    const privateCase = { id: 5, title: 'Shared case', visibility: 'private', licenseCode: 'CC-BY-4.0' };
    const server = { caseVisibility: 'private' };
    const toggle = (id) => () => {
      if (server.caseVisibility !== 'public') {
        throw refusal(409, 'CASE_VISIBILITY_REQUIRED');
      }
      return ok({ id, visibility: 'public', public: true });
    };
    const { fake } = renderLibrary({
      designs: [
        listedDesign({ id: 1, title: 'First', caseId: 5, associatedCase: privateCase }),
        listedDesign({ id: 2, title: 'Second', caseId: 5, associatedCase: privateCase })
      ],
      handlers: {
        'PATCH /designs/1/toggle_public': toggle(1),
        'PATCH /designs/2/toggle_public': toggle(2),
        'GET /cases/5': () => ok({ ...privateCase, visibility: server.caseVisibility }),
        'GET /licenses': () => ok([{ code: 'CC-BY-4.0', name: 'CC BY 4.0' }]),
        'PATCH /cases/5/sharing': ({ body }) => {
          server.caseVisibility = body.visibility;
          return ok({ id: 5, ...body });
        }
      }
    });
    await loaded();

    fireEvent.click(screen.getByRole('switch', { name: 'designs_share_switch_label: First' }));
    const dialog = await screen.findByRole('dialog', { name: 'case_publication_settings_modal_title' });
    fireEvent.change(await within(dialog).findByRole('combobox', { name: 'visibility' }), { target: { value: 'public' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'save_and_publish_design' }));
    await waitFor(() => expect(screen.getByRole('switch', { name: 'designs_share_switch_label: First' })).toBeChecked());

    fireEvent.click(screen.getByRole('switch', { name: 'designs_share_switch_label: Second' }));
    await waitFor(() => expect(screen.getByRole('switch', { name: 'designs_share_switch_label: Second' })).toBeChecked());
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(fake.callsTo('PATCH', '/cases/5/sharing')).toHaveLength(1);
  });
});
