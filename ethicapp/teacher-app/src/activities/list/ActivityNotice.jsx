import { useTranslation } from '../../i18n/useTranslation.js';
import { NOTICE_TONE_DANGER } from '../model/index.js';

/**
 * The notice after a row action (#1579, epic #1503), from
 * activityNotices.js: "Código copiado", "Se archivó …" with "Deshacer" and
 * "Ver Archivadas", "Se restauró …" with "Ver en Terminadas", or why the
 * action failed. The activity's title is a parameter, rendered as text. The
 * live region stays in the page, so screen readers announce each new
 * notice.
 *
 * - `notice` (or null), `onAction(action)`, `onDismiss()`.
 */
export default function ActivityNotice({ notice, onAction, onDismiss }) {
  const { t } = useTranslation();

  return (
    <div className="activities-notice-region" role="status" aria-live="polite" aria-atomic="true">
      {notice && (
        <div className={`alert activities-notice ${notice.tone === NOTICE_TONE_DANGER ? 'alert-danger' : 'alert-success'}`}>
          <span className="activities-notice-message">{t(notice.messageKey, notice.params)}</span>
          {notice.actions.length > 0 && (
            <span className="activities-notice-links">
              {notice.actions.map((action) => (
                <button
                  key={action.id}
                  type="button"
                  className="btn btn-link activities-notice-link"
                  data-action={action.id}
                  onClick={() => onAction(action)}
                >
                  {t(action.key)}
                </button>
              ))}
            </span>
          )}
          <button type="button" className="btn-close activities-notice-dismiss" aria-label={t('activities_notice_dismiss')} onClick={onDismiss} />
        </div>
      )}
    </div>
  );
}
