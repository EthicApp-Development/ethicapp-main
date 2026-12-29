// The response table's generic cells (#1529, moved here by #1532): what a
// participant's row shows under an item's column when its type has no cell
// of its own, and what an item of a type the dashboard cannot show says.
// The rows come built by the dashboard state (dashboard/state/dashboardDataJoiners.js):
// a participant's answer as `r<n>` and `commentR<n>`, from the item view's
// `answer()` (dashboard/itemViews/dashboardItemViews.js). The registry (registry.js)
// gives each item type its cells.
import { useTranslation } from '../../i18n/useTranslation.js';

function hasValue(value) {
  return value !== null && value !== undefined && value !== '';
}

/**
 * A participant's answer: the value, or "N/D" before they answer; a note
 * marks an answer with a justification.
 */
export function AnswerValue({ item, row }) {
  const { t } = useTranslation();
  const value = row[`r${item.number}`];
  const comment = row[`commentR${item.number}`];

  return (
    <>
      {hasValue(value) ? value : <span className="text-body-secondary">{t('no_response')}</span>}
      {hasValue(comment) && (
        <i
          className="fa-solid fa-note-sticky text-warning ms-1"
          role="img"
          aria-label={t('comment_exists_tooltip')}
          title={t('comment_exists_tooltip')}
        />
      )}
    </>
  );
}

/** A group's summary row for a type without group figures: nothing. */
export function NoFigures() {
  return null;
}

/** Any cell of an item whose type the dashboard cannot show yet. */
export function Unavailable() {
  const { t } = useTranslation();
  return <span className="text-body-secondary small">{t('dashboard_item_type_unavailable_short')}</span>;
}
