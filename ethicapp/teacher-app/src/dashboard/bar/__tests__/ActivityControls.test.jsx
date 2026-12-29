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
});
