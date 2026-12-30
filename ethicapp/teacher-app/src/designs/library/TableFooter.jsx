import { useTranslation } from '../../i18n/useTranslation.js';

/** "n of m designs · Show more", and an optional hint on the other side. */
export default function TableFooter({ shown, total, onShowMore, hint = null }) {
  const { t } = useTranslation();

  return (
    <div className="designs-table-footer">
      <span>
        {t('designs_showing', { shown, total })}
        {total > shown && (
          <>
            {' · '}
            <button type="button" className="btn btn-link designs-show-more" onClick={onShowMore}>
              {t('designs_show_more')}
            </button>
          </>
        )}
      </span>
      {hint && <span>{hint}</span>}
    </div>
  );
}
