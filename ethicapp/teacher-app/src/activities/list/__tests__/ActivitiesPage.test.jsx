import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { browserLocation } from '../../../designs/designLinks.js';
import { createDesignsApi } from '../../../designs/api/designsApi.js';
import {
  createFakeClient,
  listedDesign,
  ok,
  refusal,
  renderAt
} from '../../../designs/library/__tests__/designsTestSupport.jsx';
import { createActivitiesApi } from '../../api/activitiesApi.js';
import { listedActivity } from '../../model/__tests__/modelFixtures.js';
import ActivitiesPage from '../ActivitiesPage.jsx';
import { activityClipboard } from '../useActivityRowActions.js';

const NOT_STARTED = listedActivity(1, { name: 'Ética', description: 'Waiting' });
const IN_PROGRESS = listedActivity(2, {
  name: 'Ética',
  description: 'Running',
  status: 'in_progress',
  currentPhase: { number: 2, mode: 'team' },
  participantCount: 14,
  aiServicesEnabled: true
});
const FINISHED = listedActivity(3, { name: 'Ética', description: 'Done', status: 'finished', finishedAt: '2026-12-29T20:30:00Z' });
const ARCHIVED = listedActivity(4, { name: 'Ética', description: 'Old', status: 'finished', archived: true, finishedAt: '2026-12-20T20:30:00Z' });
const BARE = listedActivity(5, { name: 'Ética', description: 'Bare', designId: null, designTitle: null, caseId: null, caseTitle: null, code: '' });

/**
 * The page at `path` over a fake client. GET /activities answers the store,
 * which PATCH /activities/:id/archive changes; `handlers` replace answers.
 */
function renderPage({ activities = [NOT_STARTED, IN_PROGRESS, FINISHED, ARCHIVED], designs = [], path = '/activities', handlers = {} } = {}) {
  const store = { activities: activities.map((activity) => ({ ...activity })) };
  const archiveHandlers = Object.fromEntries(store.activities.map((activity) => [
    `PATCH /activities/${activity.sessionId}/archive`,
    ({ body }) => {
      activity.archived = body.archived;
      return ok({ id: activity.sessionId, archived: body.archived });
    }
  ]));
  const fake = createFakeClient({
    'GET /activities': () => ({ status: 'ok', activities: store.activities.map((activity) => ({ ...activity })) }),
    'GET /designs': () => ok(designs),
    ...archiveHandlers,
    ...handlers
  });
  const services = { activitiesApi: createActivitiesApi(fake.client), designsApi: createDesignsApi(fake.client) };
  const view = renderAt(<ActivitiesPage services={services} />, { path, routePath: '/activities' });
  return { ...view, fake, store };
}

const location = () => screen.getByTestId('location').textContent;
const tabs = () => screen.getByRole('navigation', { name: 'activities_tabs_label' });
const tab = (key) => within(tabs()).getByRole('link', { name: new RegExp(`^${key}`) });
const loaded = () => waitFor(() => expect(tab('activities_tab_ongoing')).toHaveAccessibleName(/\d+$/));
const rowOf = (text) => screen.getByRole('link', { name: new RegExp(text) }).closest('tr');
const menuOf = (row) => within(row).getByRole('button', { name: /^activities_more_actions: / });
const openMenu = (row) => {
  fireEvent.click(menuOf(row));
  return screen.getByRole('menu');
};
const entry = (menu, key) => within(menu).getByRole('menuitem', { name: new RegExp(`^${key}`) });
const notice = () => screen.getAllByRole('status').find((region) => region.classList.contains('activities-notice-region'));

describe('ActivitiesPage', () => {
  beforeEach(() => {
    vi.spyOn(browserLocation, 'assign').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('counts the activities of each tab, and links the head to launching and to the designs', async () => {
    renderPage({ activities: [NOT_STARTED, IN_PROGRESS, FINISHED, ARCHIVED, BARE] });

    expect(screen.getByText('loading')).toBeInTheDocument();
    await loaded();
    expect(screen.getByRole('heading', { level: 2, name: 'activities_page_title' })).toBeInTheDocument();
    expect(tab('activities_tab_ongoing')).toHaveAccessibleName('activities_tab_ongoing 3');
    expect(tab('activities_tab_finished')).toHaveAccessibleName('activities_tab_finished 1');
    expect(tab('activities_tab_archived')).toHaveAccessibleName('activities_tab_archived 1');
    expect(tab('activities_tab_ongoing')).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('link', { name: 'activities_launch' })).toHaveAttribute('href', '/activities/new');
    expect(screen.getByRole('link', { name: /^activities_page_design_link/ })).toHaveAttribute('href', '/designs');
    expect(screen.getByText('activities_order_newest')).toBeInTheDocument();
    // Newest first, and only the tab's activities.
    const titles = screen.getAllByRole('link', { name: /^Ética/ }).map((link) => link.textContent);
    expect(titles).toEqual(['Ética · Bare', 'Ética · Running', 'Ética · Waiting']);
  });

  it('keeps the tab in the URL, and a tab\'s link drops the filters', async () => {
    renderPage({ path: '/activities?q=tica&status=not-started' });
    await loaded();
    expect(screen.getByRole('searchbox', { name: 'activities_search_label' })).toHaveValue('tica');

    fireEvent.click(tab('activities_tab_finished'));
    expect(location()).toBe('/activities?tab=finished');
    expect(tab('activities_tab_finished')).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('searchbox', { name: 'activities_search_label' })).toHaveValue('');
    expect(screen.queryByRole('group', { name: 'activities_filter_label' })).not.toBeInTheDocument();
    expect(rowOf('Done')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Waiting/ })).not.toBeInTheDocument();
    expect(screen.getByText('activities_hint_finished')).toBeInTheDocument();

    fireEvent.click(tab('activities_tab_archived'));
    expect(location()).toBe('/activities?tab=archived');
    expect(within(rowOf('Old')).getByRole('button', { name: 'activities_action_restore' })).toBeInTheDocument();

    fireEvent.click(tab('activities_tab_ongoing'));
    expect(location()).toBe('/activities');
  });

  it('filters En curso by search and status, both in the URL, and clears them', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    renderPage();
    await loaded();

    fireEvent.change(screen.getByRole('searchbox', { name: 'activities_search_label' }), { target: { value: 'Wait' } });
    await act(async () => {
      vi.advanceTimersByTime(300);
    });
    expect(location()).toBe('/activities?q=Wait');
    expect(rowOf('Waiting')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Running/ })).not.toBeInTheDocument();
    expect(screen.getByText('activities_showing[1,1]')).toBeInTheDocument();

    fireEvent.change(screen.getByRole('searchbox', { name: 'activities_search_label' }), { target: { value: '' } });
    await act(async () => {
      vi.advanceTimersByTime(300);
    });
    expect(location()).toBe('/activities');

    const chips = screen.getByRole('group', { name: 'activities_filter_label' });
    expect(within(chips).getByRole('button', { name: /^activities_filter_all/ })).toHaveAttribute('aria-pressed', 'true');
    const notStarted = within(chips).getByRole('button', { name: /^activities_filter_not_started/ });
    expect(notStarted).toHaveTextContent('activities_filter_not_started · 1');
    fireEvent.click(notStarted);
    expect(location()).toBe('/activities?status=not-started');
    expect(notStarted).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByRole('link', { name: /Running/ })).not.toBeInTheDocument();
    expect(screen.getByText('activities_filter_showing_not_started[1,1]')).toBeInTheDocument();

    fireEvent.change(screen.getByRole('searchbox', { name: 'activities_search_label' }), { target: { value: 'nothing' } });
    await act(async () => {
      vi.advanceTimersByTime(300);
    });
    expect(location()).toBe('/activities?status=not-started&q=nothing');
    const noMatches = screen.getByText('activities_filter_no_matches').closest('[role="status"]');
    fireEvent.click(within(noMatches).getByRole('button', { name: 'activities_filter_clear' }));
    expect(location()).toBe('/activities');
    expect(screen.getByRole('searchbox', { name: 'activities_search_label' })).toHaveValue('');
    expect(rowOf('Running')).toBeInTheDocument();
  });

  it('shows twenty rows, and "Mostrar más" twenty more', async () => {
    const many = Array.from({ length: 21 }, (_, index) => listedActivity(index + 1, {
      description: `Section ${index + 1}`,
      time: new Date(Date.UTC(2026, 11, 1, index)).toISOString()
    }));
    renderPage({ activities: many });
    await loaded();

    expect(screen.getAllByRole('row')).toHaveLength(21);
    expect(screen.getByText('activities_showing[20,21]')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'activities_show_more' }));
    expect(screen.getAllByRole('row')).toHaveLength(22);
    expect(screen.getByText('activities_showing[21,21]')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'activities_show_more' })).not.toBeInTheDocument();
    expect(screen.getAllByRole('row')[1]).toHaveTextContent('Section 21');
  });

  it('shows each row\'s case, status, participants, code, visible action and menu', async () => {
    renderPage({ activities: [NOT_STARTED, IN_PROGRESS, BARE] });
    await loaded();

    expect(screen.getAllByRole('columnheader').map((header) => header.textContent)).toEqual([
      'activities_col_activity', 'activities_col_status', 'activities_col_participants', 'activities_col_code',
      'activities_col_launched', 'activities_col_actions'
    ]);
    const waiting = rowOf('Waiting');
    expect(within(waiting).getByRole('link', { name: /Waiting/ })).toHaveAttribute('href', '/activities/1');
    expect(waiting).toHaveTextContent('activities_meta_case Datos de pacientes en la nube');
    expect(waiting).toHaveTextContent('activities_status_not_started');
    expect(waiting).toHaveTextContent('activities_participants_none');
    expect(within(waiting).getByRole('button', { name: 'activities_action_copy_code: k001c' })).toBeInTheDocument();
    expect(within(waiting).getByRole('button', { name: 'activities_action_open_dashboard' })).toBeInTheDocument();

    const running = rowOf('Running');
    expect(running).toHaveTextContent('activity_bar_phase_label[2,3,activity_bar_phase_mode_team]');
    expect(within(running).getByTitle('activities_ai_mark_title')).toHaveTextContent('activities_ai_mark');
    expect(running).toHaveTextContent('activities_participants_other[14]');

    const menu = openMenu(waiting);
    expect(within(menu).getAllByRole('menuitem').map((item) => item.closest('li').dataset.action)).toEqual([
      'copy-code', 'reports', 'view-design', 'view-case'
    ]);
    expect(entry(menu, 'activities_action_view_case')).not.toHaveAttribute('aria-disabled');
    fireEvent.keyDown(menu, { key: 'Escape' });
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();

    const bare = rowOf('Bare');
    expect(within(bare).queryByRole('button', { name: /^activities_action_copy_code/ })).not.toBeInTheDocument();
    const bareMenu = openMenu(bare);
    expect(entry(bareMenu, 'activities_action_copy_code')).toHaveAttribute('aria-disabled', 'true');
    expect(entry(bareMenu, 'activities_action_copy_code')).toHaveTextContent('activities_menu_no_code');
    expect(entry(bareMenu, 'activities_action_view_design')).toHaveTextContent('activities_menu_no_design');
    expect(entry(bareMenu, 'activities_action_view_case')).toHaveTextContent('activities_meta_no_case');
    fireEvent.click(entry(bareMenu, 'activities_action_view_case'));
    expect(screen.getByRole('menu')).toBeInTheDocument();
    expect(browserLocation.assign).not.toHaveBeenCalled();
  });

  it('opens the reports page through the router', async () => {
    renderPage();
    await loaded();

    fireEvent.click(entry(openMenu(rowOf('Waiting')), 'activities_action_reports'));
    expect(location()).toBe('/activities/1/reports');
  });

  it('opens the case through the router', async () => {
    renderPage();
    await loaded();

    fireEvent.click(entry(openMenu(rowOf('Waiting')), 'activities_action_view_case'));
    expect(location()).toBe('/cases/7');
    expect(browserLocation.assign).not.toHaveBeenCalled();
  });

  it('opens the dashboard through the router', async () => {
    renderPage();
    await loaded();

    fireEvent.click(within(rowOf('Waiting')).getByRole('button', { name: 'activities_action_open_dashboard' }));
    expect(location()).toBe('/activities/1');
  });

  it('launches again from Terminadas through the router', async () => {
    renderPage({ path: '/activities?tab=finished' });
    await loaded();

    fireEvent.click(entry(openMenu(rowOf('Done')), 'activities_action_launch_again'));
    expect(location()).toBe('/activities/new/43');
    expect(browserLocation.assign).not.toHaveBeenCalled();
  });

  it('opens the reports page from Terminadas through the router', async () => {
    renderPage({ path: '/activities?tab=finished' });
    await loaded();

    fireEvent.click(within(rowOf('Done')).getByRole('button', { name: 'activities_action_reports' }));
    expect(location()).toBe('/activities/3/reports');
  });

  it('opens the design viewer through the router', async () => {
    renderPage({ path: '/activities?tab=finished' });
    await loaded();

    fireEvent.click(entry(openMenu(rowOf('Done')), 'activities_action_view_design'));
    expect(location()).toBe('/designs/43');
  });

  it('copies the code from its button and from the menu, and says so', async () => {
    const writeText = vi.spyOn(activityClipboard, 'writeText').mockResolvedValue(undefined);
    renderPage();
    await loaded();

    fireEvent.click(within(rowOf('Waiting')).getByRole('button', { name: 'activities_action_copy_code: k001c' }));
    await waitFor(() => expect(notice()).toHaveTextContent('activities_notice_code_copied'));
    expect(writeText).toHaveBeenLastCalledWith('k001c');

    fireEvent.click(within(notice()).getByRole('button', { name: 'activities_notice_dismiss' }));
    expect(notice()).toBeEmptyDOMElement();

    fireEvent.click(entry(openMenu(rowOf('Running')), 'activities_action_copy_code'));
    await waitFor(() => expect(notice()).toHaveTextContent('activities_notice_code_copied'));
    expect(writeText).toHaveBeenLastCalledWith('k002c');

    writeText.mockRejectedValueOnce(new Error('denied'));
    fireEvent.click(within(rowOf('Waiting')).getByRole('button', { name: 'activities_action_copy_code: k001c' }));
    await waitFor(() => expect(notice()).toHaveTextContent('activities_notice_copy_failed'));
  });

  it('archives a finished activity, undoes it in place, and opens Archivadas from the notice', async () => {
    const { fake } = renderPage({ path: '/activities?tab=finished' });
    await loaded();

    fireEvent.click(entry(openMenu(rowOf('Done')), 'activities_action_archive'));
    await waitFor(() => expect(notice()).toHaveTextContent('activities_notice_archived[Ética · Done]'));
    expect(fake.callsTo('PATCH', '/activities/3/archive').map((call) => call.body)).toEqual([{ archived: true }]);
    expect(screen.queryByRole('link', { name: /Done/ })).not.toBeInTheDocument();
    expect(tab('activities_tab_archived')).toHaveAccessibleName('activities_tab_archived 2');

    fireEvent.click(within(notice()).getByRole('button', { name: 'activities_notice_undo' }));
    await waitFor(() => expect(notice()).toHaveTextContent('activities_notice_restored[Ética · Done]'));
    expect(fake.callsTo('PATCH', '/activities/3/archive').map((call) => call.body)).toEqual([{ archived: true }, { archived: false }]);
    expect(rowOf('Done')).toBeInTheDocument();
    // On Terminadas the notice has no "Ver en Terminadas".
    expect(within(notice()).queryByRole('button', { name: 'activities_notice_show_finished' })).not.toBeInTheDocument();

    fireEvent.click(entry(openMenu(rowOf('Done')), 'activities_action_archive'));
    await waitFor(() => expect(notice()).toHaveTextContent('activities_notice_archived'));
    fireEvent.click(within(notice()).getByRole('button', { name: 'activities_notice_show_archived' }));
    expect(location()).toBe('/activities?tab=archived');
    expect(rowOf('Done')).toBeInTheDocument();
    expect(notice()).toBeEmptyDOMElement();
  });

  it('restores an archived activity, and opens Terminadas from the notice', async () => {
    renderPage({ path: '/activities?tab=archived&q=Old' });
    await loaded();

    fireEvent.click(within(rowOf('Old')).getByRole('button', { name: 'activities_action_restore' }));
    await waitFor(() => expect(notice()).toHaveTextContent('activities_notice_restored[Ética · Old]'));
    expect(within(notice()).queryByRole('button', { name: 'activities_notice_undo' })).not.toBeInTheDocument();
    fireEvent.click(within(notice()).getByRole('button', { name: 'activities_notice_show_finished' }));
    expect(location()).toBe('/activities?tab=finished');
    expect(rowOf('Old')).toBeInTheDocument();
  });

  it('keeps a second action from running while the row is busy', async () => {
    let answer;
    const { fake } = renderPage({
      path: '/activities?tab=finished',
      handlers: { 'PATCH /activities/3/archive': () => new Promise((resolve) => { answer = resolve; }) }
    });
    await loaded();

    fireEvent.click(entry(openMenu(rowOf('Done')), 'activities_action_archive'));
    await waitFor(() => expect(within(rowOf('Done')).getByRole('button', { name: 'activities_action_reports' })).toBeDisabled());
    expect(menuOf(rowOf('Done'))).toBeDisabled();
    expect(fake.callsTo('PATCH', '/activities/3/archive')).toHaveLength(1);

    await act(async () => answer(ok({ id: 3, archived: true })));
    await waitFor(() => expect(notice()).toHaveTextContent('activities_notice_archived'));
  });

  it('reloads the list when the server says the activity is not finished, and says why', async () => {
    const { fake } = renderPage({
      path: '/activities?tab=finished',
      handlers: {
        'PATCH /activities/3/archive': () => {
          throw refusal(409, 'ACTIVITY_NOT_FINISHED');
        }
      }
    });
    await loaded();

    fireEvent.click(entry(openMenu(rowOf('Done')), 'activities_action_archive'));
    await waitFor(() => expect(notice()).toHaveTextContent('activities_notice_archive_not_finished'));
    expect(fake.callsTo('GET', '/activities')).toHaveLength(2);
    expect(rowOf('Done')).toBeInTheDocument();
  });

  it('says a restore failed, without reloading the list', async () => {
    const { fake } = renderPage({
      path: '/activities?tab=archived',
      handlers: {
        'PATCH /activities/4/archive': () => {
          throw refusal(500, null);
        }
      }
    });
    await loaded();

    fireEvent.click(within(rowOf('Old')).getByRole('button', { name: 'activities_action_restore' }));
    await waitFor(() => expect(notice()).toHaveTextContent('activities_notice_restore_failed'));
    expect(fake.callsTo('GET', '/activities')).toHaveLength(1);
  });

  it('shows a failed load with a retry, not the empty page', async () => {
    let fail = true;
    const { fake } = renderPage({
      handlers: {
        'GET /activities': () => {
          if (fail) {
            throw refusal(500, null);
          }
          return { status: 'ok', activities: [NOT_STARTED] };
        }
      }
    });

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('activities_load_failed');
    expect(screen.queryByRole('region', { name: 'activities_empty_page_title' })).not.toBeInTheDocument();
    expect(tab('activities_tab_ongoing')).toHaveAccessibleName('activities_tab_ongoing');
    expect(fake.callsTo('GET', '/designs')).toHaveLength(0);

    fail = false;
    fireEvent.click(within(alert).getByRole('button', { name: 'activities_load_retry' }));
    await loaded();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(rowOf('Waiting')).toBeInTheDocument();
  });

  it('shows a teacher with no activities and no ready design the two steps to a first activity', async () => {
    renderPage({ activities: [], designs: [] });
    await loaded();

    const empty = screen.getByRole('region', { name: 'activities_empty_page_title' });
    expect(empty).toHaveTextContent('activities_empty_page_intro');
    const steps = within(within(empty).getByRole('list', { name: 'activities_empty_page_steps_label' })).getAllByRole('listitem');
    expect(steps).toHaveLength(2);
    expect(within(steps[0]).getByRole('link', { name: 'designs_new' })).toHaveAttribute('href', '/designs/new');
    expect(within(steps[1]).getByRole('link', { name: 'activities_launch' })).toHaveAttribute('href', '/activities/new');
    expect(screen.queryByRole('searchbox')).not.toBeInTheDocument();

    // The other tabs say they are empty.
    fireEvent.click(tab('activities_tab_finished'));
    expect(screen.queryByRole('region', { name: 'activities_empty_page_title' })).not.toBeInTheDocument();
    expect(screen.getByText('activities_empty_finished')).toBeInTheDocument();
  });

  it('shows only the launch step to a teacher with a design ready to launch', async () => {
    const { fake } = renderPage({ activities: [], designs: [listedDesign({ id: 9 })] });
    await loaded();

    const empty = screen.getByRole('region', { name: 'activities_empty_page_title' });
    expect(within(empty).getAllByRole('listitem')).toHaveLength(1);
    expect(within(empty).queryByRole('link', { name: 'designs_new' })).not.toBeInTheDocument();
    expect(fake.callsTo('GET', '/designs')).toHaveLength(1);
  });

  it('keeps the design step when the designs cannot be loaded', async () => {
    renderPage({ activities: [], handlers: { 'GET /designs': () => { throw refusal(500, null); } } });
    await loaded();

    expect(within(screen.getByRole('region', { name: 'activities_empty_page_title' })).getAllByRole('listitem')).toHaveLength(2);
  });

  it('says En curso is empty when the teacher has activities in other tabs, without reading the designs', async () => {
    const { fake } = renderPage({ activities: [FINISHED] });
    await loaded();

    expect(screen.queryByRole('region', { name: 'activities_empty_page_title' })).not.toBeInTheDocument();
    expect(screen.getByText('activities_empty_ongoing')).toBeInTheDocument();
    expect(fake.callsTo('GET', '/designs')).toHaveLength(0);
  });
});
