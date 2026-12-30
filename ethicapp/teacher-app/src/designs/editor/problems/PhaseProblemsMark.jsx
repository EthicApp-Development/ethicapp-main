import { phaseProblemsOf } from './designProblems.js';
import { useDesignProblems } from './problemsContext.js';
import ProblemsMark from './ProblemsMark.jsx';

/**
 * The problems mark of a phase (slot `PhaseProblemsMark`, #1555, #1559): on
 * its outline row and its pill. It marks the phase's problems and its
 * questions' (designProblems.js): the server's completeness errors of the
 * last save, the fields that hold saving, and the editor's own `preserve`
 * check (preserveGrouping.js), which marks a phase right after the move or
 * delete that caused it and counts once with the server's error.
 *
 * Props: `{ state, phaseKey, phaseNumber }`.
 */
export default function PhaseProblemsMark({ state, phaseKey }) {
  const problems = useDesignProblems(state);
  return <ProblemsMark problems={phaseProblemsOf(problems, phaseKey)} />;
}
