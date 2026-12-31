import { useTranslation } from '../../i18n/useTranslation.js';
import { goToCaseSection } from './caseEditorFocus.js';

/**
 * The notice of a case an activity has used (#1607; frame D): what is locked
 * and what stays editable, "Duplicar para editar" when the page offers it,
 * and a link down to visibility, rights and license.
 *
 * Props: `{ onDuplicate, duplicating }`.
 */
export default function LockNotice({ onDuplicate = null, duplicating = false }) {
  const { t } = useTranslation();
  return (
    <div className="alert alert-warning case-editor-lock-notice">
      <p className="mb-2">
        <i className="fa-solid fa-lock me-1" aria-hidden="true" />
        <strong>{t('case_editor_locked_title')}</strong>
        {' '}
        {t('case_editor_locked_body')}
      </p>
      <div className="d-flex flex-wrap gap-2">
        {onDuplicate && (
          <button type="button" className="btn btn-outline-secondary btn-sm" disabled={duplicating} onClick={onDuplicate}>
            <i className="fa-regular fa-copy me-1" aria-hidden="true" />
            {t('cases_action_duplicate_to_edit')}
          </button>
        )}
        <button type="button" className="btn btn-outline-secondary btn-sm" onClick={() => goToCaseSection('sharing')}>
          <i className="fa-solid fa-arrow-down me-1" aria-hidden="true" />
          {t('case_editor_locked_go_sharing')}
        </button>
      </div>
    </div>
  );
}
