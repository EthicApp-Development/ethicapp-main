// "AI services" (#1528): the launch notice of the services that will not
// run, the phase's services one line each, and the tutor-mode notices.
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { SESSION_ID, renderRail, withDesignPhases } from './railTestSupport.js';

const TUTOR = 'argumentation-tutor-system';
const AGENTS = 'polyadic-devils-advocate';

const NOT_RUNNING = [{ id: AGENTS, ui: { translations: { en_US: { label: 'Discussion agents' } } } }];

function enableServices(serviceIds, configurations = {}) {
  return ({ server }) => withDesignPhases(server, ([first, second, third]) => [first, {
    ...second,
    externalServices: { enabledServiceIds: serviceIds, configurations }
  }, third]);
}

function serveListing(client, services) {
  client.handlers['GET /external-services'] = () => ({ status: 'ok', result: services });
}

const TUTOR_LISTING = {
  id: TUTOR,
  ui: { translations: { en_US: { label: 'Argumentation tutor' } } },
  descriptor: { usesLlm: true }
};

const TUTOR_CONFIGURATION = {
  available: true,
  usesLlm: true,
  fields: [
    {
      key: 'llm_tier',
      label: 'Model tier',
      type: 'enum',
      default: 'basic',
      validation: { entries: [{ value: 'basic', label: 'basic' }, { value: 'advanced', label: 'advanced' }] }
    },
    { key: 'minutes', label: 'Minutes', type: 'integer', default: 15 }
  ]
};

describe('the "AI services" card', () => {
  it('shows the services that will not run, by name, until the teacher closes the notice', async () => {
    const user = userEvent.setup();
    const view = await renderRail({
      prepare: ({ client }) => {
        client.handlers[`GET /activities/${SESSION_ID}/launch-notice`] = () => ({ servicesNotRunning: NOT_RUNNING });
      }
    });

    const card = await screen.findByRole('region', { name: 'AI services' });
    const notice = within(card).getByRole('alert');
    expect(notice).toHaveTextContent('will not run in this activity');
    expect(within(notice).getByRole('listitem')).toHaveTextContent('Discussion agents');

    await user.click(within(notice).getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByRole('alert')).toBeNull();
    // The phase enables no service, so the card goes with the notice.
    expect(screen.queryByRole('region', { name: 'AI services' })).toBeNull();

    // Mounted again with the same activity, as when the page crosses
    // 1200 px: the notice stays closed and is not read again.
    view.rerender({ showRail: false });
    view.rerender({ showRail: true, layout: 'narrow' });
    expect(screen.queryByRole('alert')).toBeNull();
    expect(view.client.calls.filter((call) => call.endsWith('/launch-notice'))).toHaveLength(1);
  });

  it('keeps the notice at the top of the collapsed section below 1200 px', async () => {
    await renderRail({
      layout: 'narrow',
      prepare: (context) => {
        enableServices([AGENTS])(context);
        context.client.handlers[`GET /activities/${SESSION_ID}/launch-notice`] = () => ({
          servicesNotRunning: NOT_RUNNING
        });
      }
    });

    const card = await screen.findByRole('region', { name: /AI services/ });
    const disclosure = within(card).getByRole('button', { name: /AI services/ });
    expect(disclosure).toHaveAttribute('aria-expanded', 'false');
    expect(disclosure).toHaveTextContent('1 service');
    await waitFor(() => expect(within(card).getByRole('alert')).toHaveTextContent('Discussion agents'));
  });

  it('lists the phase\'s services, one line each, with their settings on demand', async () => {
    const user = userEvent.setup();
    await renderRail({
      prepare: (context) => {
        enableServices([TUTOR, 'removed-service'], {
          [TUTOR]: { llm_tier: 'advanced' },
          'removed-service': { mode: 'fast' }
        })(context);
        serveListing(context.client, [TUTOR_LISTING]);
        context.client.handlers[`GET /external-services/${TUTOR}/instance-configuration`] = () => ({
          status: 'ok', result: TUTOR_CONFIGURATION
        });
      }
    });

    const card = screen.getByRole('region', { name: 'AI services' });
    const [tutor, removed] = await within(card).findAllByRole('listitem');
    await waitFor(() => expect(tutor).toHaveTextContent('Argumentation tutor · advanced · 15'));
    expect(within(tutor).queryByText('Model tier:')).toBeNull();

    await user.click(within(tutor).getByRole('button', { name: 'Show details' }));
    expect(tutor).toHaveTextContent('Uses an AI language model');
    expect(within(tutor).getByText('Model tier:').closest('li')).toHaveTextContent('Model tier: advanced');
    expect(within(tutor).getByText('Minutes:').closest('li')).toHaveTextContent('Minutes: 15 (default)');

    expect(removed).toHaveTextContent('Unavailable AI service');
    expect(within(removed).getByRole('status')).toHaveTextContent('not available in this installation');
    await user.click(within(removed).getByRole('button', { name: 'Show details' }));
    expect(removed).toHaveTextContent('Service id: removed-service');
    expect(removed).toHaveTextContent('mode: fast');
  });

  it('says so for an activity launched with its AI services turned off', async () => {
    await renderRail({
      prepare: (context) => {
        enableServices([TUTOR])(context);
        context.server.descriptor = { ...context.server.descriptor, aiServicesEnabled: false };
      }
    });

    const card = screen.getByRole('region', { name: 'AI services' });
    expect(card).toHaveTextContent('The AI services were turned off when this activity was launched.');
    expect(within(card).queryByRole('listitem')).toBeNull();
  });

  it('warns of tutor questions in the basic mode, and reads again when a tutor session opens', async () => {
    const records = [];
    const view = await renderRail({
      prepare: (context) => {
        enableServices([TUTOR])(context);
        serveListing(context.client, [TUTOR_LISTING]);
        context.client.handlers[`GET /activities/${SESSION_ID}/tutor-modes`] = () => ({
          status: 'ok', result: { questions: records.slice() }
        });
      }
    });
    const card = screen.getByRole('region', { name: 'AI services' });
    await waitFor(() => expect(view.client.calls).toContain(`GET /activities/${SESSION_ID}/tutor-modes`));
    expect(within(card).queryByTestId('tutor-mode-warnings')).toBeNull();

    records.push(
      { phaseId: 41, questionKey: 'k90', questionNumber: 1, tutorMode: 'basic', tutorModeReason: 'no-typology' },
      { phaseId: 41, questionKey: 'k91', questionNumber: 2, tutorMode: 'basic', tutorModeReason: 'basic-selected' },
      { phaseId: 40, questionKey: 'k80', questionNumber: 1, tutorMode: 'basic', tutorModeReason: 'no-typology' }
    );
    act(() => view.socket.serverEmit('onExternalServiceInstantiated', {
      sessionId: SESSION_ID, phaseId: 41, serviceId: TUTOR
    }));

    const warnings = await within(card).findByTestId('tutor-mode-warnings');
    expect(within(warnings).getAllByTestId('tutor-mode-warning')).toHaveLength(1);
    expect(warnings).toHaveTextContent('Question 1: the tutor evaluates without the advanced capabilities:');
    expect(within(card).getByTestId('tutor-mode-basic-selected')).toHaveAttribute('data-question-keys', 'k91');
  });
});

describe('the "Activity" card', () => {
  it('starts collapsed and opens on the description, the design, the case and the launch date', async () => {
    const user = userEvent.setup();
    await renderRail({
      prepare: ({ server, client }) => {
        server.descriptor = {
          ...server.descriptor,
          name: 'Ethics in practice',
          description: 'Section 3',
          designTitle: 'Ethics in practice',
          time: '2026-03-02T12:05:00.000Z'
        };
        client.handlers['GET /designs/7/case'] = () => ({
          status: 'ok',
          result: { id: 12, title: 'Sebastián\'s dilemma', authorFirstname: 'Ana', authorLastname: 'Rojas', videos: [] }
        });
      }
    });

    const card = screen.getByRole('region', { name: /Activity/ });
    const disclosure = within(card).getByRole('button', { name: /Activity/ });
    expect(disclosure).toHaveAttribute('aria-expanded', 'false');
    expect(disclosure).toHaveTextContent('description, design, case, launch');

    await user.click(disclosure);
    expect(card).toHaveTextContent('Description: Section 3');
    expect(within(card).getByRole('link', { name: 'Ethics in practice' })).toHaveAttribute('href', '/teacher/designs/7');
    await waitFor(() => expect(within(card).getByRole('link', { name: 'Sebastián\'s dilemma (Ana Rojas)' }))
      .toHaveAttribute('href', '/teacher/cases/12'));
    const launch = card.querySelector('time');
    expect(launch).toHaveAttribute('datetime', '2026-03-02T12:05:00.000Z');
    expect(launch.textContent).toMatch(/Mar/);
  });
});
