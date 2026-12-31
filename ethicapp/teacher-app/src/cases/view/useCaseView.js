import { useCallback, useEffect, useRef, useState } from 'react';
import { caseViewModel } from '../model/index.js';

export const CASE_VIEW_STATES = Object.freeze({
  LOADING: 'loading',
  NOT_FOUND: 'not-found',
  FAILED: 'failed',
  READY: 'ready'
});

// How often the case's document processing is asked about while its PDF is
// being rendered, as the AngularJS view polled it.
export const DOCUMENT_PROCESSING_POLL_MS = 5000;

const ACTIVE_RENDER_STATUSES = new Set(['pending', 'processing']);
const LOG_PREFIX = '[CaseViewPage]';

const LOADING = Object.freeze({
  state: CASE_VIEW_STATES.LOADING,
  caseItem: null,
  uses: null,
  profile: null,
  ownCases: [],
  languages: [],
  licenses: []
});

/**
 * The case's id from the route's `:id`, or null when it is not a positive
 * integer: the view then shows the not-found state without a request.
 * @param {string|undefined} value
 */
export function caseIdFromRoute(value) {
  if (typeof value !== 'string' || !/^[1-9]\d*$/.test(value)) {
    return null;
  }
  const id = Number(value);
  return Number.isSafeInteger(id) ? id : null;
}

/** Whether the case's PDF is being rendered. */
export function isRenderingDocument(caseItem) {
  return ACTIVE_RENDER_STATUSES.has(caseItem?.documentProcessing?.status);
}

async function optional(label, load, fallback) {
  try {
    return await load();
  } catch (error) {
    console.warn(`${LOG_PREFIX} Could not load ${label}.`, error);
    return fallback;
  }
}

/**
 * The teacher's own and archived cases, where their copy of another
 * teacher's case is found.
 * @param {object} casesApi
 */
export async function loadOwnCases(casesApi) {
  const [own, archived] = await Promise.all([casesApi.own(), casesApi.archived()]);
  return [...own, ...archived];
}

async function loadCaseView(caseId, { casesApi, languagesApi, loadProfile }) {
  let caseItem;
  try {
    caseItem = await casesApi.byId(caseId);
  } catch (error) {
    // The server answers 404 alike for a missing case and for another
    // teacher's private case.
    if (error?.status === 404) {
      return { ...LOADING, state: CASE_VIEW_STATES.NOT_FOUND };
    }
    console.error(`${LOG_PREFIX} Could not load the case.`, error);
    return { ...LOADING, state: CASE_VIEW_STATES.FAILED };
  }

  // Without these the view still shows the case: without its uses (and
  // with the lock of a case in use from the case itself), the language's
  // code and the license's code.
  const [uses, profile, languages, licenses] = await Promise.all([
    optional('the case\'s uses', () => casesApi.uses(caseId), null),
    optional('the profile', () => loadProfile(), null),
    optional('the languages', () => languagesApi.languages(), []),
    optional('the licenses', () => casesApi.licenses(), [])
  ]);
  const { isAuthor } = caseViewModel({ caseItem, uses, profile });
  const ownCases = isAuthor ? [] : await optional('the teacher\'s cases', () => loadOwnCases(casesApi), []);
  return { state: CASE_VIEW_STATES.READY, caseItem, uses, profile, ownCases, languages, licenses };
}

/**
 * What the case view shows of case `caseId` (#1606, epic #1504), loaded as
 * the AngularJS CaseViewController loaded it: GET /cases/:id first (a 404,
 * or an id that is none, is the not-found state; any other failure the
 * failed state), then its uses, the profile, the languages and the
 * licenses, each optional, and, for another teacher's case, the teacher's
 * own and archived cases, to find their copy. While the case's PDF is being
 * rendered, its document processing is asked about every `pollIntervalMs`;
 * once the pages are ready the case is loaded again, so the case text shows
 * them instead of the PDF.
 *
 * - `state`: CASE_VIEW_STATES; `caseItem`, `uses` (null when GET
 *   /cases/:id/uses failed), `profile`, `ownCases`, `languages`,
 *   `licenses`, as caseViewModel reads them;
 * - `reload()`: loads everything again in place, keeping what is on screen
 *   until it answers;
 * - `updateCase(update)`: changes the case on screen (an updater);
 * - `setOwnCases(cases)`: the teacher's cases, after an import.
 *
 * @param {number|null} caseId
 * @param {{ casesApi: object, languagesApi: object, loadProfile: Function }} services
 * @param {{ pollIntervalMs?: number }} [options]
 */
export function useCaseView(caseId, services, { pollIntervalMs = DOCUMENT_PROCESSING_POLL_MS } = {}) {
  const [view, setView] = useState(LOADING);
  const mounted = useRef(true);
  const { casesApi } = services;

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const reload = useCallback(async () => {
    const next = caseId === null
      ? { ...LOADING, state: CASE_VIEW_STATES.NOT_FOUND }
      : await loadCaseView(caseId, services);
    if (mounted.current) {
      setView(next);
    }
  }, [caseId, services]);

  useEffect(() => {
    reload();
  }, [reload]);

  const updateCase = useCallback((update) => {
    setView((current) => (current.caseItem ? { ...current, caseItem: update(current.caseItem) } : current));
  }, []);

  const setOwnCases = useCallback((ownCases) => {
    setView((current) => ({ ...current, ownCases }));
  }, []);

  const rendering = view.state === CASE_VIEW_STATES.READY && isRenderingDocument(view.caseItem);

  useEffect(() => {
    if (!rendering || caseId === null) {
      return undefined;
    }
    let active = true;
    let asking = false;
    const ask = async () => {
      if (asking) {
        return;
      }
      asking = true;
      try {
        const { documentProcessing } = await casesApi.documentProcessing(caseId);
        if (documentProcessing?.status === 'completed') {
          const caseItem = await casesApi.byId(caseId);
          if (active) {
            updateCase(() => caseItem);
          }
        } else if (active) {
          updateCase((current) => ({ ...current, documentProcessing }));
        }
      } catch (error) {
        console.error(`${LOG_PREFIX} Could not refresh the document processing.`, error);
      } finally {
        asking = false;
      }
    };
    const timer = setInterval(ask, pollIntervalMs);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [rendering, caseId, casesApi, pollIntervalMs, updateCase]);

  return { ...view, reload, updateCase, setOwnCases };
}
