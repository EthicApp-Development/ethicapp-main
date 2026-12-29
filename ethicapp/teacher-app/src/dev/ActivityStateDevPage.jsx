import { useCallback, useState } from 'react';
import { useParams } from 'react-router';
import { hiddenNamePhase } from '@ethicapp/teacher-helpers/hidden-names.js';
import { isApiError } from '../api/apiError.js';
import {
  useActivityNotice,
  useActivitySnapshot,
  useActivityStore,
  usePseudonymNumbers,
  useSelectedPhase,
  useStartedPhases
} from '../dashboard/state/hooks.js';
import {
  selectActivityStatus,
  selectCurrentPhaseId,
  selectLastPhaseReached,
  selectParticipants,
  selectPhaseClock,
  selectStudentCount
} from '../dashboard/state/selectors.js';
import { useTranslation } from '../i18n/useTranslation.js';
import { useTeacherConnectionState } from '../realtime/hooks.js';

// A development-only page (#1526): /teacher/dev/activity/:id, registered
// only when import.meta.env.DEV, so it is not in the production build. It
// shows the dashboard state of an activity (src/dashboard/state/) as it
// follows the activity's events, so that the store can be checked on the
// Compose stack against the AngularJS dashboard, as /teacher/dev/realtime
// does for the socket. Its text is English and not translated because it
// never ships.

const MAX_NOTICES = 30;

function describeError(error) {
  if (isApiError(error)) {
    return `ApiError kind=${error.kind} status=${error.status ?? '-'} code=${error.code ?? '-'}: ${error.message}`;
  }
  return error ? String(error.message ?? error) : '-';
}

function describeOutcome(result) {
  const { outcome, ok, error, ...details } = result;
  const label = outcome ?? (ok ? 'ok' : 'failed');
  const detail = Object.entries(details)
    .filter(([, value]) => value !== undefined && value !== null && typeof value !== 'object')
    .map(([key, value]) => `${key}=${value}`)
    .join(' ');
  return [label, detail, error ? describeError(error) : ''].filter(Boolean).join(' ');
}

function cell(value) {
  return value === null || value === undefined || value === '' ? '-' : String(value);
}

function PhaseTable({ phaseData }) {
  const team = phaseData.descriptor.mode === 'team';
  const columns = phaseData.items.filter((item) => item.available);

  return (
    <table className="table table-sm small" data-testid="phase-rows">
      <thead>
        <tr>
          <th scope="col">Participant</th>
          {team && <th scope="col">Group</th>}
          {team && <th scope="col">Letter</th>}
          <th scope="col">Messages</th>
          {columns.map((item) => (
            <th scope="col" key={item.itemInstanceId} title={item.plainText}>
              {`r${item.number}`}{item.revision > 1 ? ` (rev ${item.revision})` : ''}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {phaseData.state.map((row) => (row.groupStatistics ? (
          <tr key={`group-${row.groupId ?? row.groupNumber}`} className="table-secondary">
            <th scope="row">{row.groupName ?? `Group ${row.groupNumber}`}</th>
            <td>{cell(row.groupNumber)}</td>
            <td>-</td>
            <td>{cell(row.totalChatCount)}</td>
            {columns.map((item) => (
              <td key={item.itemInstanceId}>
                {`avg ${cell(row[`averageR${item.number}`])} cv ${cell(row[`cvR${item.number}`])}`}
              </td>
            ))}
          </tr>
        ) : (
          <tr key={`user-${row.userId}`}>
            <th scope="row">{row.userName}</th>
            {team && <td>{cell(row.groupNumber)}</td>}
            {team && <td>{cell(row.groupLetter)}</td>}
            <td>{cell(row.totalChatCount)}</td>
            {columns.map((item) => (
              <td key={item.itemInstanceId} title={row[`commentR${item.number}`] ?? ''}>
                {cell(row[`r${item.number}`])}
              </td>
            ))}
          </tr>
        )))}
      </tbody>
    </table>
  );
}

export default function ActivityStateDevPage() {
  const { id } = useParams();
  const sessionId = Number(id);
  const store = useActivityStore(sessionId);
  const state = useActivitySnapshot(store);
  const startedPhases = useStartedPhases(store);
  const { selectedPhaseId, selectedPhase, selectPhase } = useSelectedPhase(store);
  const { status: connection } = useTeacherConnectionState();
  const { t } = useTranslation();
  const [namesHidden, setNamesHidden] = useState(false);
  const numbers = usePseudonymNumbers(store, namesHidden);
  const [notices, setNotices] = useState([]);
  const [lastAction, setLastAction] = useState('-');
  const [confirmingFinish, setConfirmingFinish] = useState(false);

  useActivityNotice(store, null, useCallback((notice) => {
    setNotices((previous) => [
      { at: new Date().toISOString(), text: JSON.stringify(notice) },
      ...previous
    ].slice(0, MAX_NOTICES));
  }, []));

  const runAction = (label, action) => async () => {
    setLastAction(`${label}: running...`);
    const result = await action();
    setLastAction(`${label}: ${describeOutcome(result ?? { ok: true })}`);
  };

  const finish = async () => {
    setConfirmingFinish(false);
    await runAction('Finish activity', store.finishActivity)();
  };

  const clock = selectPhaseClock(state);
  const shownPhase = namesHidden ? hiddenNamePhase(selectedPhase, { numbers, translate: t }) : selectedPhase;
  const participants = selectParticipants(state);

  return (
    <div className="container-fluid py-4">
      <h1 className="h4">Activity state test page</h1>
      <p className="text-body-secondary small">
        Development only. Open a running activity of yours, then act on it from another browser (a participant
        joins, answers, chats) or from the AngularJS dashboard (start a phase, add a minute) and watch this
        state follow.
      </p>

      <section className="mb-3">
        <h2 className="h6">Activity {sessionId}</h2>
        <ul className="list-unstyled small mb-0">
          <li>Socket: <code data-testid="connection-status">{connection}</code></li>
          <li>Load: <code data-testid="load-status">{state.status}</code>{state.error && ` (${describeError(state.error)})`}</li>
          <li>Status: <code data-testid="activity-status">{cell(selectActivityStatus(state))}</code></li>
          <li>
            Current phase: <code data-testid="current-phase">{cell(selectCurrentPhaseId(state))}</code>
            {' '}number {cell(state.descriptor?.currentPhase?.number)} of {cell(state.descriptor?.design?.phases?.length)}
            {selectLastPhaseReached(state) && ' (last phase)'}
          </li>
          <li>Students joined: <span data-testid="student-count">{selectStudentCount(state)}</span></li>
          <li>
            Clock: {clock
              ? <code>{`phase ${clock.phaseId} ${clock.timeMode} ends ${cell(clock.endsAt)} offset ${clock.offsetMs} ms`}</code>
              : '-'}
          </li>
          <li>Pending: <code>{JSON.stringify(state.pending)}</code></li>
        </ul>
      </section>

      <section className="mb-3">
        <h2 className="h6">Actions</h2>
        <div className="d-flex flex-wrap gap-2 mb-2">
          <button
            type="button"
            className="btn btn-outline-primary btn-sm"
            disabled={state.pending.nextPhase}
            onClick={runAction('Start next phase', store.startNextPhase)}
          >
            Start next phase
          </button>
          <button
            type="button"
            className="btn btn-outline-secondary btn-sm"
            disabled={!selectedPhaseId}
            onClick={runAction('Read phase again', () => store.refreshPhase(selectedPhaseId))}
          >
            Read selected phase again
          </button>
          <button type="button" className="btn btn-outline-secondary btn-sm" onClick={runAction('Resync', store.resync)}>
            Read everything again
          </button>
          {confirmingFinish ? (
            <button type="button" className="btn btn-danger btn-sm" onClick={finish}>Confirm finish</button>
          ) : (
            <button
              type="button"
              className="btn btn-outline-danger btn-sm"
              disabled={state.pending.finish}
              onClick={() => setConfirmingFinish(true)}
            >
              Finish activity
            </button>
          )}
          <div className="form-check form-switch ms-2">
            <input
              id="names-hidden"
              className="form-check-input"
              type="checkbox"
              checked={namesHidden}
              onChange={(event) => setNamesHidden(event.target.checked)}
            />
            <label className="form-check-label small" htmlFor="names-hidden">Hide names</label>
          </div>
        </div>
        <p className="small mb-0">Last action: <code data-testid="last-action">{lastAction}</code></p>
      </section>

      <section className="mb-3">
        <h2 className="h6">Started phases</h2>
        <div className="btn-group btn-group-sm mb-2" role="group" aria-label="Started phases">
          {startedPhases.map((phaseData) => (
            <button
              key={phaseData.descriptor.id}
              type="button"
              className={`btn ${phaseData.descriptor.id === selectedPhaseId ? 'btn-primary' : 'btn-outline-primary'}`}
              onClick={() => selectPhase(phaseData.descriptor.id)}
            >
              {`Phase ${phaseData.descriptor.number} (${phaseData.descriptor.mode ?? 'individual'})`}
            </button>
          ))}
        </div>
        {shownPhase ? <PhaseTable phaseData={shownPhase} /> : <p className="small text-body-secondary">No phase yet.</p>}
      </section>

      <section className="mb-3">
        <h2 className="h6">Participants</h2>
        <ul className="small" data-testid="participants">
          {participants.map((user) => (
            <li key={user.id}>{`${user.name} (id ${user.id}, role ${user.role ?? '-'})`}</li>
          ))}
        </ul>
      </section>

      <section>
        <h2 className="h6">Notices</h2>
        {notices.length === 0 ? (
          <p className="small text-body-secondary">No notice yet.</p>
        ) : (
          <ul className="small list-unstyled">
            {notices.map(({ at, text }, index) => (
              <li key={`${at}-${index}`}><span className="text-nowrap">{at}</span> <code>{text}</code></li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
