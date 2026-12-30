import { useTranslation } from '../../../i18n/useTranslation.js';
import { preserveProblemKeys } from '../preserveGrouping.js';

/**
 * The problems mark of a phase (slot `PhaseProblemsMark`, #1555): on its
 * outline row and its pill. For now it marks the editor's own check, a team
 * phase that keeps the groups of an earlier team phase and has none before
 * it (preserveGrouping.js), right after the move or delete that caused it.
 * Sub-issue 11 (#1559) owns this folder and adds the server's completeness
 * errors of the phase.
 *
 * Props: `{ state, phaseKey, phaseNumber }`.
 */
export default function PhaseProblemsMark({ state, phaseKey }) {
  const { t } = useTranslation();
  if (!preserveProblemKeys(state.document).has(phaseKey)) {
    return null;
  }
  const message = t('error_no_previous_grouping');
  return (
    <span className="design-editor-problem-mark text-danger" title={message} data-problem="preserve">
      <i className="fa-solid fa-circle-exclamation" aria-hidden="true" />
      <span className="visually-hidden">{message}</span>
    </span>
  );
}
