import { useCallback, useEffect, useRef, useState } from 'react';
import { createDismissibleTipState, createEscapeListeners } from '@ethicapp/teacher-helpers/dismissible-tip.js';

// One Escape listener on the document for every tooltip of the page, as the
// AngularJS `dismissible-tip` directive keeps it (#956).
let escapeListeners = null;

function documentEscapeListeners() {
  if (!escapeListeners && typeof document !== 'undefined') {
    escapeListeners = createEscapeListeners(document);
  }
  return escapeListeners;
}

/**
 * A tooltip that Escape hides while its owner is hovered or focused, until
 * both the pointer and the focus leave the owner (WCAG 2.1 SC 1.4.13), with
 * the AngularJS dashboard's rules (helpers/dismissible-tip.js).
 *
 * Spread `ownerProps` on the element that owns the tooltip (the one the
 * pointer and the focus enter), and hide the tooltip while `dismissed`.
 * @returns {{ dismissed: boolean, ownerProps: object }}
 */
export function useDismissibleTip() {
  const stateRef = useRef(null);
  const [dismissed, setDismissed] = useState(false);

  if (stateRef.current === null) {
    stateRef.current = createDismissibleTipState();
  }

  useEffect(() => documentEscapeListeners()?.add(() => {
    if (stateRef.current.escape()) {
      setDismissed(true);
    }
  }), []);

  const sync = useCallback(() => setDismissed(stateRef.current.dismissed), []);

  const ownerProps = {
    onPointerEnter: useCallback(() => {
      stateRef.current.pointerEnter();
    }, []),
    onPointerLeave: useCallback(() => {
      stateRef.current.pointerLeave();
      sync();
    }, [sync]),
    onFocus: useCallback(() => {
      stateRef.current.focusIn();
    }, []),
    onBlur: useCallback((event) => {
      stateRef.current.focusOut(event.currentTarget.contains(event.relatedTarget));
      sync();
    }, [sync])
  };

  return { dismissed, ownerProps };
}
