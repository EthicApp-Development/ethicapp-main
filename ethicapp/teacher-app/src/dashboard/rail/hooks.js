// The rail's React hooks (#1528, epic #1502): its navigator rows from the
// dashboard state, and what its cards read from the server besides the
// store: the launch notice, the tutor modes, the phase's AI services and the
// design's case.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { phaseNavigatorRows } from '@ethicapp/teacher-helpers/activity-dashboard.js';
import { activityTutorModeNotices, announcesTutorSession } from '@ethicapp/teacher-helpers/tutor-modes.js';
import { useTranslation } from '../../i18n/useTranslation.js';
import { useActivitySnapshot, useStartedPhases } from '../state/hooks.js';
import { ACTIVITY_NOTICES } from '../state/activityStore.js';
import { selectCurrentPhaseId, selectDesign } from '../state/selectors.js';
import { describePhaseServices } from './phaseServices.js';
import { isClampedOverflowing } from './railData.js';

// Tutor sessions announced together are read once, as in the AngularJS
// tutor-mode-warnings component.
export const TUTOR_MODES_RELOAD_DELAY_MS = 300;

// What the rail keeps per open activity, so that a rail mounted again (the
// page crossing 1200 px, or folding into dots) neither reads again nor shows
// a notice the teacher closed. Each read is `{ key, request, value }`: the
// request, and its answer once it arrives.
const memories = new WeakMap();

function memoryOf(store) {
  let memory = memories.get(store);
  if (!memory) {
    memory = { noticeDismissed: false, reads: new Map() };
    memories.set(store, memory);
  }
  return memory;
}

// The store's read of `name` for `key`, started by `start()` the first time
// or when the key changes. Its answer stays known to later renders.
function sharedRead(store, name, key, start) {
  const { reads } = memoryOf(store);
  let read = reads.get(name);
  if (!read || read.key !== key) {
    read = { key, request: null, value: undefined };
    read.request = start().then((value) => {
      read.value = value;
      return value;
    });
    reads.set(name, read);
  }
  return read.request;
}

// The answer of a shared read already known for `key`, or undefined.
function knownRead(store, name, key) {
  const read = memories.get(store)?.reads.get(name);
  return read?.key === key ? read.value : undefined;
}

function launchNoticeDismissed(store) {
  return memories.get(store)?.noticeDismissed === true;
}

function dismissLaunchNotice(store) {
  memoryOf(store).noticeDismissed = true;
}

/**
 * One row per phase of the design (helpers/activity-dashboard.js
 * phaseNavigatorRows): `{ number, mode, modeKey, phaseId, started, current,
 * answered, participants, progress }`. Phases not started have no id.
 */
export function usePhaseNavigatorRows(store) {
  const state = useActivitySnapshot(store);
  const startedPhases = useStartedPhases(store);
  const designPhases = selectDesign(state)?.phases;
  const currentPhaseId = selectCurrentPhaseId(state);

  return useMemo(
    () => phaseNavigatorRows(designPhases, startedPhases, currentPhaseId),
    [designPhases, startedPhases, currentPhaseId]
  );
}

/** A function that names a navigator row: "Phase 2 · Group". */
export function usePhaseName() {
  const { t } = useTranslation();
  return useCallback((row) => t('dashboard_phase_name', { number: row.number, mode: t(row.modeKey) }), [t]);
}

/**
 * The services that will not run in the activity (GET
 * /activities/:id/launch-notice), read once per activity, and `dismiss`,
 * which hides them until the page is left. A failed read shows none.
 */
export function useLaunchNotice(store, api) {
  const [read, setRead] = useState(() => ({ store, services: knownRead(store, 'notice', api) ?? [] }));

  useEffect(() => {
    let active = true;
    const request = sharedRead(store, 'notice', api, () => api.launchNotice(store.sessionId).catch((error) => {
      console.error('[DashboardRail] Cannot read the launch notice.', error);
      return [];
    }));
    request.then((services) => {
      if (active) {
        setRead({ store, services });
      }
    });
    return () => {
      active = false;
    };
  }, [store, api]);

  const dismiss = useCallback(() => {
    dismissLaunchNotice(store);
    setRead({ store, services: [] });
  }, [store]);

  const shown = read.store === store && !launchNoticeDismissed(store) ? read.services : [];
  return { services: shown, dismiss };
}

/**
 * A phase's basic-mode tutor sessions (helpers/tutor-modes.js
 * activityTutorModeNotices): `{ warnings, basicSelected }`. Read while
 * `enabled`, and again when the socket announces a tutor session in the
 * phase. A failed read keeps what was read.
 */
export function useTutorModeNotices(store, api, phaseId, enabled) {
  const [read, setRead] = useState({ phaseId: null, records: [] });

  useEffect(() => {
    if (!enabled || !phaseId) {
      return undefined;
    }

    let active = true;
    let sequence = 0;
    let timer = null;
    const load = () => {
      const request = ++sequence;
      api.tutorModes(store.sessionId)
        .then((records) => {
          if (active && request === sequence) {
            setRead({ phaseId, records });
          }
        })
        .catch((error) => console.warn('[DashboardRail] Could not load the tutor modes.', error));
    };
    const stop = store.onNotice((notice) => {
      if (notice?.type === ACTIVITY_NOTICES.SERVICE_INSTANTIATED && announcesTutorSession(notice, phaseId)) {
        clearTimeout(timer);
        timer = setTimeout(load, TUTOR_MODES_RELOAD_DELAY_MS);
      }
    });

    load();
    return () => {
      active = false;
      clearTimeout(timer);
      stop();
    };
  }, [store, api, phaseId, enabled]);

  const records = enabled && read.phaseId === phaseId ? read.records : null;
  return useMemo(() => activityTutorModeNotices(records, phaseId), [records, phaseId]);
}

/**
 * The design phase's AI services as the "AI services" card lists them
 * (phaseServices.js), in `locale`, while `enabled`: `{ services, loading }`.
 * They are read again when the phase's services or the language change.
 */
export function usePhaseServices(api, designPhase, locale, enabled) {
  // The services part of the design phase, by value: the design is a new
  // object each time the activity is read again.
  const servicesKey = JSON.stringify(designPhase?.externalServices ?? null);
  const [described, setDescribed] = useState({ key: null, services: [] });
  const requestKey = enabled ? `${locale}|${servicesKey}` : null;

  useEffect(() => {
    if (!requestKey) {
      return undefined;
    }
    let active = true;
    const externalServices = JSON.parse(servicesKey);
    describePhaseServices({ api, designPhase: { externalServices }, locale }).then((services) => {
      if (active) {
        setDescribed({ key: requestKey, services });
      }
    });
    return () => {
      active = false;
    };
  }, [api, locale, servicesKey, requestKey]);

  const ready = requestKey !== null && described.key === requestKey;
  return { services: ready ? described.services : [], loading: requestKey !== null && !ready };
}

/**
 * The case of the activity's design (GET /designs/:id/case), read once per
 * activity and design; null while unknown, for a design without a case, and
 * when it cannot be read.
 */
export function useDesignCase(store, api, designId) {
  const id = Number(designId) > 0 ? Number(designId) : null;
  const [read, setRead] = useState({ id: null, value: null });

  useEffect(() => {
    if (!id) {
      return undefined;
    }
    let active = true;
    const request = sharedRead(store, 'designCase', id, () => api.designCase(id).catch((error) => {
      console.error('[DashboardRail] Cannot read the design\'s case.', error);
      return null;
    }));
    request.then((value) => {
      if (active) {
        setRead({ id, value });
      }
    });
    return () => {
      active = false;
    };
  }, [store, api, id]);

  if (!id) {
    return null;
  }
  return read.id === id ? read.value : knownRead(store, 'designCase', id) ?? null;
}

/**
 * Whether the element behind `ref`, clamped by its style, hides part of its
 * content: measured after each render that changes `content`, and whenever
 * the element or its first child changes size.
 */
export function useClampOverflow(ref, content) {
  const [overflowing, setOverflowing] = useState(false);

  useEffect(() => {
    const element = ref.current;
    if (!element) {
      return undefined;
    }
    const measure = () => setOverflowing(isClampedOverflowing(element));
    const frame = requestAnimationFrame(measure);
    let observer = null;
    if (typeof ResizeObserver === 'function') {
      observer = new ResizeObserver(measure);
      observer.observe(element);
      if (element.firstElementChild) {
        observer.observe(element.firstElementChild);
      }
    }
    return () => {
      cancelAnimationFrame(frame);
      observer?.disconnect();
    };
  }, [ref, content]);

  return overflowing;
}
