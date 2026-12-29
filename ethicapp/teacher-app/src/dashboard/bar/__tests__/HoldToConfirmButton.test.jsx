import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import HoldToConfirmButton, { HOLD_TO_CONFIRM_MS } from '../HoldToConfirmButton.jsx';

function renderButton(props = {}) {
  const onConfirm = vi.fn();
  render(
    <HoldToConfirmButton onConfirm={onConfirm} tip="Hold this button to start the next phase." {...props}>
      Start next phase
    </HoldToConfirmButton>
  );
  return { onConfirm, button: screen.getByRole('button', { name: 'Start next phase' }) };
}

function advance(ms) {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}

describe('HoldToConfirmButton', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('holds for 2.5 s', () => {
    expect(HOLD_TO_CONFIRM_MS).toBe(2500);
  });

  it('acts once held with the pointer for 2.5 s, filling while held', () => {
    const { onConfirm, button } = renderButton();

    fireEvent.pointerDown(button, { pointerType: 'mouse', button: 0 });
    expect(button).toHaveClass('holding');
    expect(button.querySelector('.hold-progress')).toHaveStyle({ transitionDuration: '2500ms' });

    advance(2499);
    expect(onConfirm).not.toHaveBeenCalled();
    advance(1);
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(button).not.toHaveClass('holding');

    fireEvent.pointerUp(button);
    advance(5000);
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('does nothing when released, left or cancelled early', () => {
    const { onConfirm, button } = renderButton();

    for (const release of ['pointerUp', 'pointerLeave', 'pointerCancel']) {
      fireEvent.pointerDown(button, { pointerType: 'touch' });
      advance(2000);
      fireEvent[release](button);
      expect(button).not.toHaveClass('holding');
      advance(5000);
    }
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('ignores a click and the secondary mouse button', () => {
    const { onConfirm, button } = renderButton();

    fireEvent.click(button);
    fireEvent.pointerDown(button, { pointerType: 'mouse', button: 2 });
    advance(5000);

    expect(button).not.toHaveClass('holding');
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it.each([' ', 'Enter'])('acts once %j is held for 2.5 s, and not when released early', (key) => {
    const { onConfirm, button } = renderButton();

    fireEvent.keyDown(button, { key });
    advance(1000);
    // Held keys repeat; the hold keeps its start.
    fireEvent.keyDown(button, { key, repeat: true });
    advance(1500);
    expect(onConfirm).toHaveBeenCalledTimes(1);

    fireEvent.keyUp(button, { key });
    fireEvent.keyDown(button, { key });
    advance(1000);
    fireEvent.keyUp(button, { key });
    advance(5000);
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('cancels when the focus leaves the button', () => {
    const { onConfirm, button } = renderButton();

    fireEvent.keyDown(button, { key: ' ' });
    advance(1000);
    fireEvent.blur(button);
    advance(5000);

    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('stays focusable but ignores holds while busy', () => {
    const { onConfirm, button } = renderButton({ busy: true });

    expect(button).toHaveAttribute('aria-disabled', 'true');
    expect(button).not.toBeDisabled();
    fireEvent.pointerDown(button, { pointerType: 'mouse', button: 0 });
    advance(5000);

    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('is described by its tooltip, which Escape hides while hovered', () => {
    const { button } = renderButton();
    const tooltip = screen.getByRole('tooltip', { hidden: true });

    expect(button).toHaveAccessibleDescription('Hold this button to start the next phase.');
    expect(button).toHaveAttribute('aria-describedby', tooltip.id);

    const owner = button.parentElement;
    fireEvent.pointerEnter(owner);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(owner).toHaveClass('activity-hold-tip-dismissed');

    fireEvent.pointerLeave(owner);
    expect(owner).not.toHaveClass('activity-hold-tip-dismissed');
  });

  it('stops its timer when unmounted', () => {
    const onConfirm = vi.fn();
    const { unmount } = render(<HoldToConfirmButton onConfirm={onConfirm} tip="tip">Go</HoldToConfirmButton>);

    fireEvent.pointerDown(screen.getByRole('button', { name: 'Go' }), { pointerType: 'pen' });
    unmount();
    advance(5000);

    expect(onConfirm).not.toHaveBeenCalled();
  });
});
