// The reports page (#1580, epic #1503): the consent, one responses download
// per item type and the chat transcript, "include superseded", the states of
// the item types' read, the activity's title, and "Back". The names are the
// ones e2e/teacher/support/reports.js finds the page's parts by.
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nContext } from '@ethicapp/shared/i18n/i18nContext.js';
import { createCatalogTranslator } from '@ethicapp/shared/i18n/translator.js';
import { ApiError } from '../../../api/apiError.js';
import { TEACHER_CATALOGS } from '../../../i18n/catalogs.js';
import { teacherRoutes } from '../../../router/index.jsx';
import { browserLocation } from '../../../designs/designLinks.js';
import ActivityReportsPage, { ActivityReports } from '../ActivityReportsPage.jsx';
import { reportWindow } from '../reportWindow.js';
import { reportsSessionId } from '../useActivityReports.js';

const LOCALES = ['es_CL', 'en_US'];

function translatorFor(locale) {
  return createCatalogTranslator(TEACHER_CATALOGS, locale, 'en_US');
}

const ACTIVITY = Object.freeze({ sessionId: 12, name: 'Ética en la práctica', description: 'Sección 3' });

function fakeApi({ itemTypes = ['semantic-differential'], activities = [ACTIVITY] } = {}) {
  return {
    reports: vi.fn(async () => itemTypes),
    list: vi.fn(async () => activities)
  };
}

const neverAnswers = () => new Promise(() => {});

/**
 * Renders the page at `/activities/:id/reports`, beside stand-ins for the
 * dashboard and the Activities page. `id` is the route's text.
 */
function renderReports({ id = '12', api = fakeApi(), locale = 'es_CL' } = {}) {
  const t = translatorFor(locale);
  const LocationProbe = () => <output data-testid="location">{useLocation().pathname}</output>;
  const view = render(
    <I18nContext.Provider value={{ locale, t }}>
      <MemoryRouter initialEntries={[`/activities/${id}/reports`]}>
        <Routes>
          <Route path="activities/:id" element={<p>Dashboard</p>} />
          <Route
            path="activities/:id/reports"
            element={<ActivityReports sessionId={reportsSessionId(id)} api={api} />}
          />
        </Routes>
        <LocationProbe />
      </MemoryRouter>
    </I18nContext.Provider>
  );
  return { ...view, t, api, location: () => screen.getByTestId('location').textContent };
}

function page(t) {
  return {
    heading: () => screen.getByRole('heading', { level: 2, name: t('activity_reports_title') }),
    consent: () => screen.getByRole('checkbox', { name: t('activity_reports_consent_label') }),
    superseded: () => screen.queryByRole('checkbox', { name: t('activity_reports_include_superseded') }),
    responses: (typeKey) => screen.queryByRole('button', {
      name: `${t('activity_reports_responses_button')}: ${t(typeKey)}`
    }),
    allResponses: () => screen.queryAllByRole('button', {
      name: new RegExp(`^${t('activity_reports_responses_button')}: `)
    }),
    chat: () => screen.queryByRole('button', { name: t('chat_log_button') }),
    back: () => screen.getByRole('button', { name: t('go_back') })
  };
}

describe('ActivityReports', () => {
  let opened;
  let assigned;

  beforeEach(() => {
    opened = vi.spyOn(reportWindow, 'open').mockImplementation(() => {});
    assigned = vi.spyOn(browserLocation, 'assign').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
    delete window.history.length;
  });

  it.each(LOCALES)('offers the downloads once the teacher accepts the notice (%s)', async (locale) => {
    const { t, api } = renderReports({ locale, api: fakeApi({ itemTypes: ['semantic-differential', 'rankable-list'] }) });
    const parts = page(t);

    expect(parts.heading()).toBeInTheDocument();
    expect(screen.getByText(t('activity_reports_notice'))).toBeInTheDocument();
    expect(parts.consent()).not.toBeChecked();
    expect(parts.allResponses()).toHaveLength(0);
    expect(parts.chat()).toBeNull();
    expect(parts.superseded()).toBeNull();
    expect(api.reports).toHaveBeenCalledWith(12);

    fireEvent.click(parts.consent());
    await waitFor(() => expect(parts.allResponses()).toHaveLength(2));
    expect(parts.responses('activity_reports_item_type_semantic_differential')).toBeInTheDocument();
    expect(parts.responses('activity_reports_item_type_rankable_list')).toBeInTheDocument();
    expect(parts.chat()).toBeInTheDocument();
    expect(parts.superseded()).not.toBeChecked();
    expect(screen.getByText(t('activity_reports_include_superseded_help'))).toBeInTheDocument();
  });

  it('opens the AngularJS page\'s server URLs in a new tab, with what restarts replaced once asked', async () => {
    const { t } = renderReports();
    const parts = page(t);
    fireEvent.click(parts.consent());
    const responses = await screen.findByRole('button', {
      name: `${t('activity_reports_responses_button')}: ${t('activity_reports_item_type_semantic_differential')}`
    });

    fireEvent.click(responses);
    fireEvent.click(parts.chat());
    fireEvent.click(parts.superseded());
    fireEvent.click(responses);
    fireEvent.click(parts.chat());

    expect(opened.mock.calls.map(([href]) => href)).toEqual([
      '/activity/12/full_report?item_type=semantic-differential',
      '/activity/12/chat_transcript',
      '/activity/12/full_report?item_type=semantic-differential&include_superseded=true',
      '/activity/12/chat_transcript?include_superseded=true'
    ]);
  });

  it('opens a new tab without an opener', () => {
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    opened.mockRestore();

    reportWindow.open('/activity/12/chat_transcript');

    expect(open).toHaveBeenCalledWith('/activity/12/chat_transcript', '_blank', 'noopener');
  });

  it('names another item type with the generic label', async () => {
    const { t } = renderReports({ api: fakeApi({ itemTypes: ['open-text'] }) });
    fireEvent.click(page(t).consent());

    expect(await screen.findByRole('button', {
      name: `${t('activity_reports_responses_button')}: ${t('activity_reports_item_type_other')}`
    })).toBeInTheDocument();
  });

  it('says it is looking for the questions while the read runs', () => {
    const { t } = renderReports({ api: { reports: vi.fn(neverAnswers), list: vi.fn(neverAnswers) } });
    fireEvent.click(page(t).consent());

    expect(screen.getByText(t('activity_reports_loading'))).toHaveAttribute('role', 'status');
    expect(page(t).chat()).toBeInTheDocument();
  });

  it('says so for an activity without questions yet, and still offers the transcript', async () => {
    const { t } = renderReports({ api: fakeApi({ itemTypes: [] }) });
    fireEvent.click(page(t).consent());

    expect(await screen.findByText(t('activity_reports_no_items'))).toBeInTheDocument();
    expect(page(t).allResponses()).toHaveLength(0);
    expect(page(t).chat()).toBeInTheDocument();
  });

  it.each([
    ['a refusal', new ApiError({ kind: 'application', status: 404, code: null })],
    ['an answer without itemTypes', new Error('Unexpected answer from /activity/12/reports.')]
  ])('shows the load error after %s', async (what, error) => {
    const api = fakeApi();
    api.reports.mockRejectedValue(error);
    const { t } = renderReports({ api });
    fireEvent.click(page(t).consent());

    expect(await screen.findByRole('alert')).toHaveTextContent(t('activity_reports_load_error'));
    expect(page(t).allResponses()).toHaveLength(0);
    expect(screen.queryByText(t('activity_reports_no_items'))).toBeNull();
  });

  it('says an id that is not one is invalid, reads nothing and offers no download', () => {
    const { t, api } = renderReports({ id: 'not-an-id' });

    expect(screen.getByRole('alert')).toHaveTextContent(t('activity_reports_invalid_session'));
    fireEvent.click(page(t).consent());
    expect(page(t).chat()).toBeNull();
    expect(page(t).superseded()).toBeNull();
    expect(api.reports).not.toHaveBeenCalled();
    expect(api.list).not.toHaveBeenCalled();
  });

  it('reads the route id as the AngularJS page did: a positive integer', () => {
    expect(reportsSessionId('42')).toBe(42);
    for (const id of ['0', '-1', '1.5', 'abc', '', undefined, '99999999999999999999']) {
      expect(reportsSessionId(id), String(id)).toBeNull();
    }
  });

  it('shows the activity\'s title under the heading when the list holds it', async () => {
    renderReports();

    expect(await screen.findByText('Ética en la práctica · Sección 3')).toBeInTheDocument();
  });

  it('leaves the title out when the list fails or does not hold the activity', async () => {
    const failing = fakeApi();
    failing.list.mockRejectedValue(new Error('down'));
    const { t, unmount } = renderReports({ api: failing });
    await act(async () => {});
    expect(screen.queryByText(/Ética en la práctica/)).toBeNull();
    fireEvent.click(page(t).consent());
    expect(await screen.findByRole('button', { name: new RegExp(t('activity_reports_responses_button')) }))
      .toBeInTheDocument();
    unmount();

    renderReports({ api: fakeApi({ activities: [{ ...ACTIVITY, sessionId: 13 }] }) });
    await act(async () => {});
    expect(screen.queryByText(/Ética en la práctica/)).toBeNull();
  });

  it('goes back to the page before', async () => {
    const back = vi.spyOn(window.history, 'back').mockImplementation(() => {});
    Object.defineProperty(window.history, 'length', { configurable: true, value: 3 });
    const { t } = renderReports();
    await act(async () => {});

    fireEvent.click(page(t).back());

    expect(back).toHaveBeenCalledTimes(1);
  });

  it('opens the dashboard without a page before, or the Activities page for an invalid id', async () => {
    Object.defineProperty(window.history, 'length', { configurable: true, value: 1 });
    const { t, location, unmount } = renderReports();
    await act(async () => {});
    fireEvent.click(page(t).back());
    expect(location()).toBe('/activities/12');
    unmount();

    const invalid = renderReports({ id: 'x' });
    fireEvent.click(page(t).back());
    expect(invalid.location()).toBe('/activities');
    expect(assigned).not.toHaveBeenCalled();
  });
});

describe('the route activities/:id/reports', () => {
  it('draws the reports page of the route\'s activity', async () => {
    const shell = teacherRoutes[0];
    const route = shell.children.find((child) => child.path === 'activities/:id/reports');
    const { Component } = await route.lazy();
    expect(Component).toBe(ActivityReportsPage);
  });
});
