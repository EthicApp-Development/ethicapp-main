// "Por ítem" or "Por participante" (#1532, epic #1502): how the Respuestas
// tab shows a phase's responses. The view that opens is the teacher's last
// choice, kept in the browser; the first time, Por ítem in a phase with a
// rankable list or an open response, Por participante otherwise (decision
// of 2026-12-28).
import { useCallback, useState } from 'react';
import { opensByItem } from '../../itemViews/registry.js';

/** The Respuestas tab's two views. */
export const RESULTS_VIEWS = Object.freeze({
  ITEMS: 'items',
  PARTICIPANTS: 'participants'
});

/** Where the browser keeps the teacher's last choice (localStorage). */
export const RESULTS_VIEW_STORAGE_KEY = 'ethicapp.teacher.dashboard.resultsView';

function isResultsView(value) {
  return Object.values(RESULTS_VIEWS).includes(value);
}

function browserStorage() {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    // A browser that refuses storage, such as one blocking site data.
    return null;
  }
}

/** The teacher's last choice, or null before the first. */
export function storedResultsView(storage = browserStorage()) {
  try {
    const value = storage?.getItem(RESULTS_VIEW_STORAGE_KEY) ?? null;
    return isResultsView(value) ? value : null;
  } catch {
    return null;
  }
}

/** Keeps the teacher's choice; a browser that refuses it only forgets it. */
export function storeResultsView(view, storage = browserStorage()) {
  try {
    storage?.setItem(RESULTS_VIEW_STORAGE_KEY, view);
  } catch {
    // The choice still holds while the page is open.
  }
}

/**
 * The view a phase opens on before the teacher ever chose one.
 * @param {{ items?: Array<{ itemType?: string }> }|null} phase The phase's data.
 */
export function defaultResultsView(phase) {
  return opensByItem(phase?.items) ? RESULTS_VIEWS.ITEMS : RESULTS_VIEWS.PARTICIPANTS;
}

/**
 * The view to show for `phase` and the function that changes it, which also
 * keeps the choice for the next visit.
 * @param {object|null} phase The phase's data (usePhaseData).
 * @returns {[string, (view: string) => void]}
 */
export function useResultsView(phase) {
  const [chosen, setChosen] = useState(storedResultsView);

  const choose = useCallback((view) => {
    if (isResultsView(view)) {
      storeResultsView(view);
      setChosen(view);
    }
  }, []);

  return [chosen ?? defaultResultsView(phase), choose];
}
