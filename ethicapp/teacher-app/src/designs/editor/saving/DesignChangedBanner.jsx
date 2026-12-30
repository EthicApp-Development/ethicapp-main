import { useState } from 'react';
import { useTranslation } from '../../../i18n/useTranslation.js';
import { unsavedChanges } from '../../model/index.js';
import { unsavedChangeLines } from './unsavedChangeLines.js';

async function writeToClipboard(text) {
  if (!globalThis.navigator?.clipboard?.writeText) {
    throw new Error('The clipboard is not available.');
  }
  await globalThis.navigator.clipboard.writeText(text);
}

/**
 * A save refused with 409 DESIGN_CHANGED (#1438; frame I of
 * docs/design/design-editor/): the design was saved meanwhile in another
 * tab, by someone else, or by a correction carried from an activity.
 * Nothing more is saved and the editor is read-only; the banner lists the
 * changes that were not saved and offers to reload the stored design, after
 * copying that list to the clipboard if the teacher wants.
 *
 * Props: `{ store, state }`.
 */
export default function DesignChangedBanner({ store, state }) {
  const { t } = useTranslation();
  const [copyFailed, setCopyFailed] = useState(false);
  const lines = state.history ? unsavedChangeLines(unsavedChanges(state.history), t) : [];

  const reload = () => store.load();
  const copyAndReload = async () => {
    setCopyFailed(false);
    try {
      await writeToClipboard(lines.map((line) => `- ${line}`).join('\n'));
    } catch {
      // The list stays on screen, to copy by hand before reloading.
      setCopyFailed(true);
      return;
    }
    reload();
  };

  return (
    <div className="alert alert-warning design-editor-changed mb-0" role="alert" data-testid="design-editor-changed">
      <p className="fw-semibold mb-1">
        <i className="fa-solid fa-triangle-exclamation me-1" aria-hidden="true" />
        {t('save_design_changed')}
      </p>
      <p className="mb-2">{t('design_editor_changed_text')}</p>
      {lines.length > 0 && (
        <>
          <p className="mb-1">{t('design_editor_saving_changes_title')}</p>
          <ul className="design-editor-changed-list mb-2">
            {lines.map((line) => <li key={line}>{line}</li>)}
          </ul>
        </>
      )}
      <div className="d-flex flex-wrap align-items-center gap-2">
        <button type="button" className="btn btn-primary btn-sm" onClick={reload}>
          <i className="fa-solid fa-rotate me-1" aria-hidden="true" />
          {t('design_editor_changed_reload')}
        </button>
        {lines.length > 0 && (
          <button type="button" className="btn btn-outline-secondary btn-sm" onClick={copyAndReload}>
            <i className="fa-regular fa-copy me-1" aria-hidden="true" />
            {t('design_editor_saving_copy_changes')}
          </button>
        )}
        <span className="small text-body-secondary">{t('design_editor_changed_reload_help')}</span>
      </div>
      {copyFailed && <p className="small text-danger mt-2 mb-0">{t('design_editor_saving_copy_failed')}</p>}
    </div>
  );
}
