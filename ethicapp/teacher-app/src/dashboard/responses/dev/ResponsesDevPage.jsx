import { useMemo, useState } from 'react';
import { useParams } from 'react-router';
import { DASHBOARD_LAYOUTS } from '../../page/useDashboardLayout.js';
import { useActivityStore, useSelectedPhase, useStartedPhases } from '../../state/hooks.js';
import { HiddenNamesProvider } from '../hiddenNames.jsx';
import ResponsesView from '../table/ResponsesView.jsx';

// A development-only page (#1529): /teacher/dev/activity/:id/responses,
// registered only when import.meta.env.DEV, so it is not in the production
// build. The dashboard page (#1527) shows the table too, but until the phase
// navigator of #1528 is mounted there, this page's plain phase selector is
// the way to check an earlier phase. A click on a row
// highlights that participant, to check `highlightedParticipantIds`. Its own
// text is English and not translated because it never ships.

function PhaseSelector({ store, selectedPhaseId, selectPhase }) {
  const startedPhases = useStartedPhases(store);

  return (
    <div className="btn-group btn-group-sm mb-3" role="group" aria-label="Started phases">
      {startedPhases.map((phaseData) => (
        <button
          key={phaseData.descriptor.id}
          type="button"
          className={`btn ${phaseData.descriptor.id === selectedPhaseId ? 'btn-primary' : 'btn-outline-primary'}`}
          aria-pressed={phaseData.descriptor.id === selectedPhaseId}
          onClick={() => selectPhase(phaseData.descriptor.id)}
        >
          {`Phase ${phaseData.descriptor.number} (${phaseData.descriptor.mode ?? 'individual'})`}
        </button>
      ))}
    </div>
  );
}

export default function ResponsesDevPage() {
  const { id } = useParams();
  const store = useActivityStore(Number(id));
  const { selectedPhaseId, selectPhase } = useSelectedPhase(store);
  const [opened, setOpened] = useState(null);
  const [narrow, setNarrow] = useState(false);

  const highlighted = useMemo(() => (opened?.kind === 'participant' && opened.id ? [opened.id] : []), [opened]);

  return (
    <HiddenNamesProvider store={store}>
      <div className="container-fluid py-4">
        <h1 className="h4">Response table test page</h1>
        <p className="text-body-secondary small">
          Development only. Open an activity of yours, then answer from another browser and watch the table follow.
        </p>
        <div className="d-flex flex-wrap align-items-center gap-3 small mb-2">
          <span>Last opened row: <code data-testid="opened-row">{opened ? `${opened.kind} ${opened.id}` : '-'}</code></span>
          <div className="form-check mb-0">
            <input
              id="narrow-layout"
              className="form-check-input"
              type="checkbox"
              checked={narrow}
              onChange={(event) => setNarrow(event.target.checked)}
            />
            <label className="form-check-label" htmlFor="narrow-layout">Narrow layout</label>
          </div>
        </div>
        <PhaseSelector store={store} selectedPhaseId={selectedPhaseId} selectPhase={selectPhase} />
        <ResponsesView
          store={store}
          phaseId={selectedPhaseId}
          layout={narrow ? DASHBOARD_LAYOUTS.NARROW : DASHBOARD_LAYOUTS.WIDE}
          onOpenRow={setOpened}
          highlightedParticipantIds={highlighted}
        />
      </div>
    </HiddenNamesProvider>
  );
}
