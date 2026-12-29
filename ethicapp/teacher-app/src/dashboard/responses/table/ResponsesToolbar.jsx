import { useId } from 'react';
import { useTranslation } from '../../../i18n/useTranslation.js';
import { RESULTS_VIEWS } from './useResultsView.js';

const RESULTS_VIEW_OPTIONS = Object.freeze([
  { view: RESULTS_VIEWS.ITEMS, label: 'dashboard_results_by_item' },
  { view: RESULTS_VIEWS.PARTICIPANTS, label: 'dashboard_results_by_participant' }
]);

/**
 * The responses toolbar: the phase heading ("Fase 1 · Individual"), how many
 * participants answered everything, the switch between "Por ítem" and "Por
 * participante" (#1532), the selection's chip (#1533), the participant
 * search (Por participante only: the item panels count answers and name
 * nobody) and the "Ocultar nombres" switch.
 * @param {{
 *   phase: object,
 *   counts: { answered: number, participants: number },
 *   resultsView: string,
 *   onResultsViewChange: (view: string) => void,
 *   query: string,
 *   onQueryChange: (query: string) => void,
 *   namesHidden: boolean,
 *   onNamesHiddenChange: (hidden: boolean) => void,
 *   selection?: import('react').ReactNode
 * }} props - `resultsView` is one of RESULTS_VIEWS (useResultsView.js);
 *     `selection` the selection's chip (../../selection/SelectionChip.jsx),
 *     after the switch, or nothing.
 */
export default function ResponsesToolbar({
  phase,
  counts,
  resultsView,
  onResultsViewChange,
  query,
  onQueryChange,
  namesHidden,
  onNamesHiddenChange,
  selection = null
}) {
  const { t } = useTranslation();
  const searchId = useId();
  const switchId = useId();
  const mode = t(phase.descriptor?.mode === 'team' ? 'activity_bar_phase_mode_team' : 'activity_bar_phase_mode_individual');

  return (
    <div className="responses-toolbar">
      <h3 className="responses-title">{t('dashboard_phase_name', { number: phase.descriptor?.number, mode })}</h3>
      <span className="badge rounded-pill border text-body bg-body-tertiary fw-normal responses-count">
        {t('dashboard_answered_count', counts)}
      </span>
      <div className="btn-group btn-group-sm responses-results-view" role="group" aria-label={t('dashboard_results_view_label')}>
        {RESULTS_VIEW_OPTIONS.map(({ view, label }) => (
          <button
            type="button"
            key={view}
            className={`btn ${resultsView === view ? 'btn-primary' : 'btn-outline-secondary'}`}
            aria-pressed={resultsView === view}
            onClick={() => onResultsViewChange(view)}
          >
            {t(label)}
          </button>
        ))}
      </div>
      {selection}
      <div className="responses-tools">
        {resultsView === RESULTS_VIEWS.PARTICIPANTS && (
          <div className="responses-search">
            <label className="visually-hidden" htmlFor={searchId}>
              {t(namesHidden ? 'dashboard_participant_search_label_hidden' : 'dashboard_participant_search_label')}
            </label>
            <i className="fa-solid fa-magnifying-glass responses-search-icon" aria-hidden="true" />
            <input
              type="search"
              id={searchId}
              className="form-control form-control-sm"
              value={query}
              onChange={(event) => onQueryChange(event.target.value)}
              placeholder={t('dashboard_participant_search_placeholder')}
              autoComplete="off"
            />
          </div>
        )}
        {/* "Ocultar nombres" (#897): pseudonyms instead of the participants'
            names, to share or project the screen. Off on every load. */}
        <div className="form-check form-switch mb-0 responses-hide-names" title={t('dashboard_hide_names_hint')}>
          <input
            id={switchId}
            className="form-check-input"
            type="checkbox"
            role="switch"
            checked={namesHidden}
            onChange={(event) => onNamesHiddenChange(event.target.checked)}
          />
          <label className="form-check-label" htmlFor={switchId}>{t('dashboard_hide_names')}</label>
        </div>
      </div>
    </div>
  );
}
