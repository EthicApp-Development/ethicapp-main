import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { browserLocation } from '../../../designs/designLinks.js';
import ActivityControls from '../ActivityControls.jsx';

describe('ActivityControls', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('leads to the React reports page once the activity is finished (#1580)', () => {
    const openTarget = vi.fn();
    render(<ActivityControls sessionId={10} isFinished openTarget={openTarget} />);

    fireEvent.click(screen.getByRole('button', { name: 'activity_reports_button' }));

    expect(openTarget).toHaveBeenCalledWith({ kind: 'react', to: '/activities/10/reports' });
    expect(screen.queryByRole('button', { name: 'end_activity_button' })).toBeNull();
  });

  it('opens the reports page with a full navigation without a router', () => {
    const assign = vi.spyOn(browserLocation, 'assign').mockImplementation(() => {});
    render(<ActivityControls sessionId={10} isFinished />);

    fireEvent.click(screen.getByRole('button', { name: 'activity_reports_button' }));

    expect(assign).toHaveBeenCalledWith('/teacher/activities/10/reports');
  });

  it('marks both hold controls busy while a phase start or a finish runs', () => {
    render(<ActivityControls sessionId={10} isFinished={false} isLastPhase={false} pending={{ finish: true }} />);

    expect(screen.getByRole('button', { name: 'start_next_phase_button' })).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByRole('button', { name: 'end_activity_button' })).toHaveAttribute('aria-disabled', 'true');
  });

  it('puts "Restart phase" between the next phase and the end while the activity runs, and not once finished', () => {
    const restart = <button type="button">restart_phase_button</button>;
    const { rerender } = render(
      <ActivityControls sessionId={10} isFinished={false} isLastPhase={false} restartControl={restart} />
    );

    expect(screen.getAllByRole('button').map((button) => button.textContent))
      .toEqual(['start_next_phase_button', 'restart_phase_button', 'end_activity_button']);

    rerender(<ActivityControls sessionId={10} isFinished restartControl={restart} />);
    expect(screen.queryByRole('button', { name: 'restart_phase_button' })).toBeNull();
  });
});
