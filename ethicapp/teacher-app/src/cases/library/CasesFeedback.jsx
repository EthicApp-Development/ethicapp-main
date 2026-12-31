import { useTranslation } from '../../i18n/useTranslation.js';
import { NOTICE_TONE_DANGER } from '../model/index.js';

/**
 * What the case library says after an action (#1604, epic #1504), fixed at
 * the bottom of the page so it does not move the table. Both parts are live
 * regions that stay in the page, so screen readers announce each new one.
 *
 * - `sharing`: what a sharing change did to the designs that use the case
 *   (#934, #939), `{ messages: [{ key, params }] }`, or null;
 * - `notice`: the notice after a row action or an import (#1017, the case
 *   model's caseNotices.js): what happened, with its links ("Edit copy",
 *   "Undo", "View in My cases"), or why it failed; or null. The case's title
 *   is a parameter, rendered as text.
 * - `onNoticeAction(action)`, `onDismissNotice()`.
 */
export default function CasesFeedback({ sharing, notice, onNoticeAction, onDismissNotice }) {
  const { t } = useTranslation();

  return (
    <div className="cases-feedback">
      <div className="cases-sharing-region" role="status" aria-live="polite" aria-atomic="true">
        {sharing && (
          <div className="alert alert-info cases-sharing-message">
            {sharing.messages.map((message) => (
              <p key={message.key}>{t(message.key, message.params)}</p>
            ))}
          </div>
        )}
      </div>
      <div className="cases-notice-region" role="status" aria-live="polite" aria-atomic="true">
        {notice && (
          <div className={`alert cases-notice ${notice.tone === NOTICE_TONE_DANGER ? 'alert-danger' : 'alert-success'}`}>
            <span className="cases-notice-message">{t(notice.messageKey, notice.params)}</span>
            {notice.actions.length > 0 && (
              <span className="cases-notice-links">
                {notice.actions.map((action) => (
                  <button
                    key={action.id}
                    type="button"
                    className="btn btn-link cases-notice-link"
                    data-action={action.id}
                    onClick={() => onNoticeAction(action)}
                  >
                    {t(action.key)}
                  </button>
                ))}
              </span>
            )}
            <button type="button" className="btn-close cases-notice-dismiss" aria-label={t('cases_notice_dismiss')} onClick={onDismissNotice} />
          </div>
        )}
      </div>
    </div>
  );
}
