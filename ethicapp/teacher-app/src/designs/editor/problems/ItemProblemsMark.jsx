import { itemProblemsOf } from './designProblems.js';
import { useDesignProblems } from './problemsContext.js';
import ProblemsMark from './ProblemsMark.jsx';

/**
 * The problems mark of a question (slot `ItemProblemsMark`, #1555, #1559):
 * on its outline row and its card. It marks the question's completeness
 * errors and its fields that hold saving (designProblems.js).
 *
 * Props: `{ state, itemKey }`.
 */
export default function ItemProblemsMark({ state, itemKey }) {
  const problems = useDesignProblems(state);
  return <ProblemsMark problems={itemProblemsOf(problems, itemKey)} />;
}
