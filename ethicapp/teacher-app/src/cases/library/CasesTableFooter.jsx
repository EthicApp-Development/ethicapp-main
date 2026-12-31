import { useTranslation } from '../../i18n/useTranslation.js';

/**
 * The footer of a tab's table (#1604, epic #1504): "n of m cases", with
 * "Show more" while rows are left, and the tab's hint when it has one.
 */
export default function CasesTableFooter({ shown, total, hasMore, onShowMore, hintKey = null }) {
  const { t } = useTranslation();

  return (
    <div className="cases-table-footer">
      <span>
        {t('cases_showing', { shown, total })}
        {hasMore && (
          <span>
            {' · '}
            <button type="button" className="btn btn-link cases-show-more" onClick={onShowMore}>
              {t('cases_show_more')}
            </button>
          </span>
        )}
      </span>
      {hintKey && <span className="cases-archive-hint">{t(hintKey)}</span>}
    </div>
  );
}
