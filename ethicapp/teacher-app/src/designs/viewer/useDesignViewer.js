// What the design viewer reads (#1554, epic #1505): the design as GET
// /designs lists it, as the AngularJS viewer finds it (DesignCatalogService
// .getDesignById), so the summary has its tags, author, lineage and case;
// the teacher's activities, for "In use · n activities"; the languages, for
// the language's name; and the design's case on its own, for the videos of
// the phase texts. Only the design is required: the others leave their part
// of the summary shorter when they cannot be read.
import { useCallback, useEffect, useState } from 'react';
import { activitiesApi as defaultActivitiesApi } from '../api/activitiesApi.js';
import { designsApi as defaultDesignsApi } from '../api/designsApi.js';
import { findListedDesign } from './designViewerData.js';

/** Where the viewer's read stands. */
export const VIEWER_STATUS = Object.freeze({
  LOADING: 'loading',
  READY: 'ready',
  // Not among the designs the teacher may read: another teacher's design
  // that is no longer public, a deleted one, or an id that is none.
  UNAVAILABLE: 'unavailable',
  FAILED: 'failed'
});

async function orEmpty(promise, fallback) {
  try {
    return await promise;
  } catch {
    return fallback;
  }
}

// The completeness errors of one of the teacher's designs with errors, for
// "With errors · n" (GET /designs/:id; the list carries only `complete`).
async function withCompletenessErrors(api, design) {
  if (design.userOwned !== true || design.complete === true) {
    return design;
  }
  const detail = await orEmpty(api.get(design.id), null);
  return Array.isArray(detail?.completenessErrors)
    ? { ...design, completenessErrors: detail.completenessErrors }
    : design;
}

// Reads the design, and what the summary needs beside it.
async function readDesign({ designId, designsApi, activitiesApi }) {
  const [designs, activities, languages] = await Promise.all([
    designsApi.list(),
    orEmpty(activitiesApi.list(), []),
    orEmpty(designsApi.languages(), [])
  ]);
  const listed = findListedDesign(designs, designId);
  if (!listed) {
    return { status: VIEWER_STATUS.UNAVAILABLE, design: null, activities, languages, designCase: null };
  }
  const [design, designCase] = await Promise.all([
    withCompletenessErrors(designsApi, listed),
    listed.caseId ? orEmpty(designsApi.designCase(listed.id), null) : null
  ]);
  return { status: VIEWER_STATUS.READY, design, activities, languages, designCase };
}

/**
 * @param {number|null} designId - The route's design id, null when it is not one.
 * @param {{ designsApi?: object, activitiesApi?: object }} [apis] - The
 *     pages' APIs by default (src/designs/api/).
 * @returns {{ status: string, design: object|null, activities: object[],
 *     languages: object[], designCase: object|null, reload: () => void,
 *     replaceDesign: (fields: object) => void }} `reload` reads everything
 *     again, keeping what is shown meanwhile; `replaceDesign` merges fields
 *     a change answered (such as the visibility the share switch set) into
 *     the design shown, without reading it again.
 */
export function useDesignViewer(designId, apis = {}) {
  const { designsApi = defaultDesignsApi, activitiesApi = defaultActivitiesApi } = apis;
  const [read, setRead] = useState(() => ({
    status: designId === null ? VIEWER_STATUS.UNAVAILABLE : VIEWER_STATUS.LOADING,
    design: null,
    activities: [],
    languages: [],
    designCase: null
  }));
  const [version, setVersion] = useState(0);

  useEffect(() => {
    if (designId === null) {
      // The first state already says so.
      return undefined;
    }
    let active = true;
    readDesign({ designId, designsApi, activitiesApi }).then(
      (next) => {
        if (active) {
          setRead(next);
        }
      },
      () => {
        if (active) {
          setRead((previous) => ({ ...previous, status: VIEWER_STATUS.FAILED }));
        }
      }
    );
    return () => {
      // A read that answers after the page closed or changed design is dropped.
      active = false;
    };
  }, [designId, designsApi, activitiesApi, version]);

  const reload = useCallback(() => setVersion((value) => value + 1), []);
  const replaceDesign = useCallback((fields) => {
    setRead((previous) => (previous.design ? { ...previous, design: { ...previous.design, ...fields } } : previous));
  }, []);

  return { ...read, reload, replaceDesign };
}
