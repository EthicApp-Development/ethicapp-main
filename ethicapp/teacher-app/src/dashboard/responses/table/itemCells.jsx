// The response table's cells by item type (#1529, epic #1502): what a
// participant's row and a group's summary row show under an item's column.
// The rows come built by the dashboard state (helpers/dashboard-data-joiners.js):
// a participant's answer as `r<n>` and `commentR<n>`, from the item view's
// `answer()` (helpers/dashboard-item-views.js), and a group's figures as
// `averageR<n>` and `cvR<n>`, from the item type's statistics module
// (common/modules/item-statistics/). These cells only draw them.
//
// Each type registers its two cells in ITEM_CELLS. #1532 moves this table
// into the dashboard's item view registry (`cell(answer)`); a type without
// cells of its own gets the plain value, and a type the dashboard cannot show
// yet says so, as the AngularJS tables do.
import { SEMANTIC_DIFFERENTIAL_TYPE } from '@ethicapp/common/design-templates/sd.template.js';
import { useTranslation } from '../../../i18n/useTranslation.js';

function hasValue(value) {
  return value !== null && value !== undefined && value !== '';
}

// A participant's answer: the value, or "N/D" before they answer; a note
// marks an answer with a justification.
function AnswerValue({ item, row }) {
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

// A group's mean and coefficient of variation over its members' answers, as
// the statistics module gives them (two decimals); nothing before any member
// answers.
function MeanAndVariation({ item, row }) {
  const average = row[`averageR${item.number}`];
  const cv = row[`cvR${item.number}`];

  if (!hasValue(average) || average === '-') {
    return null;
  }
  return (
    <>
      <span className="responses-figure">{`A: ${average}`}</span>
      <span className="badge text-bg-success ms-1">{`CV: ${cv ?? '-'}`}</span>
    </>
  );
}

function NoFigures() {
  return null;
}

function Unavailable() {
  const { t } = useTranslation();
  return <span className="text-body-secondary small">{t('dashboard_item_type_unavailable_short')}</span>;
}

const ITEM_CELLS = Object.freeze({
  [SEMANTIC_DIFFERENTIAL_TYPE]: Object.freeze({ participant: AnswerValue, group: MeanAndVariation })
});

const DEFAULT_CELLS = Object.freeze({ participant: AnswerValue, group: NoFigures });
const UNAVAILABLE_CELLS = Object.freeze({ participant: Unavailable, group: Unavailable });

function cellsOf(item) {
  if (!item?.available) {
    return UNAVAILABLE_CELLS;
  }
  return Object.hasOwn(ITEM_CELLS, item.itemType) ? ITEM_CELLS[item.itemType] : DEFAULT_CELLS;
}

/** A participant's answer to `item` (a phaseItems() entry) in their row. */
export function ParticipantItemCell({ item, row }) {
  const Cell = cellsOf(item).participant;
  return <Cell item={item} row={row} />;
}

/** A group's figures for `item` (a phaseItems() entry) in its summary row. */
export function GroupItemCell({ item, row }) {
  const Cell = cellsOf(item).group;
  return <Cell item={item} row={row} />;
}
