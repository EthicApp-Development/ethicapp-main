import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { caseTables, languageNamesByCode, processingCases } from '../model/index.js';

export const LIBRARY_STATES = Object.freeze({
  LOADING: 'loading',
  FAILED: 'failed',
  READY: 'ready'
});

// How often the cases whose PDF is being rendered are asked about, as the
// AngularJS page polled them.
export const DOCUMENT_PROCESSING_POLL_MS = 5000;

const LOG_PREFIX = '[CasesLibraryPage]';
const NO_CASES = Object.freeze({ own: [], shared: [], archived: [] });

async function loadLists(casesApi) {
  const [own, shared, archived] = await Promise.all([casesApi.own(), casesApi.shared(), casesApi.archived()]);
  return { own, shared, archived };
}

// The case with `id` in "My cases" or "Archived", with its new document
// processing.
function withDocumentProcessing(cases, updates) {
  if (updates.size === 0) {
    return cases;
  }
  const patch = (list) => list.map((item) => (updates.has(item?.id)
    ? { ...item, documentProcessing: updates.get(item.id) }
    : item));
  return { ...cases, own: patch(cases.own), archived: patch(cases.archived) };
}

/**
 * The case library's lists (#1604, epic #1504): the teacher's cases, the
 * cases other teachers share and the archived ones (GET /cases, with
 * `?scope=public` and `?scope=archived`), and the language names of the
 * rows (GET /languages; without them a row shows the language's code).
 * Nothing is cached: the page loads the lists again after each change, as
 * the AngularJS catalog did. The cases whose PDF is being rendered are asked
 * about every DOCUMENT_PROCESSING_POLL_MS until none is left.
 *
 * - `state`: LIBRARY_STATES.LOADING, FAILED or READY;
 * - `cases`: `{ own, shared, archived }`, as GET /cases lists them;
 * - `tables`: the tabs' rows (caseTables);
 * - `reload()`: loads the three lists again in place; it resolves once they
 *   are on screen, and a failure leaves the lists as they were.
 *
 * @param {{ casesApi: object, designsApi: object }} services
 */
export function useCasesLibrary({ casesApi, designsApi }) {
  const [library, setLibrary] = useState({ state: LIBRARY_STATES.LOADING, cases: NO_CASES, languageNames: new Map() });
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    let active = true;

    (async () => {
      let cases = NO_CASES;
      let failed = false;
      try {
        cases = await loadLists(casesApi);
      } catch (error) {
        console.error(`${LOG_PREFIX} Could not load the cases.`, error);
        failed = true;
      }
      let languageNames = new Map();
      try {
        languageNames = languageNamesByCode(await designsApi.languages());
      } catch (error) {
        console.warn(`${LOG_PREFIX} Could not load the languages.`, error);
      }
      if (active) {
        setLibrary({ state: failed ? LIBRARY_STATES.FAILED : LIBRARY_STATES.READY, cases, languageNames });
      }
    })();

    return () => {
      active = false;
      mounted.current = false;
    };
  }, [casesApi, designsApi]);

  const reload = useCallback(async () => {
    try {
      const cases = await loadLists(casesApi);
      if (mounted.current) {
        setLibrary((current) => ({ ...current, cases }));
      }
    } catch (error) {
      console.warn(`${LOG_PREFIX} Could not reload the cases.`, error);
    }
  }, [casesApi]);

  const tables = useMemo(
    () => caseTables(library.cases, library.languageNames),
    [library.cases, library.languageNames]
  );
  const processingIds = processingCases(tables).map((caseItem) => caseItem.id).join(',');

  useEffect(() => {
    if (processingIds === '') {
      return undefined;
    }
    const ids = processingIds.split(',').map(Number);
    let active = true;
    const timer = setInterval(async () => {
      const updates = new Map();
      await Promise.all(ids.map(async (id) => {
        try {
          const answer = await casesApi.documentProcessing(id);
          updates.set(id, answer.documentProcessing);
        } catch (error) {
          console.error(`${LOG_PREFIX} Could not refresh a document's processing.`, error);
        }
      }));
      if (active) {
        setLibrary((current) => ({ ...current, cases: withDocumentProcessing(current.cases, updates) }));
      }
    }, DOCUMENT_PROCESSING_POLL_MS);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [casesApi, processingIds]);

  return { state: library.state, cases: library.cases, tables, reload };
}
