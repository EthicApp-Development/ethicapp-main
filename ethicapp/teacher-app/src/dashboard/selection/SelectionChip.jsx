import { useTranslation } from '../../i18n/useTranslation.js';
import './selection.scss';

/**
 * The selection's chip in the responses toolbar (frame I): the item and the
 * mark ("I1 · 2"), how many participants, ✕ to clear it, and, in Por
 * participante, "Mostrar solo estos". Hovering the chip lists the selected
 * participants as the table names them.
 * @param {{
 *   selection: { label: string, participantIds: number[] },
 *   names: string[],
 *   onClear: () => void,
 *   showFilter: boolean,
 *   onlySelected: boolean,
 *   onOnlySelectedChange: (onlySelected: boolean) => void
 * }} props
 *     - `names`: the selected participants' names, from useHiddenNames(),
 *       so pseudonyms while names are hidden;
 *     - `showFilter`: whether "Mostrar solo estos" applies (Por
 *       participante).
 */
export default function SelectionChip({ selection, names, onClear, showFilter, onlySelected, onOnlySelectedChange }) {
  const { t } = useTranslation();
  const count = selection.participantIds.length;
  const countText = t(count === 1 ? 'activities_participants_one' : 'activities_participants_other', { count });

  return (
    <div className="responses-selection" role="group" aria-label={t('dashboard_selection_label')}>
      <span
        className="badge rounded-pill border border-primary text-primary-emphasis bg-primary-subtle fw-normal responses-selection-chip"
        title={names.length > 0 ? t('dashboard_selection_names', { names: names.join(', ') }) : undefined}
      >
        <span className="responses-selection-text">
          {`${selection.label} · `}
          <i className="fa-solid fa-users me-1" aria-hidden="true" />
          <span aria-hidden="true">{count}</span>
          <span className="visually-hidden">{countText}</span>
        </span>
        <button
          type="button"
          className="btn-close responses-selection-clear"
          aria-label={t('dashboard_selection_clear')}
          title={t('dashboard_selection_clear')}
          onClick={onClear}
        />
      </span>
      {showFilter && (
        <button
          type="button"
          className={`btn btn-sm ${onlySelected ? 'btn-primary' : 'btn-outline-primary'} responses-selection-filter`}
          aria-pressed={onlySelected}
          disabled={count === 0}
          onClick={() => onOnlySelectedChange(!onlySelected)}
        >
          {t('dashboard_selection_show_only')}
        </button>
      )}
    </div>
  );
}
