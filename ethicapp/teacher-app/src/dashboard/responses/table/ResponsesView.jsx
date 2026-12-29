// The Respuestas tab (#1529, epic #1502): the responses toolbar and, under
// it, the selected phase's "Por participante" table, frames A to C of the
// dashboard proposal (docs/design/teacher-activity-dashboard/), or its "Por
// ítem" panels, frames G to K (#1532, ../../itemViews/), with the selection
// from the panels to the table, frame I (#1533, ../../selection/). The table
// ports the AngularJS toolbar of activity.view.html and the
// `individual-phase-table` and `group-phase-table` directives. Both follow
// the dashboard state (src/dashboard/state/) live; the names come from the
// page's HiddenNamesProvider (../hiddenNames.jsx).
import { useDeferredValue, useMemo, useState } from 'react';
import {
  filterRowsByParticipant,
  isParticipantRow,
  participantMatchCount,
  phaseResponseCounts
} from '@ethicapp/teacher-helpers/activity-dashboard.js';
import { useTranslation } from '../../../i18n/useTranslation.js';
import ItemPanels from '../../itemViews/ItemPanels.jsx';
import { selectPhaseItemResults } from '../../itemViews/itemResults.js';
import { DASHBOARD_LAYOUTS } from '../../page/useDashboardLayout.js';
import SelectionChip from '../../selection/SelectionChip.jsx';
import { selectedNames, selectedRows } from '../../selection/selectionRows.js';
import { useItemSelection } from '../../selection/useItemSelection.js';
import { LOAD_STATUS } from '../../state/activityStore.js';
import { useActivitySnapshot, usePhaseData, useStartedPhases } from '../../state/hooks.js';
import { useHiddenNames } from '../hiddenNames.jsx';
import ResponsesTable from './ResponsesTable.jsx';
import ResponsesToolbar from './ResponsesToolbar.jsx';
import { RESULTS_VIEWS, useResultsView } from './useResultsView.js';
import './responses.scss';

const NO_IDS = new Set();

function idSet(selection) {
  return selection ? new Set(selection.participantIds) : NO_IDS;
}

/**
 * The toolbar and the table, or the item panels, of the phase `phaseId`,
 * inside a HiddenNamesProvider. The toolbar's switch chooses between them,
 * and the browser keeps the teacher's choice (useResultsView.js). A bar or a
 * group of a panel selects its participants (useItemSelection): the
 * toolbar's chip names the selection, the table highlights its rows, and
 * "Mostrar solo estos" leaves only them, together with the search.
 * @param {{
 *   store: object,
 *   phaseId: number|null,
 *   layout?: 'wide'|'narrow',
 *   onOpenRow?: (target: { kind: 'participant'|'group', id: number|null }) => void,
 *   openDetail?: object|null
 * }} props
 *     - `store`: the activity store (useActivityStore);
 *     - `phaseId`: the selected phase (useSelectedPhase);
 *     - `layout`: the page's layout (useDashboardLayout, DASHBOARD_LAYOUTS);
 *       'narrow', one column, puts the search and the switch on a line of
 *       their own under the heading;
 *     - `onOpenRow`: opens a row in the side panel (#1531); rows are not
 *       interactive without it;
 *     - `openDetail`: what the side panel shows (useResponseDetail
 *       `selection`, #1531), whose rows are marked as current.
 */
export default function ResponsesView({
  store,
  phaseId,
  layout = DASHBOARD_LAYOUTS.WIDE,
  onOpenRow,
  openDetail = null
}) {
  const { t } = useTranslation();
  const state = useActivitySnapshot(store);
  const startedPhases = useStartedPhases(store);
  const phase = usePhaseData(store, phaseId);
  const { namesHidden, setNamesHidden, displayRows } = useHiddenNames();
  const [query, setQuery] = useState('');
  const deferredQuery = useDeferredValue(query);
  const [resultsView, setResultsView] = useResultsView(phase);
  // The panels' statistics, from which the selection takes its label and
  // participants on each render (the same results the panels draw).
  const itemResults = selectPhaseItemResults(state, phaseId, phase);
  const { selection, select, clear, onlySelected, setOnlySelected } = useItemSelection(store, phaseId, itemResults);
  const highlighted = useMemo(() => idSet(selection), [selection]);

  if (!phase) {
    // Before the first phase starts, as the AngularJS dashboard says.
    return state.status === LOAD_STATUS.READY && startedPhases.length === 0 ? (
      <div className="alert alert-warning" role="alert">{t('start_activity_instructions_text')}</div>
    ) : null;
  }

  const team = phase.descriptor?.mode === 'team';
  const rows = displayRows(phase);
  // "Mostrar solo estos" leaves the selected participants, without the group
  // rows; the search then looks among them. The side panel's ↑ ↓ still go
  // through every row of the phase, as they do while searching.
  const searchedRows = onlySelected ? selectedRows(rows, highlighted) : rows;
  const shownRows = filterRowsByParticipant(searchedRows, deferredQuery);
  const searching = deferredQuery.trim() !== '';
  const byParticipant = resultsView === RESULTS_VIEWS.PARTICIPANTS;
  const noMatch = byParticipant && searching && participantMatchCount({ state: searchedRows }, deferredQuery) === 0;

  return (
    <div className={`responses-view responses-view-${layout === DASHBOARD_LAYOUTS.NARROW ? 'narrow' : 'wide'}`}>
      <ResponsesToolbar
        phase={phase}
        counts={phaseResponseCounts(phase)}
        resultsView={resultsView}
        onResultsViewChange={setResultsView}
        query={query}
        onQueryChange={setQuery}
        namesHidden={namesHidden}
        onNamesHiddenChange={setNamesHidden}
        selection={selection && (
          <SelectionChip
            selection={selection}
            names={selectedNames(rows, highlighted, { team, groupLabel: t('group_label') })}
            onClear={clear}
            showFilter={byParticipant}
            onlySelected={onlySelected}
            onOnlySelectedChange={setOnlySelected}
          />
        )}
      />
      {noMatch && (
        <p className="small text-body-secondary responses-search-empty" role="status">
          {t(onlySelected ? 'dashboard_selection_search_no_match' : 'dashboard_participant_search_no_match', {
            query: deferredQuery
          })}
          <button type="button" className="btn btn-outline-secondary btn-sm ms-2" onClick={() => setQuery('')}>
            {t('dashboard_participant_search_clear')}
          </button>
        </p>
      )}
      {rows.length === 0 && <p className="text-body-secondary">{t('waiting_for_responses_text')}</p>}
      {rows.length > 0 && !byParticipant && (
        // Keyed by phase: the expanded panel and each panel's view start
        // over in another phase.
        <ItemPanels
          key={phaseId}
          store={store}
          phaseId={phaseId}
          phase={phase}
          selection={selection}
          onSelect={select}
        />
      )}
      {rows.length > 0 && byParticipant && (
        <ResponsesTable
          phase={phase}
          rows={shownRows}
          participantCount={rows.filter(isParticipantRow).length}
          onOpenRow={onOpenRow}
          highlighted={highlighted}
          openDetail={openDetail}
        />
      )}
    </div>
  );
}
