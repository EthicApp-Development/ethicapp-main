import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { browserLocation } from '../../designs/designLinks.js';
import { createDesignsApi } from '../../designs/api/designsApi.js';
import {
  createFakeClient,
  listedDesign,
  ok,
  refusal,
  renderAt
} from '../../designs/library/__tests__/designsTestSupport.jsx';
import { createActivitiesApi } from '../../activities/api/activitiesApi.js';
import { listedActivity } from '../../activities/model/__tests__/modelFixtures.js';
import { activityClipboard } from '../../activities/list/useActivityRowActions.js';
import TeacherHomePage from '../TeacherHomePage.jsx';

// The teacher's home (#1584): the launcher's cards, then "Actividades en
// curso" and "Terminadas recientemente" over a fake API client. The browser
// tests are e2e/teacher/tests/home.spec.js.

// Seven activities not finished, one in progress, launched one day apart,
// "Ongoing 7" the newest; four finished, "Finished 4" the newest; one
// archived.
const ONGOING = Array.from({ length: 7 }, (_, index) => listedActivity(index + 1, {
  name: 'Ética',
  description: `Ongoing ${index + 1}`,
  time: `2026-12-${String(10 + index).padStart(2, '0')}T15:00:00Z`,
  ...(index === 6 ? { status: 'in_progress', currentPhase: { number: 1, mode: 'individual' } } : {})
}));
const FINISHED = Array.from({ length: 4 }, (_, index) => listedActivity(index + 11, {
  name: 'Ética',
  description: `Finished ${index + 1}`,
  status: 'finished',
  finishedAt: `2026-12-2${index}T20:30:00Z`
}));
const ARCHIVED = listedActivity(21, {
  name: 'Ética', description: 'Archived', status: 'finished', archived: true, finishedAt: '2026-12-01T20:30:00Z'
});
const ALL = [...ONGOING, ...FINISHED, ARCHIVED];

/**
 * The home over a fake client. GET /activities answers the store, which
 * PATCH /activities/:id/archive changes; `handlers` replace answers.
 */
function renderHome({ activities = ALL, designs = [], handlers = {} } = {}) {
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
  const view = renderAt(<TeacherHomePage services={services} />, { path: '/', routePath: '/' });
  return { ...view, fake, store };
}

const location = () => screen.getByTestId('location').textContent;
const ongoingSection = () => screen.getByRole('region', { name: 'home_activities_ongoing_title' });
const finishedSection = () => screen.queryByRole('region', { name: 'home_activities_finished_title' });
const loaded = () => waitFor(() => expect(screen.queryByText('loading')).not.toBeInTheDocument());
const bodyRows = (section) => within(section).getAllByRole('row').slice(1);
const rowOf = (text) => screen.getByRole('link', { name: new RegExp(text) }).closest('tr');
const openMenu = (row) => {
  fireEvent.click(within(row).getByRole('button', { name: /^activities_more_actions: / }));
  return screen.getByRole('menu');
};
const entry = (menu, key) => within(menu).getByRole('menuitem', { name: new RegExp(`^${key}`) });
const notice = () => screen.getAllByRole('status').find((region) => region.classList.contains('activities-notice-region'));

describe('TeacherHomePage', () => {
  beforeEach(() => {
    vi.spyOn(browserLocation, 'assign').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('shows the title, the intro and the six cards, which lead to the React pages', async () => {
    renderHome();

    expect(screen.getByRole('heading', { level: 2, name: 'teacher_workbench' })).toBeInTheDocument();
    expect(screen.getByText('teacher_workbench_intro')).toBeInTheDocument();
    const cards = within(screen.getByRole('list', { name: 'teacher_workbench' })).getAllByRole('link');
    expect(cards.map((card) => [card.textContent, card.getAttribute('href')])).toEqual([
      ['create_case', '/cases/new'],
      ['search_cases', '/cases'],
      ['design_activity', '/designs/new'],
      ['search_designs', '/designs'],
      ['launch_activity', '/activities/new'],
      ['view_activities', '/activities']
    ]);
    // The app's own photos: Vitest resolves an imported file to its source
    // path, where the build gives /teacher/assets/<name>-<hash>.jpg (#1621).
    expect(cards[0].querySelector('img')).toHaveAttribute('src', '/src/assets/images/cards/create-case.jpg');
    expect(cards[5].querySelector('img')).toHaveAttribute('src', '/src/assets/images/cards/search-activities.jpg');
    await loaded();

    fireEvent.click(cards[3]);
    expect(location()).toBe('/designs');
  });

  it('lists the five newest activities in progress, with their counts and links to the Activities page', async () => {
    renderHome();

    expect(within(ongoingSection()).getByText('loading')).toBeInTheDocument();
    await loaded();
    const ongoing = ongoingSection();
    const rows = bodyRows(ongoing);
    expect(rows).toHaveLength(5);
    expect(within(rows[0]).getByRole('link', { name: /Ongoing 7/ })).toHaveAttribute('href', '/activities/7');
    expect(within(rows[4]).getByRole('link', { name: /Ongoing 3/ })).toBeInTheDocument();
    expect(within(ongoing).getByRole('table')).toHaveAccessibleName('home_activities_ongoing_title');
    expect(within(ongoing).getByRole('button', { name: `activities_action_copy_code: ${ONGOING[6].code}` })).toBeInTheDocument();
    expect(within(ongoing).getByText('activities_order_newest')).toBeInTheDocument();
    expect(within(ongoing).getByText('activities_showing[5,7]')).toBeInTheDocument();

    const count = within(ongoing).getByRole('link', { name: 'home_activities_ongoing_count_title[7]' });
    expect(count).toHaveTextContent(/^7$/);
    expect(count).toHaveAttribute('href', '/activities');
    const notStarted = within(ongoing).getByRole('link', { name: 'activities_filter_not_started 6' });
    expect(notStarted).toHaveAttribute('href', '/activities?status=not-started');
    expect(within(ongoing).getByRole('link', { name: /^home_activities_view_ongoing_other\[7\]/ }))
      .toHaveAttribute('href', '/activities');

    fireEvent.click(notStarted);
    expect(location()).toBe('/activities?status=not-started');
  });

  it('lists the three newest finished activities, leaving the archived ones out', async () => {
    renderHome();
    await loaded();

    const finished = finishedSection();
    const rows = bodyRows(finished);
    expect(rows).toHaveLength(3);
    expect(within(rows[0]).getByRole('link', { name: /Finished 4/ })).toBeInTheDocument();
    expect(within(rows[2]).getByRole('link', { name: /Finished 2/ })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Archived/ })).not.toBeInTheDocument();
    expect(within(finished).getByText('activities_showing[3,4]')).toBeInTheDocument();
    // The bare count and "Ver las 4 terminadas →" share the name.
    const [count, viewAll] = within(finished).getAllByRole('link', { name: 'home_activities_view_finished_other[4]' });
    expect(count).toHaveTextContent(/^4$/);
    expect(count).toHaveAttribute('href', '/activities?tab=finished');
    expect(viewAll).toHaveTextContent(/^home_activities_view_finished_other\[4\]/);
    expect(viewAll).toHaveAttribute('href', '/activities?tab=finished');
  });

  it('names one activity in progress or finished in the singular, and leaves "Sin iniciar" out without any', async () => {
    renderHome({ activities: [ONGOING[6], FINISHED[0]] });
    await loaded();

    // The bare count and "Ver la actividad en curso →" share the name.
    const [count, viewAll] = within(ongoingSection()).getAllByRole('link', { name: 'home_activities_view_ongoing_one[1]' });
    expect(count).toHaveTextContent(/^1$/);
    expect(viewAll).toHaveTextContent(/^home_activities_view_ongoing_one\[1\]/);
    expect(within(ongoingSection()).queryByRole('link', { name: /^activities_filter_not_started/ })).not.toBeInTheDocument();
    expect(within(finishedSection()).getAllByRole('link', { name: /^home_activities_view_finished_one\[1\]/ })).toHaveLength(2);
  });

  it('opens the dashboard and the reports page from a row through the router', async () => {
    renderHome();
    await loaded();

    fireEvent.click(within(rowOf('Finished 4')).getByRole('button', { name: 'activities_action_reports' }));
    expect(location()).toBe('/activities/14/reports');
  });

  it('opens the dashboard from an ongoing row\'s visible action', async () => {
    renderHome();
    await loaded();

    fireEvent.click(within(rowOf('Ongoing 7')).getByRole('button', { name: 'activities_action_open_dashboard' }));
    expect(location()).toBe('/activities/7');
  });

  it('copies a code and says so', async () => {
    const writeText = vi.spyOn(activityClipboard, 'writeText').mockResolvedValue();
    renderHome();
    await loaded();

    fireEvent.click(within(ongoingSection()).getByRole('button', { name: `activities_action_copy_code: ${ONGOING[6].code}` }));
    await waitFor(() => expect(notice()).toHaveTextContent('activities_notice_code_copied'));
    expect(writeText).toHaveBeenCalledWith(ONGOING[6].code);
  });

  it('archives a finished activity, moves the next one up, undoes it, and opens Archivadas from the notice', async () => {
    const { fake } = renderHome();
    await loaded();

    fireEvent.click(entry(openMenu(rowOf('Finished 4')), 'activities_action_archive'));
    await waitFor(() => expect(notice()).toHaveTextContent('activities_notice_archived[Ética · Finished 4]'));
    expect(fake.callsTo('PATCH', '/activities/14/archive').map((call) => call.body)).toEqual([{ archived: true }]);
    expect(screen.queryByRole('link', { name: /Finished 4/ })).not.toBeInTheDocument();
    expect(bodyRows(finishedSection()).map((row) => row.querySelector('.activities-row-description').textContent))
      .toEqual([' · Finished 3', ' · Finished 2', ' · Finished 1']);
    expect(within(finishedSection()).getByText('activities_showing[3,3]')).toBeInTheDocument();

    // As on the AngularJS home, the restored activity is back in the
    // finished section, so the notice has no "Ver en Terminadas".
    fireEvent.click(within(notice()).getByRole('button', { name: 'activities_notice_undo' }));
    await waitFor(() => expect(notice()).toHaveTextContent('activities_notice_restored[Ética · Finished 4]'));
    expect(within(notice()).queryByRole('button', { name: 'activities_notice_show_finished' })).not.toBeInTheDocument();
    expect(rowOf('Finished 4')).toBeInTheDocument();

    fireEvent.click(entry(openMenu(rowOf('Finished 4')), 'activities_action_archive'));
    await waitFor(() => expect(notice()).toHaveTextContent('activities_notice_archived'));
    fireEvent.click(within(notice()).getByRole('button', { name: 'activities_notice_show_archived' }));
    expect(location()).toBe('/activities?tab=archived');
  });

  it('shows the Activities page\'s empty page to a teacher without activities', async () => {
    const { fake } = renderHome({ activities: [], designs: [listedDesign({ id: 9 })] });
    await loaded();

    const empty = within(ongoingSection()).getByRole('region', { name: 'activities_empty_page_title' });
    // A design is ready to launch, so only the launch step shows.
    expect(within(empty).getAllByRole('listitem')).toHaveLength(1);
    expect(within(empty).getByRole('link', { name: 'activities_launch' })).toHaveAttribute('href', '/activities/new');
    expect(fake.callsTo('GET', '/designs')).toHaveLength(1);
    expect(finishedSection()).not.toBeInTheDocument();
    expect(within(ongoingSection()).queryByRole('link', { name: /^home_activities/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });

  it('tells a teacher with only finished or archived activities that none is in progress', async () => {
    const { fake } = renderHome({ activities: [FINISHED[0], ARCHIVED] });
    await loaded();

    const ongoing = ongoingSection();
    expect(within(ongoing).getByText('activities_empty_ongoing')).toBeInTheDocument();
    expect(within(ongoing).getByRole('link', { name: 'activities_launch' })).toHaveAttribute('href', '/activities/new');
    expect(within(ongoing).queryByRole('region', { name: 'activities_empty_page_title' })).not.toBeInTheDocument();
    expect(within(ongoing).queryByRole('table')).not.toBeInTheDocument();
    expect(bodyRows(finishedSection())).toHaveLength(1);
    expect(fake.callsTo('GET', '/designs')).toHaveLength(0);
  });

  it('shows a failed load with a retry, not the empty page', async () => {
    let fail = true;
    const { fake } = renderHome({
      handlers: {
        'GET /activities': () => {
          if (fail) {
            throw refusal(500, null);
          }
          return { status: 'ok', activities: [ONGOING[6]] };
        }
      }
    });

    const alert = await within(ongoingSection()).findByRole('alert');
    expect(alert).toHaveTextContent('activities_load_failed');
    expect(screen.queryByRole('region', { name: 'activities_empty_page_title' })).not.toBeInTheDocument();
    expect(finishedSection()).not.toBeInTheDocument();
    expect(fake.callsTo('GET', '/designs')).toHaveLength(0);

    fail = false;
    await act(async () => {
      fireEvent.click(within(alert).getByRole('button', { name: 'activities_load_retry' }));
    });
    await waitFor(() => expect(rowOf('Ongoing 7')).toBeInTheDocument());
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});
