import { useTranslation } from '../../../i18n/useTranslation.js';
import { problemCountText } from './problemText.js';

/**
 * A red mark for problems (#1559): on an outline row, a phase pill or a
 * question card. Its title and hidden text are the problem's message when
 * there is one, and the count otherwise. Nothing without problems.
 *
 * Props: `{ problems }`, entries of designProblems.js.
 */
export default function ProblemsMark({ problems }) {
  const { t } = useTranslation();
  if (problems.length === 0) {
    return null;
  }
  const [first] = problems;
  const message = problems.length === 1 ? t(first.messageKey, first.params) : problemCountText(t, problems.length);
  const sources = [...new Set(problems.map((problem) => problem.source))].join(' ');
  return (
    <span className="design-editor-problem-mark text-danger" title={message} data-problem={sources}>
      <i className="fa-solid fa-circle-exclamation" aria-hidden="true" />
      <span className="visually-hidden">{message}</span>
    </span>
  );
}
