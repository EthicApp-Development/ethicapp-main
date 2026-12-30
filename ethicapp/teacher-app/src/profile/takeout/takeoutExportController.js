// What "Download my data" does (#1582, a port of the AngularJS
// TakeoutSectionController of components/takeout-section.component.js,
// epic #1296): it reads the teacher's latest request when it starts and,
// while a package is built, asks again every TAKEOUT_POLL_INTERVAL_MS. A
// poll is scheduled only once the previous request settles, so polls never
// overlap, and none is left behind once the section stops.
//
// A ready package that expires while the section is open stops offering its
// download: the AngularJS digest read the clock on every change, so here a
// timer renders the section again at the expiry.
//
// An administrator viewing the account sees the status, but the API refuses
// the request (IMPERSONATION_NOT_ALLOWED); the section says so.
import {
  TAKEOUT_POLL_INTERVAL_MS,
  TAKEOUT_STATE,
  takeoutErrorKey,
  takeoutState
} from '@ethicapp/teacher-helpers/takeout.js';
import { createSectionStore } from './sectionStore.js';
import { TAKEOUT_REQUEST_OUTCOMES } from './takeoutApi.js';

export const TAKEOUT_EXPORT_NOTICES = Object.freeze({
  impersonation: Object.freeze({ tone: 'warning', key: 'takeout_impersonation_not_allowed' }),
  error: Object.freeze({ tone: 'danger', key: 'takeout_request_error' })
});

// The request button's label: "Request my data", "Request again" after a
// failure, "Request a new package" once the previous one expired.
const REQUEST_LABEL_KEYS = Object.freeze({
  [TAKEOUT_STATE.NONE]: 'takeout_request',
  [TAKEOUT_STATE.FAILED]: 'takeout_retry',
  [TAKEOUT_STATE.EXPIRED]: 'takeout_request_new'
});

// setTimeout's longest delay.
const MAX_TIMER_MS = 2 ** 31 - 1;

/**
 * What the section shows for its state at `nowMs`.
 * @param {{ request: object|null, loading: boolean, loadFailed: boolean, requesting: boolean }} state
 * @param {number} nowMs
 */
export function takeoutExportView(state, nowMs) {
  const status = takeoutState(state.request, nowMs);
  const settled = !state.loading && !state.loadFailed;
  return {
    status,
    settled,
    canRequest: settled && !state.requesting && Object.hasOwn(REQUEST_LABEL_KEYS, status),
    requestLabelKey: REQUEST_LABEL_KEYS[status] ?? REQUEST_LABEL_KEYS[TAKEOUT_STATE.NONE],
    errorKey: takeoutErrorKey(state.request?.errorCode ?? null)
  };
}

/**
 * @param {object} options
 * @param {{ getLatest: Function, requestPackage: Function }} options.api - The takeout API.
 * @param {() => number} [options.now]
 * @param {(message: string, error: unknown) => void} [options.logError]
 */
export function createTakeoutExportController({
  api,
  now = () => Date.now(),
  logError = (message, error) => console.error(message, error)
}) {
  const store = createSectionStore({
    request: null,
    loading: true,
    loadFailed: false,
    requesting: false,
    notice: null
  });
  let running = false;
  // Status reads not settled yet.
  let pendingLoads = 0;
  // Changes with each status read and each request, so a status read in
  // flight does not overwrite a newer answer.
  let sequence = 0;
  let poll = null;
  let expiry = null;

  function status() {
    return takeoutState(store.get().request, now());
  }

  function cancelTimers() {
    clearTimeout(poll);
    clearTimeout(expiry);
    poll = null;
    expiry = null;
  }

  function scheduleTimers() {
    cancelTimers();
    if (!running) {
      return;
    }
    const current = status();
    if (current === TAKEOUT_STATE.IN_PROGRESS) {
      poll = setTimeout(() => {
        poll = null;
        load({ polling: true });
      }, TAKEOUT_POLL_INTERVAL_MS);
    } else if (current === TAKEOUT_STATE.READY) {
      const expiresAt = Date.parse(store.get().request?.expiresAt);
      if (Number.isFinite(expiresAt)) {
        expiry = setTimeout(() => {
          expiry = null;
          store.touch();
          scheduleTimers();
        }, Math.min(Math.max(expiresAt - now(), 0), MAX_TIMER_MS));
      }
    }
  }

  // Reads the latest request. A failed poll keeps the request shown and
  // polls again; a failed first read offers to try again.
  async function load({ polling = false } = {}) {
    const mine = ++sequence;
    const isCurrent = () => running && sequence === mine;
    pendingLoads += 1;
    cancelTimers();
    store.set(polling ? { loadFailed: false } : { loading: true, loadFailed: false });

    const patch = { loading: false };
    try {
      patch.request = await api.getLatest();
    } catch (error) {
      if (isCurrent()) {
        logError('[TakeoutExportSection] Could not read the takeout status.', error);
        if (!polling) {
          patch.loadFailed = true;
        }
      }
    } finally {
      pendingLoads -= 1;
    }
    if (!isCurrent()) {
      return;
    }
    store.set(patch);
    scheduleTimers();
  }

  // Asks for a package: the first one, again after a failure, or a new one
  // once the previous expired.
  async function requestPackage() {
    if (!takeoutExportView(store.get(), now()).canRequest) {
      return;
    }
    const isCurrent = () => running;
    store.set({ requesting: true, notice: null });
    // A status read in flight would otherwise overwrite the new request.
    sequence += 1;

    const patch = { requesting: false };
    try {
      const { outcome, request } = await api.requestPackage();
      if (outcome === TAKEOUT_REQUEST_OUTCOMES.IMPERSONATION) {
        patch.notice = TAKEOUT_EXPORT_NOTICES.impersonation;
      } else {
        patch.request = request;
      }
    } catch (error) {
      if (!isCurrent()) {
        return;
      }
      logError('[TakeoutExportSection] Could not request a takeout package.', error);
      patch.notice = TAKEOUT_EXPORT_NOTICES.error;
    }
    if (!isCurrent()) {
      return;
    }
    store.set(patch);
    scheduleTimers();
  }

  return {
    store,
    // StrictMode stops and starts the section once as it mounts: a status
    // read still in flight is kept rather than sent again, and applies once
    // the section runs again. Answers that settle while it is stopped are
    // dropped.
    start() {
      running = true;
      if (pendingLoads === 0) {
        load();
      }
    },
    stop() {
      running = false;
      cancelTimers();
    },
    load: () => load(),
    requestPackage
  };
}
