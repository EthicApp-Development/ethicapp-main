// The React hooks of the dashboard's Caso, Diseño and Participantes tabs
// (#1530, epic #1502): what they read besides the activity's store.
import { useEffect, useState } from 'react';
import { useDesignCase } from '../rail/hooks.js';
import { railApi } from '../rail/railApi.js';
import { useActivitySnapshot } from '../state/hooks.js';
import { selectDescriptor } from '../state/selectors.js';
import { tabsApi } from './tabsApi.js';

/** How often a case whose PDF is still rendering is checked, as the case view does. */
export const CASE_PROCESSING_POLL_MS = 5000;

const RENDERING_STATUSES = new Set(['pending', 'processing']);

/** What `useCaseDocument` gives as `status`. */
export const CASE_READ_STATUS = Object.freeze({
  LOADING: 'loading',
  READY: 'ready',
  FAILED: 'failed'
});

function positiveId(value) {
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : null;
}

/** Whether a case's PDF is still being rendered into pages. */
export function isCaseRendering(caseItem) {
  return RENDERING_STATUSES.has(caseItem?.documentProcessing?.status);
}

/**
 * The case of the activity's design (GET /designs/:id/case, the rail's read,
 * shared with it): `{ id, title, videos, ... }`, or null while unknown, for
 * a design without a case, and when it cannot be read.
 */
export function useActivityCase(store) {
  const state = useActivitySnapshot(store);
  return useDesignCase(store, railApi, selectDescriptor(state)?.designId);
}

/**
 * A case with its document and material (GET /cases/:id), read when
 * `caseId` changes: `{ status, caseItem }`, `status` being one of
 * CASE_READ_STATUS. While its PDF renders, where the rendering stands is
 * read every `pollIntervalMs`, and the case again once its pages are ready,
 * as the case view does (src/cases/view/useCaseView.js); a failed check is tried again at the next
 * interval.
 * @param {number|string|null} caseId
 * @param {{ api?: ReturnType<import('./tabsApi.js').createTabsApi>,
 *     pollIntervalMs?: number }} [options]
 */
export function useCaseDocument(caseId, { api = tabsApi, pollIntervalMs = CASE_PROCESSING_POLL_MS } = {}) {
  const id = positiveId(caseId);
  const [read, setRead] = useState({ id: null, status: CASE_READ_STATUS.LOADING, caseItem: null });

  useEffect(() => {
    if (!id) {
      return undefined;
    }

    let active = true;
    let timer = null;
    const show = (caseItem) => {
      if (active) {
        setRead({ id, status: CASE_READ_STATUS.READY, caseItem });
      }
    };
    const schedule = (caseItem) => {
      if (active && isCaseRendering(caseItem)) {
        timer = setTimeout(() => check(caseItem), pollIntervalMs);
      }
    };
    const load = () => api.caseById(id).then((caseItem) => {
      show(caseItem);
      schedule(caseItem);
    });
    const check = (caseItem) => api.caseDocumentProcessing(id)
      .then((documentProcessing) => {
        if (!active) {
          return undefined;
        }
        if (documentProcessing?.status === 'completed') {
          return load();
        }
        const next = { ...caseItem, documentProcessing };
        show(next);
        schedule(next);
        return undefined;
      })
      .catch((error) => {
        console.warn('[CaseTab] Could not check the case document\'s rendering.', error);
        schedule(caseItem);
      });

    load().catch((error) => {
      console.error('[CaseTab] Cannot read the case.', error);
      if (active) {
        setRead({ id, status: CASE_READ_STATUS.FAILED, caseItem: null });
      }
    });

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [api, id, pollIntervalMs]);

  if (!id) {
    return { status: CASE_READ_STATUS.FAILED, caseItem: null };
  }
  if (read.id !== id) {
    return { status: CASE_READ_STATUS.LOADING, caseItem: null };
  }
  return { status: read.status, caseItem: read.caseItem };
}
