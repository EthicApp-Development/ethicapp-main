import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createCatalogTranslator } from '@ethicapp/shared/i18n/translator.js';
import { TEACHER_CATALOGS } from '../../../i18n/catalogs.js';
import TeacherI18nProvider from '../../../i18n/TeacherI18nProvider.jsx';
import { refusal } from '../../state/__tests__/activityFixtures.js';
import ActivityBar from '../ActivityBar.jsx';
import { holdWithKeyboard, loadedStore } from './barFixtures.js';

const neverAnswers = () => new Promise(() => {});
const LOCALES = ['es_CL', 'en_US'];

function translatorFor(locale) {
  return createCatalogTranslator(TEACHER_CATALOGS, locale, 'en_US');
}

function renderBar(setup, { locale = 'es_CL', onToast = vi.fn(), openTarget = vi.fn() } = {}) {
  render(
    <TeacherI18nProvider loadProfileLocale={neverAnswers} initialLocale={() => locale}>
      <ActivityBar store={setup.store} sessionId={10} onToast={onToast} openTarget={openTarget} />
    </TeacherI18nProvider>
  );
  const t = translatorFor(locale);
  const bar = screen.getByRole('region', { name: t('activity_bar_region_label') });
  return { t, bar, onToast, openTarget };
}

// The names e2e/teacher/support/dashboard.js finds the bar's parts by.
function controls(bar, t) {
  return {
    next: within(bar).queryByRole('button', { name: t('start_next_phase_button') }),
    end: within(bar).queryByRole('button', { name: t('end_activity_button') }),
    reports: within(bar).queryByRole('button', { name: t('activity_reports_button') })
  };
}

describe('ActivityBar', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it.each(LOCALES)('shows a running activity with the names the characterization tests use (%s)', async (locale) => {
    const setup = await loadedStore();
    const { t, bar } = renderBar(setup, { locale });

    expect(within(bar).getByRole('heading', { level: 2 })).toHaveTextContent('Ética en la práctica·Sección 3');
    expect(within(bar).getByText(t('in_progress'))).toBeInTheDocument();
    expect(within(bar).getByText(t('activity_bar_phase_label', {
      number: 2, total: 3, mode: t('activity_bar_phase_mode_team')
    }))).toBeInTheDocument();
    expect(within(bar).getByText('k00211')).toBeInTheDocument();
    // The label and the code are separate words in the text, as in the
    // AngularJS bar: "Código k00211", not "Códigok00211".
    expect(within(bar).getByText('k00211').closest('.activity-bar-code').textContent)
      .toContain(`${t('activity_bar_access_code')} k00211`);
    expect(within(bar).getByRole('button', { name: t('activity_bar_copy_code') })).toBeInTheDocument();
    expect(within(bar).getByText(t('activity_bar_connected_description', { count: 2 }))).toBeInTheDocument();

    const { next, end, reports } = controls(bar, t);
    expect(next).toHaveAccessibleDescription(t('activity_hold_next_phase_tip'));
    expect(end).toHaveAccessibleDescription(t('activity_hold_end_activity_tip'));
    expect(reports).toBeNull();
  });

  it('offers no next phase on the last one', async () => {
    const setup = await loadedStore((server) => {
      const { design } = server.descriptor;
      server.descriptor = { ...server.descriptor, design: { ...design, phases: design.phases.slice(0, 2) } };
    });
    const { t, bar } = renderBar(setup);

    const { next, end } = controls(bar, t);
    expect(next).toBeNull();
    expect(end).toBeInTheDocument();
  });

  it('says no phase started before the first one', async () => {
    const setup = await loadedStore((server) => {
      server.descriptor = { ...server.descriptor, status: 'initiated', currentPhase: null, phases: [] };
      server.phases = [];
      server.responses = [];
    });
    const { t, bar } = renderBar(setup);

    expect(within(bar).getByText(t('initiated'))).toBeInTheDocument();
    expect(within(bar).getByText(t('activity_bar_no_phase'))).toBeInTheDocument();
    expect(controls(bar, t).next).toBeInTheDocument();
  });

  it('offers the reports, on the React route, once the activity is finished', async () => {
    const setup = await loadedStore((server) => server.finish());
    const { t, bar, openTarget } = renderBar(setup);

    expect(within(bar).getByText(t('finished'))).toBeInTheDocument();
    const { next, end, reports } = controls(bar, t);
    expect(next).toBeNull();
    expect(end).toBeNull();
    expect(reports).toBeInTheDocument();
    fireEvent.click(reports);
    expect(openTarget).toHaveBeenCalledWith({ kind: 'react', to: '/activities/10/reports' });
  });

  it('starts the next phase once the control is held for 2.5 s', async () => {
    const setup = await loadedStore();
    setup.client.handlers['POST /activities/10/phases/next'] = () => {
      setup.server.startPhase3();
      return { status: 'ok', phase: { id: 42, number: 3 } };
    };
    const { t, bar } = renderBar(setup);

    holdWithKeyboard(controls(bar, t).next, 2000);
    expect(setup.client.calls).not.toContain('POST /activities/10/phases/next');

    holdWithKeyboard(controls(bar, t).next);
    await waitFor(() => expect(within(bar).getByText(t('activity_bar_phase_label', {
      number: 3, total: 3, mode: t('activity_bar_phase_mode_team')
    }))).toBeInTheDocument());
    expect(setup.client.calls.filter((call) => call === 'POST /activities/10/phases/next')).toHaveLength(1);
    // The last phase: nothing to start next.
    expect(controls(bar, t).next).toBeNull();
  });

  it('tells the teacher when a phase cannot start for a missing case analysis', async () => {
    const setup = await loadedStore();
    setup.client.handlers['POST /activities/10/phases/next'] = () => {
      throw refusal(422, { code: 'MISSING_CASE_INPUTS', phaseNumber: 3 });
    };
    const { t, bar, onToast } = renderBar(setup);

    holdWithKeyboard(controls(bar, t).next);

    await waitFor(() => expect(onToast).toHaveBeenCalledWith(expect.objectContaining({
      type: 'danger',
      messageKey: 'dashboard_phase_missing_case_inputs_toast',
      params: { number: 3 }
    })));
  });

  it('ends the activity once held, then offers the reports with the focus on them', async () => {
    const setup = await loadedStore();
    setup.client.handlers['POST /activities/10/finish'] = () => {
      setup.server.finish();
      return { status: 'ok' };
    };
    const { t, bar } = renderBar(setup);

    holdWithKeyboard(controls(bar, t).end);

    // At once, before the server answers.
    expect(controls(bar, t).end).toBeNull();
    await waitFor(() => expect(controls(bar, t).reports).toHaveFocus());
    expect(within(bar).getByText(t('finished'))).toBeInTheDocument();
    expect(setup.store.getState().descriptor.status).toBe('finished');
  });

  it('keeps the controls when ending the activity fails', async () => {
    const setup = await loadedStore();
    setup.client.handlers['POST /activities/10/finish'] = () => {
      throw refusal(500);
    };
    const { t, bar } = renderBar(setup);

    holdWithKeyboard(controls(bar, t).end);

    await waitFor(() => expect(controls(bar, t).end).toBeInTheDocument());
    expect(controls(bar, t).reports).toBeNull();
  });
});
