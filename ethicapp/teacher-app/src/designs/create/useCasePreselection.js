import {
  NEW_DESIGN_CASE_NOT_AVAILABLE,
  NEW_DESIGN_CASE_PARAM,
  newDesignCaseLoadErrorKey,
  newDesignCaseRefusalKey,
  requestedCaseFromSearch
} from '@ethicapp/teacher-helpers/new-design-from-case.js';
import { useContext, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';
import { ShellDataContext } from '../../shell/ShellDataContext.js';

/**
 * "New design with this case" (#1019), `/designs/new?caseId=<id>`, as the
 * AngularJS create page does it (helpers/new-design-from-case.js): the case
 * of the URL is read once, and its parameter removed, replacing the history
 * entry, so Back still returns to the page the teacher came from. The case
 * is preselected when the teacher may point a design at it: their own case
 * that is not archived, or another teacher's public case. Otherwise
 * `errorKey` says why it was not.
 *
 * @param {{ byId: (caseId: number) => Promise<object> }} casesApi
 * @returns {{ loading: boolean, caseItem: object|null, errorKey: string|null }}
 *     `caseItem` arrives once; the page keeps the teacher's own choice if
 *     they made one meanwhile.
 */
export function useCasePreselection(casesApi) {
  const [searchParams, setSearchParams] = useSearchParams();
  const shellData = useContext(ShellDataContext);
  const [requested] = useState(() => requestedCaseFromSearch(Object.fromEntries(searchParams)));
  const [result, setResult] = useState(() => ({
    loading: requested.requested && requested.caseId !== null,
    caseItem: null,
    errorKey: requested.requested && requested.caseId === null ? NEW_DESIGN_CASE_NOT_AVAILABLE : null
  }));

  useEffect(() => {
    if (searchParams.has(NEW_DESIGN_CASE_PARAM)) {
      setSearchParams((current) => {
        const next = new URLSearchParams(current);
        next.delete(NEW_DESIGN_CASE_PARAM);
        return next;
      }, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  useEffect(() => {
    if (!requested.requested || requested.caseId === null) {
      return undefined;
    }
    let active = true;
    Promise.all([casesApi.byId(requested.caseId), shellData.loadProfile()])
      .then(([caseItem, profile]) => {
        const errorKey = newDesignCaseRefusalKey(caseItem, profile?.id);
        return { caseItem: errorKey === null ? caseItem : null, errorKey };
      })
      .catch((error) => {
        console.warn('[NewDesignPage] Could not load the case to preselect.', error);
        return { caseItem: null, errorKey: newDesignCaseLoadErrorKey(error) };
      })
      .then((outcome) => {
        if (active) {
          setResult({ loading: false, ...outcome });
        }
      });
    return () => {
      active = false;
    };
  }, [requested, casesApi, shellData]);

  return result;
}
