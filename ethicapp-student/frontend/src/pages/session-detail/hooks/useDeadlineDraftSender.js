import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getStudentSocket } from '../../../services/studentSocket.js';
import { errorLogDetails } from '../../../utils/logDetails.js';
import { createDraftOutcomeStore, unsentDrafts } from '../../../utils/phaseDrafts.js';
import { itemInstanceIdOf, phaseItems } from '@ethicapp/shared/participant-items/phaseItems.js';
import { isPhaseRestart } from '../activityChanges.js';
import { useLatest } from './useLatest.js';
import {
  createDeadlineDraftSender,
  createPhaseRestartRetirement,
  nextOutcomeRecord,
  noticeFromRecords,
  outcomeRecordOfPhaseItems,
  previousPhaseId,
  restartedRunItemIds,
  storedOutcomeRecord
} from '../deadlineDraftSender.js';

// A restarted phase's outcomes start again from nothing.
const EMPTY_OUTCOME_RECORD = Object.freeze({ tasks: {}, final: false, dismissed: false });

const sharedOutcomeStore = createDraftOutcomeStore();

function phaseById(phases, phaseId) {
  return Array.isArray(phases) ? phases.find((phase) => Number(phase?.id) === Number(phaseId)) ?? null : null;
}

function positiveInteger(value) {
  const number = Number(value);
  return Number.isInteger(number) && number > 0 ? number : null;
}

/**
 * Sends the student's unsent answers when a hard-mode phase runs out of
 * time (#1118): a deadlineDraftSender fed by the phase clock's snapshots
 * and the `onPhaseTransition` socket event.
 *
 * On a restart of a phase (epic #1414) the sender stops watching the
 * phase's deadline at once. `phaseReloaded` hands it the phase as reloaded
 * after the restart, while still current: only then are the item instances
 * the page held for the phase retired and the phase's outcomes cleared, so
 * a restart event that arrives after the activity moved on changes nothing
 * (createPhaseRestartRetirement(), wave 3 review L2).
 *
 * A phase's outcomes keep only the item instances the phase lists, when
 * they come back from the device and on every load of the phases: a restart
 * the page never saw leaves nothing of the old run (wave 3 review L3).
 *
 * What became of each phase's drafts is kept on the device next to the
 * drafts (utils/phaseDrafts.js, `createDraftOutcomeStore`), so the notes
 * under the items and the page notice outlive a reload, and a sender
 * created again starts from them.
 *
 * @param {object} options
 * @param {number} options.sessionId
 * @param {number} options.userId
 * @param {boolean} options.canRestore - The activity started (or finished).
 * @param {boolean} options.enabled - Also in progress: the sender runs.
 * @param {object} options.timer - useActivityPhaseTimer()'s snapshot.
 * @param {Array<object>} options.phases - full_state's phases.
 * @param {{ current: object }} options.draftsRef - usePhaseDrafts()'s drafts by phase.
 * @param {Function} options.submitActivityResponse
 * @param {Function} options.loadFullState
 * @returns {{ trackManual: Function, phaseReloaded: Function, outcomesByPhaseId: object, notice: object|null, dismissNotice: Function }}
 */
export function useDeadlineDraftSender({
  sessionId,
  userId,
  canRestore,
  enabled,
  timer,
  phases,
  draftsRef,
  submitActivityResponse,
  loadFullState,
  store = sharedOutcomeStore
}) {
  const [recordsByPhaseId, setRecordsByPhaseId] = useState({});
  const recordsRef = useRef(recordsByPhaseId);
  const loadedPhaseIdsRef = useRef(new Set());
  const senderRef = useRef(null);
  const retirementRef = useRef(null);
  const phasesRef = useLatest(phases);
  const dependenciesRef = useLatest({ submitActivityResponse, loadFullState });
  const activeSessionId = positiveInteger(sessionId);
  const activeUserId = positiveInteger(userId);
  const scopeKey = `${activeUserId}:${activeSessionId}`;
  const canKeep = Boolean(canRestore) && activeSessionId !== null && activeUserId !== null;
  const isActive = canKeep && Boolean(enabled);

  const scopeOf = useCallback((phaseId) => ({
    userId: activeUserId,
    sessionId: activeSessionId,
    phaseId
  }), [activeSessionId, activeUserId]);

  const applyRecord = useCallback((phaseId, record) => {
    recordsRef.current = { ...recordsRef.current, [phaseId]: record };
    setRecordsByPhaseId(recordsRef.current);
    store.save(scopeOf(phaseId), storedOutcomeRecord(record));
  }, [scopeOf, store]);

  // Another activity or user starts from nothing: the outcomes shown are
  // dropped while rendering, so the last activity's notice never shows in the
  // new one, and the records the sender reads once the render commits.
  const [recordsScopeKey, setRecordsScopeKey] = useState(scopeKey);
  if (recordsScopeKey !== scopeKey) {
    setRecordsScopeKey(scopeKey);
    setRecordsByPhaseId({});
  }

  useEffect(() => {
    recordsRef.current = {};
    loadedPhaseIdsRef.current = new Set();
  }, [scopeKey]);

  useEffect(() => {
    if (canKeep) store.prune();
  }, [canKeep, scopeKey, store]);

  // Each phase's outcomes come back from the device once, when the phase
  // first appears. On every load of the phases, a phase's outcomes keep only
  // the item instances it lists.
  useEffect(() => {
    if (!canKeep || !Array.isArray(phases)) return;

    let records = recordsRef.current;
    let changed = false;
    phases.forEach((phase) => {
      const phaseId = positiveInteger(phase?.id);
      if (phaseId === null) return;
      let record = records[phaseId] ?? null;
      if (!loadedPhaseIdsRef.current.has(phaseId)) {
        loadedPhaseIdsRef.current.add(phaseId);
        record ??= store.load(scopeOf(phaseId));
      }
      const kept = outcomeRecordOfPhaseItems(record, phase);
      if (kept === (records[phaseId] ?? null)) return;

      records = { ...records };
      if (kept) records[phaseId] = kept;
      else delete records[phaseId];
      changed = true;
      if (record && kept !== record) store.save(scopeOf(phaseId), storedOutcomeRecord(kept ?? { tasks: {} }));
    });

    if (changed) {
      recordsRef.current = records;
      setRecordsByPhaseId(records);
    }
  }, [canKeep, phases, scopeOf, store]);

  useEffect(() => {
    if (!isActive) {
      return undefined;
    }

    let disposed = false;
    let socket = null;

    const sender = createDeadlineDraftSender({
      collectUnsent: (phaseId) => unsentDrafts(phaseById(phasesRef.current, phaseId), draftsRef.current?.[phaseId]),
      submit: (responsePayload) => dependenciesRef.current.submitActivityResponse({
        sessionId: activeSessionId,
        responsePayload
      }),
      afterSent: () => dependenciesRef.current.loadFullState({
        sessionId: activeSessionId,
        userId: activeUserId,
        invalidate: true
      }),
      loadOutcomes: (phaseId) => outcomeRecordOfPhaseItems(
        recordsRef.current[phaseId] ?? store.load(scopeOf(phaseId)),
        phaseById(phasesRef.current, phaseId)
      )?.tasks ?? {},
      onOutcome: (report) => {
        if (disposed) return;
        const previous = recordsRef.current[report.phaseId] ?? store.load(scopeOf(report.phaseId));
        applyRecord(report.phaseId, nextOutcomeRecord(previous, report));
      },
      onError: (error) => {
        // Ids, and the error's name, code and status: an answer can quote the
        // student (#1139).
        console.debug('[student] could not send an answer at the deadline', {
          sessionId: activeSessionId,
          ...errorLogDetails(error)
        });
      }
    });
    senderRef.current = sender;
    const retirement = createPhaseRestartRetirement(sender);
    retirementRef.current = retirement;

    const handlePhaseTransition = (payload) => {
      const payloadSessionId = Number(payload?.sessionId);
      if (Number.isInteger(payloadSessionId) && payloadSessionId > 0 && payloadSessionId !== activeSessionId) return;
      const phaseId = positiveInteger(payload?.phaseId);
      // Applied once the reload finds the phase still current (phaseReloaded).
      if (isPhaseRestart(payload) && phaseId !== null) {
        retirement.restartAnnounced(phaseId, restartedRunItemIds(
          phaseById(phasesRef.current, phaseId),
          draftsRef.current?.[phaseId]
        ));
      }
      sender.phaseTransition(payload, previousPhaseId(phasesRef.current, payload?.phaseNumber));
    };

    getStudentSocket()
      .then((instance) => {
        if (disposed) return;
        socket = instance;
        socket.on('onPhaseTransition', handlePhaseTransition);
      })
      .catch(() => {
        // useActivityRealtimeSync reports the socket's failures; the
        // deadline timers still send.
      });

    return () => {
      disposed = true;
      sender.dispose();
      if (senderRef.current === sender) senderRef.current = null;
      if (retirementRef.current === retirement) retirementRef.current = null;
      if (socket) socket.off('onPhaseTransition', handlePhaseTransition);
    };
  }, [activeSessionId, activeUserId, applyRecord, dependenciesRef, draftsRef, isActive, phasesRef, scopeOf, store]);

  useEffect(() => {
    senderRef.current?.timerChanged(timer);
  }, [timer, isActive]);

  const trackManual = useCallback((payload, send) => (
    senderRef.current ? senderRef.current.trackManual(payload, send) : Promise.resolve().then(send)
  ), []);

  // The phase as loaded after its restart, still current: its instances are
  // the new run's, the old run's are retired, and its outcomes start again.
  const phaseReloaded = useCallback((phase) => {
    const phaseId = positiveInteger(phase?.id);
    if (phaseId === null) return;
    const applied = retirementRef.current?.restartReloaded(phaseId, phaseItems(phase).map(itemInstanceIdOf));
    if (applied) applyRecord(phaseId, EMPTY_OUTCOME_RECORD);
  }, [applyRecord]);

  const outcomesByPhaseId = useMemo(() => Object.fromEntries(
    Object.entries(recordsByPhaseId).map(([phaseId, record]) => [phaseId, record?.tasks ?? {}])
  ), [recordsByPhaseId]);

  const notice = useMemo(() => noticeFromRecords(recordsByPhaseId, phases), [phases, recordsByPhaseId]);

  const dismissNotice = useCallback(() => {
    if (!notice) return;
    const record = recordsRef.current[notice.phaseId];
    if (record) applyRecord(notice.phaseId, { ...record, dismissed: true });
  }, [applyRecord, notice]);

  return { trackManual, phaseReloaded, outcomesByPhaseId, notice, dismissNotice };
}
