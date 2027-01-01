import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPhaseDraftStore, draftsOfPhaseItems, keepUnsavedDrafts } from '../../../utils/phaseDrafts.js';

const sharedStore = createPhaseDraftStore();

/**
 * The student's unsent answers of an activity, by phase and item instance
 * (#1118, #1377):
 * page state mirrored on the device (utils/phaseDrafts.js), so a reload
 * restores them.
 *
 * - A phase's drafts are restored once, when the phase first appears in the
 *   activity state; what the page already holds wins over the device.
 * - The device keeps only drafts that differ from the stored answers, and is
 *   brought up to date whenever the drafts or the stored answers change: an
 *   answer submitted, by the student or for them, leaves no draft behind
 *   once the activity state is reloaded.
 *
 * @param {object} options
 * @param {number} options.userId
 * @param {number} options.sessionId
 * @param {Array<object>} options.phases - full_state's phases.
 * @param {boolean} options.enabled - The activity started; each item's type
 *     says whether it keeps drafts (utils/phaseDrafts.js).
 * - After a restart of a phase (epic #1414), `keepDraftsOfPhaseItems(phase)`
 *   with the reloaded phase drops, on the page and on the device, the drafts
 *   of item instances the phase no longer lists.
 *
 * @returns {{ draftsByPhaseId: object, draftsRef: { current: object }, setItemDraft: Function, keepDraftsOfPhaseItems: Function }}
 */
export function usePhaseDrafts({ userId, sessionId, phases, enabled, store = sharedStore }) {
  const [draftsByPhaseId, setDraftsByPhaseId] = useState({});
  const draftsRef = useRef(draftsByPhaseId);
  const restoredPhaseIdsRef = useRef(new Set());
  const scopeKey = `${Number(userId)}:${Number(sessionId)}`;
  const isActive = Boolean(enabled) && Number.isInteger(Number(userId)) && Number(userId) > 0
    && Number.isInteger(Number(sessionId)) && Number(sessionId) > 0;

  // Another activity or user starts from nothing: the page's drafts are
  // dropped while rendering, so the last activity's never show in the new
  // one, and the phases restored are forgotten once the render commits.
  const [draftsScopeKey, setDraftsScopeKey] = useState(scopeKey);
  if (draftsScopeKey !== scopeKey) {
    setDraftsScopeKey(scopeKey);
    setDraftsByPhaseId({});
  }

  // The ref follows the drafts as each render commits, before the effects
  // below and before a timer or socket event of the deadline sender reads it.
  // keepDraftsOfPhaseItems() also writes it, ahead of the next render.
  useLayoutEffect(() => {
    draftsRef.current = draftsByPhaseId;
  }, [draftsByPhaseId]);

  useEffect(() => {
    restoredPhaseIdsRef.current = new Set();
  }, [scopeKey]);

  // Expired drafts go when an activity that keeps drafts opens.
  useEffect(() => {
    if (isActive) store.prune();
  }, [isActive, scopeKey, store]);

  useEffect(() => {
    if (!isActive || !Array.isArray(phases)) return;

    const restored = {};
    phases.forEach((phase) => {
      const phaseId = Number(phase?.id);
      if (!Number.isInteger(phaseId) || phaseId <= 0 || restoredPhaseIdsRef.current.has(phaseId)) return;
      restoredPhaseIdsRef.current.add(phaseId);

      const scope = { userId, sessionId, phaseId };
      const kept = keepUnsavedDrafts(phase, store.load(scope));
      // Drafts submitted since they were kept are of no further use.
      store.save(scope, kept);
      if (Object.keys(kept).length > 0) restored[phaseId] = kept;
    });

    if (Object.keys(restored).length > 0) {
      setDraftsByPhaseId((previous) => {
        const next = { ...previous };
        Object.entries(restored).forEach(([phaseId, tasks]) => {
          const current = previous[phaseId] ?? {};
          next[phaseId] = { ...tasks };
          Object.entries(current).forEach(([itemInstanceId, draft]) => {
            next[phaseId][itemInstanceId] = { ...(tasks[itemInstanceId] ?? {}), ...draft };
          });
        });
        return next;
      });
    }
  }, [isActive, phases, sessionId, store, userId]);

  // The device follows the page, phase by phase.
  useEffect(() => {
    if (!isActive || !Array.isArray(phases)) return;

    phases.forEach((phase) => {
      const phaseId = Number(phase?.id);
      if (!restoredPhaseIdsRef.current.has(phaseId) || !draftsByPhaseId[phaseId]) return;
      store.save({ userId, sessionId, phaseId }, keepUnsavedDrafts(phase, draftsByPhaseId[phaseId]));
    });
  }, [draftsByPhaseId, isActive, phases, sessionId, store, userId]);

  const setItemDraft = useCallback((phaseId, itemInstanceId, partialUpdate) => {
    if (!Number.isInteger(phaseId) || phaseId <= 0) {
      return;
    }

    setDraftsByPhaseId((previous) => ({
      ...previous,
      [phaseId]: {
        ...(previous[phaseId] ?? {}),
        [itemInstanceId]: {
          ...((previous[phaseId] ?? {})[itemInstanceId] ?? {}),
          ...partialUpdate
        }
      }
    }));
  }, []);

  const keepDraftsOfPhaseItems = useCallback((phase) => {
    const phaseId = Number(phase?.id);
    if (!Number.isInteger(phaseId) || phaseId <= 0) return;

    const kept = draftsOfPhaseItems(phase, draftsRef.current[phaseId]);
    draftsRef.current = { ...draftsRef.current, [phaseId]: kept };
    setDraftsByPhaseId((previous) => ({ ...previous, [phaseId]: draftsOfPhaseItems(phase, previous[phaseId]) }));
    if (isActive) store.save({ userId, sessionId, phaseId }, keepUnsavedDrafts(phase, kept));
  }, [isActive, sessionId, store, userId]);

  return { draftsByPhaseId, draftsRef, setItemDraft, keepDraftsOfPhaseItems };
}
