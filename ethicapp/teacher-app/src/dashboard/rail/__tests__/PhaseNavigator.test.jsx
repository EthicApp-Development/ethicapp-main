// The phase navigator in its three forms (#1528): the rail's rows, the pills
// below 1200 px and the folded strip of dots, on a fake activity whose
// second of three phases is running.
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { SESSION_ID, renderRail } from './railTestSupport.js';

// "Phase 1 · ", the start of each phase's accessible name that
// e2e/teacher/support/dashboard.js looks for.
function phaseButton(container, number, prefix = 'Phase') {
  return within(container).getByRole('button', { name: new RegExp(`^${prefix} ${number} · `) });
}

function startPhase3({ server, socket }) {
  server.startPhase3();
  act(() => socket.serverEmit('onPhaseTransition', {
    sessionId: SESSION_ID, phaseId: 42, phaseNumber: 3, reason: 'teacher'
  }));
}

describe('the rail\'s phase navigator', () => {
  it('lists every phase of the design, marks the current one and disables those not started', async () => {
    await renderRail();
    const navigator = screen.getByRole('region', { name: 'Phases' });

    expect(within(navigator).getAllByRole('button')).toHaveLength(3);
    const first = phaseButton(navigator, 1);
    const second = phaseButton(navigator, 2);
    const third = phaseButton(navigator, 3);

    expect(first).toHaveAccessibleName('Phase 1 · Individual 1 of 2 answered everything');
    expect(second).toHaveAccessibleName(/^Phase 2 · Group .* Current phase$/);
    expect(second).toHaveAttribute('aria-current', 'true');
    expect(first).not.toHaveAttribute('aria-current');
    expect(third).toBeDisabled();
    expect(third).toHaveAccessibleName('Phase 3 · Group Not started yet');
    expect(second.querySelector('.phase-navigator-meter')).not.toBeNull();
    expect(first).toHaveTextContent('1/2');
  });

  it('selects a started phase, and moves to the next phase when it starts', async () => {
    const user = userEvent.setup();
    const view = await renderRail();
    const navigator = screen.getByRole('region', { name: 'Phases' });

    await user.click(phaseButton(navigator, 1));
    expect(screen.getByTestId('selected-phase')).toHaveTextContent('40');
    expect(phaseButton(navigator, 1)).toHaveAttribute('aria-current', 'true');
    expect(phaseButton(navigator, 2)).not.toHaveAttribute('aria-current');

    startPhase3(view);
    await waitFor(() => expect(screen.getByTestId('selected-phase')).toHaveTextContent('42'));
    await waitFor(() => expect(phaseButton(navigator, 3)).toBeEnabled());
    expect(phaseButton(navigator, 3)).toHaveAttribute('aria-current', 'true');
    expect(phaseButton(navigator, 3)).toHaveAccessibleName(/Current phase$/);
    expect(phaseButton(navigator, 2)).not.toHaveAccessibleName(/Current phase$/);
  });

  it('names the phases in Spanish', async () => {
    await renderRail({ locale: 'es_CL' });
    const navigator = screen.getByRole('region', { name: 'Fases' });

    expect(phaseButton(navigator, 2, 'Fase')).toHaveAccessibleName(/^Fase 2 · Grupal /);
  });
});

describe('the phase pills', () => {
  it('show a check on earlier phases and a dot with the count on the current one', async () => {
    await renderRail({ pills: true, layout: 'narrow' });
    const pills = screen.getByRole('navigation', { name: 'Phases' });

    const first = phaseButton(pills, 1);
    const second = phaseButton(pills, 2);
    expect(first.querySelector('.phase-pill-check')).not.toBeNull();
    expect(second.querySelector('.phase-pill-dot')).not.toBeNull();
    expect(second).toHaveTextContent(/^Phase 2 · 2\/2/);
    expect(second).toHaveAttribute('aria-current', 'true');
    expect(phaseButton(pills, 3)).toBeDisabled();
    // The narrow rail leaves the navigator to the pills.
    expect(screen.queryByRole('region', { name: 'Phases' })).toBeNull();
  });

  it('select a phase and follow the next phase when it starts', async () => {
    const user = userEvent.setup();
    const view = await renderRail({ pills: true, layout: 'narrow' });
    const pills = screen.getByRole('navigation', { name: 'Phases' });

    await user.click(phaseButton(pills, 1));
    expect(screen.getByTestId('selected-phase')).toHaveTextContent('40');

    startPhase3(view);
    await waitFor(() => expect(phaseButton(pills, 3)).toHaveAttribute('aria-current', 'true'));
  });
});

describe('the folded rail', () => {
  it('is a strip of phase dots, with nothing else', async () => {
    const user = userEvent.setup();
    await renderRail({ railFolded: true });
    const rail = screen.getByRole('complementary', { name: 'Phases and phase context' });
    const dots = within(rail).getByRole('navigation', { name: 'Phases' });

    expect(rail).toHaveClass('dashboard-rail-folded');
    expect(within(dots).getAllByRole('button')).toHaveLength(3);
    expect(phaseButton(dots, 2)).toHaveAttribute('aria-current', 'true');
    expect(phaseButton(dots, 2)).toHaveAttribute('title', 'Phase 2 · Group');
    expect(phaseButton(dots, 3)).toBeDisabled();
    expect(within(rail).queryByRole('heading')).toBeNull();

    await user.click(phaseButton(dots, 1));
    expect(screen.getByTestId('selected-phase')).toHaveTextContent('40');
    expect(phaseButton(dots, 1)).toHaveClass('phase-dot-selected');
  });

  it('unfolds into the navigator and the cards', async () => {
    const view = await renderRail({ railFolded: true });

    view.rerender({ railFolded: false });
    expect(screen.getByRole('region', { name: 'Phases' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'This phase' })).toBeInTheDocument();
  });
});
