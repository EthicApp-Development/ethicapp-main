import { useTranslation } from '../../i18n/useTranslation.js';

const TONE_CLASSES = Object.freeze({
  success: 'alert-success',
  danger: 'alert-danger',
  warning: 'alert-warning'
});

/**
 * The notice after a row action, an import or a sharing change (#1553, epic
 * #1505), from design-action-feedback.js: what happened, with its links
 * ("Edit copy", "Undo", "View in My designs"), or why it failed. The live
 * region stays in the page, so screen readers announce each new notice.
 */
export default function DesignNotice({ notice, onAction, onDismiss }) {
  const { t } = useTranslation();

  return (
    <div className="designs-notice-region" role="status" aria-live="polite" aria-atomic="true">
      {notice && (
        <div className={`alert designs-notice ${TONE_CLASSES[notice.tone] ?? TONE_CLASSES.success}`}>
          <span className="designs-notice-message">{t(notice.messageKey, notice.params)}</span>
          {notice.actions.length > 0 && (
            <span className="designs-notice-links">
              {notice.actions.map((action) => (
                <button key={action.id} type="button" className="btn btn-link designs-notice-link" onClick={() => onAction(action)}>
                  {t(action.key)}
                </button>
              ))}
            </span>
          )}
          <button type="button" className="btn-close designs-notice-dismiss" aria-label={t('designs_notice_dismiss')} onClick={onDismiss} />
        </div>
      )}
    </div>
  );
}
