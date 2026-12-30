import { useTranslation } from '../../i18n/useTranslation.js';
import { isStructuralChange } from '../model/index.js';
import { changeText } from './changeText.js';

/**
 * Says each structural change to screen readers (#1555): a phase or a
 * question added, copied, moved or deleted, from any of the places that do
 * it, dragging included.
 */
export default function ChangeAnnouncer({ state }) {
  const { t } = useTranslation();
  const change = state.lastApplied?.change;
  const text = change && isStructuralChange(change) ? changeText(change, t) : '';

  return (
    <div className="visually-hidden" role="status" aria-live="polite">
      <span key={state.lastApplied?.version ?? 0}>{text}</span>
    </div>
  );
}
