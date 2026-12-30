import { createContext, useContext, useEffect, useMemo, useRef } from 'react';
import { designProblems, serverProblemsAt } from './designProblems.js';

/**
 * The editor's problems and their focus targets (#1559), provided once
 * around the editor's layout by ProblemsProvider:
 * `{ problems, register(targetId, getNode, options), goTo(problem) }`.
 */
export const ProblemsContext = createContext(null);

/** The problems of the editor's state (designProblems.js). */
export function problemsOfState(state) {
  return designProblems({
    document: state?.document ?? null,
    completenessErrors: state?.row?.completenessErrors ?? null,
    typingProblems: state?.typingProblems ?? {}
  });
}

/**
 * The design's problems: the provider's, or computed from `state` when the
 * editor's parts render without one (some tests).
 * @param {object} state - The editor's state.
 */
export function useDesignProblems(state) {
  const context = useContext(ProblemsContext);
  const own = useMemo(
    () => (context ? null : problemsOfState(state)),
    // The parts problems read.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [context, state?.document, state?.row, state?.typingProblems]
  );
  return context ? context.problems : own;
}

/** "Ir" for a problem: `goTo(problem)`; a function that does nothing without a provider. */
export function useGoToProblem() {
  const context = useContext(ProblemsContext);
  return context ? context.goTo : () => {};
}

/**
 * Registers the field at `targetId` (problemTargets.js) as where "Ir" goes
 * for its problems. Returns the ref to put on the field (or `ref`, when the
 * field has one already). The ref's current value is an element, or an
 * object with `focus()` such as the rich text editor's handle; it may be
 * null while the field is not shown.
 *
 * `coversDescendants`: the field also stands for every field under it
 * (`item/<key>` for a question shown read-only), so "Ir" goes there at once
 * instead of waiting for a more precise one.
 * @param {string|null} targetId - null registers nothing.
 * @param {import('react').RefObject<any>} [ref]
 * @param {{ coversDescendants?: boolean }} [options]
 */
export function useProblemTarget(targetId, ref, { coversDescendants = false } = {}) {
  const context = useContext(ProblemsContext);
  const ownRef = useRef(null);
  const targetRef = ref ?? ownRef;
  const register = context?.register;

  useEffect(() => {
    if (!register || !targetId) {
      return undefined;
    }
    return register(targetId, () => targetRef.current, { coversDescendants });
  }, [register, targetId, targetRef, coversDescendants]);

  return targetRef;
}

/**
 * The server's completeness errors at the field `targetId`, to show next to
 * it (serverProblemsAt). The editor's own checks are left to the fields
 * that make them.
 * @param {object} state - The editor's state.
 * @param {string} targetId
 */
export function useFieldProblems(state, targetId) {
  return serverProblemsAt(useDesignProblems(state), targetId);
}
