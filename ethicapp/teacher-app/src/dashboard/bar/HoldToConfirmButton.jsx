import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { useDismissibleTip } from './useDismissibleTip.js';
import { useLatest } from './useLatest.js';

// How long a control must be held, as in the AngularJS dashboard (#893).
export const HOLD_TO_CONFIRM_MS = 2500;

const HOLD_KEYS = new Set([' ', 'Enter']);

/**
 * A button that acts only once held for `holdMs` (#1527, epic #1502), a port
 * of the AngularJS `hold-to-confirm` directive and of the hold buttons of
 * `activity-controls`:
 * - the pointer (mouse, pen or touch) holds it down, and Space or Enter
 *   hold it from the keyboard;
 * - while held, it fills from left to right; releasing it, leaving it or
 *   moving the focus away before the end cancels, and nothing happens;
 * - a click alone does nothing;
 * - the tooltip shows on hover and keyboard focus, Escape hides it, and it
 *   is also the button's description (`aria-describedby`).
 *
 * `busy` keeps the button focusable and announced (`aria-disabled`) but
 * ignores holds, as while the action it confirmed is running.
 */
export default function HoldToConfirmButton({
  onConfirm,
  tip,
  iconClassName,
  tone = 'success',
  holdMs = HOLD_TO_CONFIRM_MS,
  busy = false,
  children
}) {
  const tipId = useId();
  const [holding, setHolding] = useState(false);
  const timerRef = useRef(null);
  const onConfirmRef = useLatest(onConfirm);
  const busyRef = useLatest(busy);
  const { dismissed, ownerProps } = useDismissibleTip();
  const durationMs = Number.isFinite(holdMs) && holdMs > 0 ? holdMs : HOLD_TO_CONFIRM_MS;

  const cancel = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    setHolding(false);
  }, []);

  const start = useCallback(() => {
    if (busyRef.current || timerRef.current !== null) {
      return;
    }
    setHolding(true);
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      setHolding(false);
      onConfirmRef.current?.();
    }, durationMs);
  }, [busyRef, onConfirmRef, durationMs]);

  useEffect(() => () => clearTimeout(timerRef.current), []);

  const handlePointerDown = (event) => {
    // The main button only; a right click opens the context menu.
    if (event.pointerType === 'mouse' && event.button !== 0) {
      return;
    }
    start();
  };

  const handleKeyDown = (event) => {
    if (HOLD_KEYS.has(event.key)) {
      // Space would scroll the page, and Enter would click.
      event.preventDefault();
      start();
    }
  };

  const handleKeyUp = (event) => {
    if (HOLD_KEYS.has(event.key)) {
      event.preventDefault();
      cancel();
    }
  };

  const handleBlur = (event) => {
    cancel();
    ownerProps.onBlur(event);
  };

  const buttonClass = [
    'btn btn-sm hold-button',
    `hold-button-${tone}`,
    holding && 'holding'
  ].filter(Boolean).join(' ');

  return (
    <span
      className={`activity-hold${dismissed ? ' activity-hold-tip-dismissed' : ''}`}
      onPointerEnter={ownerProps.onPointerEnter}
      onPointerLeave={ownerProps.onPointerLeave}
      onFocus={ownerProps.onFocus}
      onBlur={handleBlur}
    >
      <button
        type="button"
        className={buttonClass}
        aria-describedby={tipId}
        aria-disabled={busy ? 'true' : undefined}
        onPointerDown={handlePointerDown}
        onPointerUp={cancel}
        onPointerLeave={cancel}
        onPointerCancel={cancel}
        onKeyDown={handleKeyDown}
        onKeyUp={handleKeyUp}
        onClick={(event) => event.preventDefault()}
        onContextMenu={(event) => {
          // A long press on a touch screen opens the context menu.
          if (holding) {
            event.preventDefault();
          }
        }}
      >
        <span
          className="hold-progress"
          aria-hidden="true"
          style={holding ? { transitionDuration: `${durationMs}ms` } : undefined}
        />
        {iconClassName && <i className={`${iconClassName} hold-button-icon`} aria-hidden="true" />}
        <span className="hold-button-label">{children}</span>
      </button>
      <span className="activity-hold-tip" role="tooltip" id={tipId}>
        <span className="activity-hold-tip-body">{tip}</span>
      </span>
    </span>
  );
}
