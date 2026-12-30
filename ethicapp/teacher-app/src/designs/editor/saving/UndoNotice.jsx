import { useEffect, useState } from 'react';
import { useTranslation } from '../../../i18n/useTranslation.js';
import { CHANGE_KINDS } from '../../model/index.js';
import { changeText } from '../changeText.js';
import './saving.scss';

/** How long the notice stays, as the designs library's notices. */
export const UNDO_NOTICE_MS = 8 * 1000;

// The changes the notice offers to undo (frame I): adding needs no notice,
// the new phase or question being in view.
const UNDOABLE_KINDS = new Set([
  CHANGE_KINDS.PHASE_DUPLICATED,
  CHANGE_KINDS.PHASE_MOVED,
  CHANGE_KINDS.PHASE_DELETED,
  CHANGE_KINDS.ITEM_DUPLICATED,
  CHANGE_KINDS.ITEM_MOVED,
  CHANGE_KINDS.ITEM_DELETED
]);

/**
 * "Deshacer" for a few seconds after a phase or a question is duplicated,
 * moved or deleted (#1556; frame I of docs/design/design-editor/). Undoing
 * is a structural change, which the editor saves at once. Any later change
 * takes the notice away, so "Deshacer" always undoes what it names. The
 * change is announced by the editor's ChangeAnnouncer, not here.
 *
 * Props: `{ store, state, timeoutMs }`.
 */
export default function UndoNotice({ store, state, timeoutMs = UNDO_NOTICE_MS }) {
  const { t } = useTranslation();
  const applied = state.lastApplied;
  const offered = applied && UNDOABLE_KINDS.has(applied.change?.kind) && !state.readOnly ? applied : null;
  const [closedVersion, setClosedVersion] = useState(null);
  const version = offered?.version ?? null;

  useEffect(() => {
    if (version === null) {
      return undefined;
    }
    const timer = setTimeout(() => setClosedVersion(version), timeoutMs);
    return () => clearTimeout(timer);
  }, [version, timeoutMs]);

  if (!offered || offered.version === closedVersion) {
    return null;
  }

  const undo = () => {
    setClosedVersion(offered.version);
    if (store.getState().lastApplied?.version === offered.version) {
      store.undo();
    }
  };

  return (
    <div className="design-editor-undo-notice shadow" data-testid="design-editor-undo-notice">
      <span className="design-editor-undo-notice-text">{changeText(offered.change, t)}</span>
      <button type="button" className="btn btn-link btn-sm design-editor-undo-notice-undo" onClick={undo}>
        {t('designs_notice_undo')}
      </button>
      <button
        type="button"
        className="btn-close btn-close-white"
        aria-label={t('designs_notice_dismiss')}
        onClick={() => setClosedVersion(offered.version)}
      />
    </div>
  );
}
