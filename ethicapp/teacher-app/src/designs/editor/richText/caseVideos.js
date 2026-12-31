// The case's videos in the design editor's rich text fields (#1557, epic
// #1505), as the AngularJS editor reads them (design-editor.controller.js,
// loadAssociatedCase, selectCase and loadSelectedCaseVideos, #787).
//
// The editor's store holds the case object it shows (`state.columns.case`):
// the answer of GET /designs/:id/case on load, whose videos carry their ids
// and positions only, or a search result once the teacher picks another
// case, whose `videos` is always empty (GET /cases/search reads no videos).
// The full case (GET /cases/:id) adds YouTube's titles, durations and
// availability, which the "Insert a case video" dialog and the video cards
// show; it is read once per case and editor.
import { createContext, useContext, useEffect, useState } from 'react';
import { casesApi as defaultCasesApi } from '../../../cases/api/casesApi.js';

/** The cases API the rich text fields read the full case with; tests provide a fake. */
export const CaseVideosApiContext = createContext(defaultCasesApi);

const NO_VIDEOS = Object.freeze([]);

/**
 * The case's videos as the fields use them: an array, empty for a design
 * without a case (every embedded video is then outside the case), or null
 * while the case's videos are unknown (a case object without `videos`), when
 * no video is reported missing and no video can be inserted.
 * @param {object|null} caseObject - `state.columns.case`.
 * @returns {object[]|null}
 */
export function caseVideosOf(caseObject) {
  if (!caseObject) {
    return NO_VIDEOS;
  }
  return Array.isArray(caseObject.videos) ? caseObject.videos : null;
}

/**
 * Whether the full case would add to what the case object holds: a case with
 * a `videos` list that is empty (a search result, or a case without videos)
 * or holds a video without YouTube's metadata. A case object without
 * `videos` (its summary could not be read) is left as it is.
 * @param {object|null} caseObject
 */
export function needsFullCase(caseObject) {
  if (!Number.isSafeInteger(caseObject?.id) || !Array.isArray(caseObject.videos)) {
    return false;
  }
  return caseObject.videos.length === 0 || caseObject.videos.some((video) => !video?.metadata);
}

// The full cases' videos read for each editor's store, by case id: one
// request per case and editor, shared by its fields. A failed read is
// forgotten, so a later field asks again.
const fullCaseReads = new WeakMap();

function readFullCaseVideos(store, api, caseId) {
  let reads = fullCaseReads.get(store);
  if (!reads) {
    reads = new Map();
    fullCaseReads.set(store, reads);
  }
  if (!reads.has(caseId)) {
    const read = api.byId(caseId).then((fullCase) => (Array.isArray(fullCase?.videos) ? fullCase.videos : NO_VIDEOS));
    read.catch(() => reads.delete(caseId));
    reads.set(caseId, read);
  }
  return reads.get(caseId);
}

/**
 * The videos of the design's case for a rich text field: those of the case
 * object at once, then those of the full case when it adds to them.
 * @param {object} store - The editor's store (the cache's scope).
 * @param {object|null} caseObject - `state.columns.case`.
 * @returns {object[]|null} as caseVideosOf() says
 */
export function useCaseVideos(store, caseObject) {
  const api = useContext(CaseVideosApiContext);
  const caseId = Number.isSafeInteger(caseObject?.id) ? caseObject.id : null;
  const needed = needsFullCase(caseObject);
  const [full, setFull] = useState({ caseId: null, videos: null });

  useEffect(() => {
    if (!needed || !store) {
      return undefined;
    }
    let active = true;
    readFullCaseVideos(store, api, caseId)
      .then((videos) => {
        if (active) {
          setFull({ caseId, videos });
        }
      })
      // The case object's videos stay; saving does not depend on them.
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [store, api, caseId, needed]);

  if (needed && full.caseId === caseId && full.videos) {
    return full.videos;
  }
  return caseVideosOf(caseObject);
}
