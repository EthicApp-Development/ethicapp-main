import { useCallback, useEffect, useMemo, useRef } from 'react';
import { problemsOfState, ProblemsContext } from './problemsContext.js';
import { isInspectorPlace, parentTarget, TARGET_PLACES, targetPlace } from './problemTargets.js';

// How often "Ir" looks for its field while the editor shows it, and how long
// it waits for that field before going to the nearest field that holds it.
// Some fields appear after a request (an AI service's settings).
export const GO_TO_POLL_MS = 50;
export const GO_TO_WAIT_MS = 1500;

// Focuses a registered field and scrolls it into view: an element, or a
// handle with focus() that scrolls by itself (the rich text editor's).
function focusNode(node) {
  if (typeof Element !== 'undefined' && node instanceof Element) {
    node.scrollIntoView?.({ block: 'center', inline: 'nearest' });
    node.focus({ preventScroll: true });
    return;
  }
  node.focus();
}

/**
 * The editor's problems and "Ir" (#1559), mounted once around the editor's
 * layout (DesignEditor). It computes the problems of the state
 * (designProblems.js) for the slots and the fields, keeps the registry of
 * focus targets (useProblemTarget), and goes to a problem:
 *
 * 1. it selects the problem's phase, question or "Datos del diseño", and the
 *    inspector's tab, through the store's selection actions;
 * 2. when the field is in the inspector, `onOpenInspector()` opens it (the
 *    drawer below 1200 px);
 * 3. once the field is registered, it is focused and scrolled into view. A
 *    field that does not appear within GO_TO_WAIT_MS gives way to the
 *    nearest registered field that holds it (`phase/k/a` for `phase/k/a/b`),
 *    and one registered with `coversDescendants` stands for its fields at
 *    once.
 *
 * Props: `{ store, state, onOpenInspector, children }`.
 */
export default function ProblemsProvider({ store, state, onOpenInspector, children }) {
  const targetsRef = useRef(new Map());
  const pendingRef = useRef(null);
  const refocusRef = useRef(null);

  const problems = useMemo(
    () => problemsOfState(state),
    // The parts problems read.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [state.document, state.row, state.typingProblems]
  );

  const register = useCallback((targetId, getNode, { coversDescendants = false } = {}) => {
    const target = { getNode, coversDescendants };
    let list = targetsRef.current.get(targetId);
    if (!list) {
      list = [];
      targetsRef.current.set(targetId, list);
    }
    list.push(target);
    return () => {
      const current = targetsRef.current.get(targetId);
      const index = current ? current.indexOf(target) : -1;
      if (index >= 0) {
        current.splice(index, 1);
      }
      if (current && current.length === 0) {
        targetsRef.current.delete(targetId);
      }
    };
  }, []);

  // The node of the target, from its last registered field that shows one.
  const nodeOf = useCallback((targetId, { covering = false } = {}) => {
    const list = targetsRef.current.get(targetId) ?? [];
    for (let index = list.length - 1; index >= 0; index -= 1) {
      const target = list[index];
      if (covering && !target.coversDescendants) {
        continue;
      }
      const node = target.getNode();
      if (node && typeof node.focus === 'function') {
        return node;
      }
    }
    return null;
  }, []);

  const stopPending = useCallback(() => {
    const pending = pendingRef.current;
    if (pending) {
      clearInterval(pending.timer);
      pendingRef.current = null;
    }
    if (refocusRef.current) {
      clearTimeout(refocusRef.current);
      refocusRef.current = null;
    }
  }, []);

  // Looks for the pending target's field; true once focused or given up.
  const tryFocus = useCallback(() => {
    const pending = pendingRef.current;
    if (!pending) {
      return true;
    }
    const waited = Date.now() - pending.startedAt >= GO_TO_WAIT_MS;
    let foundId = pending.targetId;
    let covering = false;
    let node = nodeOf(foundId);
    for (let parent = parentTarget(pending.targetId); !node && parent; parent = parentTarget(parent)) {
      foundId = parent;
      covering = !waited;
      node = nodeOf(parent, { covering });
    }
    if (node) {
      stopPending();
      focusNode(node);
      // The field can be replaced in the same commit it registered in: in
      // development StrictMode runs effects twice, and the rich text editor
      // makes its view again. Once that commit is over, the field registered
      // under the same id is focused again unless it holds the focus.
      refocusRef.current = setTimeout(() => {
        refocusRef.current = null;
        const current = nodeOf(foundId, { covering });
        const held = typeof Element !== 'undefined' && current instanceof Element
          && current.contains(document.activeElement);
        if (current && !held) {
          focusNode(current);
        }
      }, 0);
      return true;
    }
    if (waited) {
      stopPending();
      return true;
    }
    return false;
  }, [nodeOf, stopPending]);

  const goTo = useCallback((problem) => {
    stopPending();
    if (!problem) {
      return;
    }
    const { targetId, phaseKey, itemKey } = problem;
    const place = targetId ? targetPlace(targetId) : null;
    if (itemKey) {
      // Selects the question and opens its card, folded or not (#1639), with
      // the inspector on its "Pregunta" tab.
      store.revealItem(itemKey);
      store.showInspectorTab('item');
    } else if (phaseKey) {
      store.selectPhase(phaseKey);
    } else if (place === TARGET_PLACES.DESIGN_DATA) {
      store.selectDesignData();
    }
    if (place && isInspectorPlace(place)) {
      onOpenInspector?.();
    }
    if (!targetId) {
      return;
    }
    pendingRef.current = { targetId, startedAt: Date.now(), timer: null };
    // The selection renders first; the field registers once it is shown.
    pendingRef.current.timer = setInterval(tryFocus, GO_TO_POLL_MS);
  }, [store, onOpenInspector, stopPending, tryFocus]);

  // After each render of the editor, the field may be there already.
  useEffect(() => {
    tryFocus();
  });

  useEffect(() => stopPending, [stopPending]);

  const value = useMemo(() => ({ problems, register, goTo }), [problems, register, goTo]);

  return <ProblemsContext.Provider value={value}>{children}</ProblemsContext.Provider>;
}
