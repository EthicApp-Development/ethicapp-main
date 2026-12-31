import { useEffect, useRef, useState } from 'react';
import { API_ERROR_KINDS, isApiError } from '../../api/apiError.js';
import { useLatest } from '../../dashboard/bar/useLatest.js';

/** How often the edit page asks for a PDF being rendered, as the Cases page. */
export const DOCUMENT_PROCESSING_POLL_MS = 5 * 1000;

const RENDERING_STATUSES = new Set(['pending', 'processing']);

/** Whether a case's PDF is still being rendered into page images. */
export function isRendering(documentProcessing) {
  return RENDERING_STATUSES.has(documentProcessing?.status);
}

/**
 * The latest render state of the edit page's PDF (#1608; frame J of
 * docs/design/case-editor/): the case's own `documentProcessing`, then,
 * while it is pending or processing, GET /cases/:id/document-processing
 * every DOCUMENT_PROCESSING_POLL_MS. Once the rendering ends, `onSettled()`
 * lets the page read the case again, for its page images.
 *
 * Returns the state PdfSection shows, or undefined until a poll answered (the
 * case's own state then applies). A failed poll is logged and tried again;
 * an expired session stops it (the expiry flow takes over).
 *
 * @param {{ casesApi: object, caseItem: object|null, onSettled?: Function,
 *     intervalMs?: number }} options
 */
export function useDocumentProcessing({ casesApi, caseItem, onSettled, intervalMs = DOCUMENT_PROCESSING_POLL_MS }) {
  const [polled, setPolled] = useState({ caseItem: null, documentProcessing: undefined });
  const onSettledRef = useLatest(onSettled);
  const timer = useRef(null);
  const caseId = caseItem?.id ?? null;
  const rendering = isRendering(caseItem?.documentProcessing);

  useEffect(() => {
    if (!caseId || !rendering) {
      return undefined;
    }
    let active = true;
    const schedule = () => {
      timer.current = setTimeout(poll, intervalMs);
    };
    async function poll() {
      try {
        const { documentProcessing } = await casesApi.documentProcessing(caseId);
        if (!active) {
          return;
        }
        setPolled({ caseItem, documentProcessing });
        if (isRendering(documentProcessing)) {
          schedule();
        } else {
          onSettledRef.current?.(documentProcessing);
        }
      } catch (error) {
        if (!active) {
          return;
        }
        if (isApiError(error) && error.kind === API_ERROR_KINDS.EXPIRED) {
          return;
        }
        console.error('[CaseEditor] Could not read the PDF render state.', error);
        schedule();
      }
    }
    schedule();
    return () => {
      active = false;
      clearTimeout(timer.current);
    };
  }, [casesApi, caseItem, caseId, rendering, intervalMs, onSettledRef]);

  return polled.caseItem === caseItem ? polled.documentProcessing : undefined;
}
