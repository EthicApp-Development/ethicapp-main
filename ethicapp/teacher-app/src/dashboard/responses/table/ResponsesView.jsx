// The "Por participante" view of the Respuestas tab (#1529, epic #1502): the
// responses toolbar and the selected phase's table, frames A to C of the
// dashboard proposal (docs/design/teacher-activity-dashboard/). It ports the
// AngularJS toolbar of activity.view.html and the `individual-phase-table`
// and `group-phase-table` directives. The rows come from the dashboard state
// (src/dashboard/state/) and follow it live; the names come from the page's
// HiddenNamesProvider (../hiddenNames.jsx).
import { useDeferredValue, useMemo, useState } from 'react';
import {
  filterRowsByParticipant,
  isParticipantRow,
  participantMatchCount,
  phaseResponseCounts
} from '@ethicapp/teacher-helpers/activity-dashboard.js';
import { useTranslation } from '../../../i18n/useTranslation.js';
import { DASHBOARD_LAYOUTS } from '../../page/useDashboardLayout.js';
import { LOAD_STATUS } from '../../state/activityStore.js';
import { useActivitySnapshot, usePhaseData, useStartedPhases } from '../../state/hooks.js';
import { useHiddenNames } from '../hiddenNames.jsx';
import ResponsesTable from './ResponsesTable.jsx';
import ResponsesToolbar from './ResponsesToolbar.jsx';
import './responses.scss';

const NO_IDS = new Set();

function idSet(ids) {
  if (!ids) {
    return NO_IDS;
  }
  return new Set([...ids].map(Number).filter((id) => Number.isInteger(id) && id > 0));
}

/**
 * The toolbar and the table of the phase `phaseId`, inside a
 * HiddenNamesProvider.
 * @param {{
 *   store: object,
 *   phaseId: number|null,
 *   layout?: 'wide'|'narrow',
 *   onOpenRow?: (target: { kind: 'participant'|'group', id: number|null }) => void,
 *   highlightedParticipantIds?: Iterable<number>
 * }} props
 *     - `store`: the activity store (useActivityStore);
 *     - `phaseId`: the selected phase (useSelectedPhase);
 *     - `layout`: the page's layout (useDashboardLayout, DASHBOARD_LAYOUTS);
 *       'narrow', one column, puts the search and the switch on a line of
 *       their own under the heading;
 *     - `onOpenRow`: opens a row in the side panel (#1531); rows are not
 *       interactive without it;
 *     - `highlightedParticipantIds`: participants whose rows are highlighted,
 *       such as the selection from the item panels (#1533).
 */
export default function ResponsesView({
  store,
  phaseId,
  layout = DASHBOARD_LAYOUTS.WIDE,
  onOpenRow,
  highlightedParticipantIds
}) {
  const { t } = useTranslation();
  const state = useActivitySnapshot(store);
  const startedPhases = useStartedPhases(store);
  const phase = usePhaseData(store, phaseId);
  const { namesHidden, setNamesHidden, displayRows } = useHiddenNames();
  const [query, setQuery] = useState('');
  const deferredQuery = useDeferredValue(query);
  const highlighted = useMemo(() => idSet(highlightedParticipantIds), [highlightedParticipantIds]);

  if (!phase) {
    // Before the first phase starts, as the AngularJS dashboard says.
    return state.status === LOAD_STATUS.READY && startedPhases.length === 0 ? (
      <div className="alert alert-warning" role="alert">{t('start_activity_instructions_text')}</div>
    ) : null;
  }

  const rows = displayRows(phase);
  const shownRows = filterRowsByParticipant(rows, deferredQuery);
  const searching = deferredQuery.trim() !== '';
  const noMatch = searching && participantMatchCount({ state: rows }, deferredQuery) === 0;

  return (
    <div className={`responses-view responses-view-${layout === DASHBOARD_LAYOUTS.NARROW ? 'narrow' : 'wide'}`}>
      <ResponsesToolbar
        phase={phase}
        counts={phaseResponseCounts(phase)}
        query={query}
        onQueryChange={setQuery}
        namesHidden={namesHidden}
        onNamesHiddenChange={setNamesHidden}
      />
      {noMatch && (
        <p className="small text-body-secondary responses-search-empty" role="status">
          {t('dashboard_participant_search_no_match', { query: deferredQuery })}
          <button type="button" className="btn btn-outline-secondary btn-sm ms-2" onClick={() => setQuery('')}>
            {t('dashboard_participant_search_clear')}
          </button>
        </p>
      )}
      {rows.length === 0 ? (
        <p className="text-body-secondary">{t('waiting_for_responses_text')}</p>
      ) : (
        <ResponsesTable
          phase={phase}
          rows={shownRows}
          participantCount={rows.filter(isParticipantRow).length}
          onOpenRow={onOpenRow}
          highlighted={highlighted}
        />
      )}
    </div>
  );
}
