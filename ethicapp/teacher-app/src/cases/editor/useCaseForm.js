import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CASE_FORM_MODES,
  caseFormProblems,
  caseFormSections,
  hasCaseFormChanges,
  savedCaseForm,
  withSaveFailure
} from './caseForm.js';

/**
 * The case form's state (#1607): its value and the value it started from,
 * whether a save was refused for problems, and what the sections, the index
 * and the editor bar show from them. The create and edit pages (#1608) hold
 * it and do the loading and saving; CaseForm and CaseEditorBar draw it.
 *
 * - `value` starts as `initialValue`, or null until `reset(value)` gives the
 *   form its first value (the page builds it once its options, or the case,
 *   have loaded). `reset` also takes a new starting point later.
 * - `update(patch)` merges fields into the value; `update(form => next)`
 *   replaces it.
 * - `requestSave()` returns the value to save, or null when there are
 *   problems: it then shows them and moves the focus to the problem summary
 *   (frame G).
 * - `markSaved()` takes the current value as the new starting point
 *   (savedCaseForm); `showSaveFailure(failure)` marks a refused save
 *   (caseSaveFailure).
 * - `dirty`: a save would change something; `problems`: every current
 *   problem; `shownProblems`: those the form shows, after a refused save;
 *   `sections`: the index entries.
 *
 * @param {{ initialValue?: object|null, mode?: string, locked?: boolean,
 *     analysisOffered?: boolean }} options - `analysisOffered`: the create
 *     page offers AI analyses (some case-scoped service is usable).
 */
export function useCaseForm({
  initialValue = null,
  mode = CASE_FORM_MODES.CREATE,
  locked = false,
  analysisOffered = false
} = {}) {
  const [state, setState] = useState(() => ({ initial: initialValue, value: initialValue, attempted: false }));
  const [summaryFocus, setSummaryFocus] = useState(0);
  const summaryRef = useRef(null);

  const reset = useCallback((value) => setState({ initial: value, value, attempted: false }), []);
  const update = useCallback((change) => setState((previous) => ({
    ...previous,
    value: typeof change === 'function' ? change(previous.value) : { ...previous.value, ...change }
  })), []);
  const markSaved = useCallback(() => setState((previous) => {
    const saved = savedCaseForm(previous.value);
    return { initial: saved, value: saved, attempted: false };
  }), []);
  const showSaveFailure = useCallback((failure) => update((value) => withSaveFailure(value, failure)), [update]);

  const problems = useMemo(
    () => (state.value ? caseFormProblems(state.value, { mode, locked }) : []),
    [state.value, mode, locked]
  );
  const sections = useMemo(
    () => caseFormSections(problems, { mode, locked, analysisOffered, showProblems: state.attempted }),
    [problems, mode, locked, analysisOffered, state.attempted]
  );

  const focusSummary = useCallback(() => setSummaryFocus((count) => count + 1), []);
  useEffect(() => {
    if (summaryFocus > 0) {
      summaryRef.current?.scrollIntoView?.({ block: 'start', behavior: 'smooth' });
      summaryRef.current?.focus({ preventScroll: true });
    }
  }, [summaryFocus]);

  const requestSave = useCallback(() => {
    if (problems.length > 0) {
      setState((previous) => ({ ...previous, attempted: true }));
      focusSummary();
      return null;
    }
    return state.value;
  }, [problems, state.value, focusSummary]);

  return {
    mode,
    locked,
    value: state.value,
    initialValue: state.initial,
    attempted: state.attempted,
    dirty: hasCaseFormChanges(state.initial, state.value),
    problems,
    shownProblems: state.attempted ? problems : [],
    sections,
    summaryRef,
    reset,
    update,
    requestSave,
    markSaved,
    showSaveFailure,
    focusSummary
  };
}
