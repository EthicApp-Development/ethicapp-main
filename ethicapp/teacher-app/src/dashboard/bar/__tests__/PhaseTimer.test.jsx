import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { clock, refusal } from '../../state/__tests__/activityFixtures.js';
import LastPhaseDeadlineNotice from '../LastPhaseDeadlineNotice.jsx';
import PhaseTimer from '../PhaseTimer.jsx';
import { loadedStore, SERVER_NOW, SERVER_NOW_MS } from './barFixtures.js';

const MINUTE = 60 * 1000;

function endsIn(ms) {
  return new Date(SERVER_NOW_MS + ms).toISOString();
}

function hardClock(extra = {}) {
  return clock(41, 2, SERVER_NOW, { timeMode: 'hard', endsAt: endsIn(5 * MINUTE), ...extra });
}

function renderTimer(setup, {
  api = { post: vi.fn() },
  onToast = vi.fn(),
  now = () => SERVER_NOW_MS,
  isFinished = false
} = {}) {
  const view = render(
    <PhaseTimer store={setup.store} sessionId={10} api={api} onToast={onToast} now={now} isFinished={isFinished} />
  );
  return { ...view, api, onToast };
}

describe('PhaseTimer', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('shows nothing without a deadline', async () => {
    const setup = await loadedStore();
    renderTimer(setup);

    expect(screen.queryByTestId('phase-timer')).toBeNull();
    expect(screen.queryByRole('button', { name: 'phase_timer_extend_label' })).toBeNull();
  });

  it('counts down from the deadline, read in whole minutes', async () => {
    const setup = await loadedStore((server) => {
      server.clock = hardClock();
    });
    renderTimer(setup);

    expect(screen.getByTestId('phase-timer')).toHaveClass('phase-timer-running');
    expect(screen.getByText('05:00')).toHaveAttribute('class', 'phase-timer-digits');
    expect(screen.getByText('phase_timer_sr_remaining_other')).toBeInTheDocument();
    // Hard mode with a next phase moves on at 00:00.
    expect(screen.getAllByText('phase_timer_sr_automatic').length).toBeGreaterThan(0);
  });

  it('ticks each second and announces the last minute', async () => {
    let nowMs = SERVER_NOW_MS + 4 * MINUTE - 1500;
    const setup = await loadedStore((server) => {
      server.clock = hardClock();
    });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    renderTimer(setup, { now: () => nowMs });
    act(() => {
      vi.advanceTimersByTime(0);
    });
    expect(screen.getByText('01:02')).toBeInTheDocument();

    nowMs += 2000;
    act(() => {
      vi.advanceTimersByTime(1100);
    });
    expect(screen.getByText('01:00')).toBeInTheDocument();
    expect(screen.getByTestId('phase-timer')).toHaveClass('phase-timer-warning');

    act(() => {
      vi.advanceTimersByTime(200);
    });
    expect(screen.getByRole('status')).toHaveTextContent('phase_timer_announce_one_minute');
  });

  it('adds a minute with the deadline it shows, and says so', async () => {
    const setup = await loadedStore((server) => {
      server.clock = hardClock();
    });
    const extended = hardClock({ endsAt: endsIn(6 * MINUTE) });
    const api = { post: vi.fn(async () => extended) };
    renderTimer(setup, { api });

    fireEvent.click(screen.getByRole('button', { name: 'phase_timer_extend_label' }));

    expect(api.post).toHaveBeenCalledWith('/activities/10/phases/41/clock/extend', {
      minutes: 1,
      expectedEndsAt: endsIn(5 * MINUTE)
    });
    await waitFor(() => expect(screen.getByText('06:00')).toBeInTheDocument());
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('phase_timer_announce_extended'));
    expect(screen.getByRole('button', { name: 'phase_timer_extend_label' })).toHaveAttribute('aria-disabled', 'false');
  });

  it('keeps the clock of a refusal and tells why in a toast', async () => {
    const setup = await loadedStore((server) => {
      server.clock = hardClock();
    });
    const moved = hardClock({ endsAt: endsIn(7 * MINUTE) });
    const api = { post: vi.fn(async () => { throw refusal(409, { code: 'DEADLINE_CHANGED', clock: moved }); }) };
    const { onToast } = renderTimer(setup, { api });

    fireEvent.click(screen.getByRole('button', { name: 'phase_timer_extend_label' }));

    await waitFor(() => expect(onToast).toHaveBeenCalledWith(expect.objectContaining({
      type: 'warning',
      messageKey: 'phase_timer_extend_deadline_changed'
    })));
    expect(screen.getByText('07:00')).toBeInTheDocument();
  });

  it('hides the clock once the activity is finished', async () => {
    const setup = await loadedStore((server) => {
      server.clock = hardClock();
    });
    renderTimer(setup, { isFinished: true });

    expect(screen.queryByTestId('phase-timer')).toBeNull();
  });
});

describe('LastPhaseDeadlineNotice', () => {
  const lastPhaseClock = () => hardClock({ isLastPhase: true, endsAt: endsIn(-MINUTE) });

  it('invites the teacher to finish once the last phase\'s deadline passed, until closed', async () => {
    const setup = await loadedStore((server) => {
      server.clock = lastPhaseClock();
    });
    render(<LastPhaseDeadlineNotice store={setup.store} now={() => SERVER_NOW_MS} />);

    expect(screen.getByText('dashboard_last_phase_deadline_title')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'dashboard_last_phase_deadline_dismiss' }));
    expect(screen.queryByText('dashboard_last_phase_deadline_title')).toBeNull();
  });

  it('is not shown once the activity is finished', async () => {
    const setup = await loadedStore((server) => {
      server.clock = lastPhaseClock();
    });
    render(<LastPhaseDeadlineNotice store={setup.store} now={() => SERVER_NOW_MS} isFinished />);

    expect(screen.queryByText('dashboard_last_phase_deadline_title')).toBeNull();
  });
});
