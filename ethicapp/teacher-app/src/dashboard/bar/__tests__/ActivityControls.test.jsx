import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import ActivityControls from '../ActivityControls.jsx';

describe('ActivityControls', () => {
  it('leads to the AngularJS reports page once the activity is finished', () => {
    const navigate = vi.fn();
    render(<ActivityControls sessionId={10} isFinished navigate={navigate} />);

    fireEvent.click(screen.getByRole('button', { name: 'activity_reports_button' }));

    expect(navigate).toHaveBeenCalledWith('/home#!/activities/10/reports');
    expect(screen.queryByRole('button', { name: 'end_activity_button' })).toBeNull();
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
