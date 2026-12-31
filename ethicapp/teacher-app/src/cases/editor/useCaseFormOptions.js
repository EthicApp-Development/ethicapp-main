import { useEffect, useState } from 'react';
import {
  CASE_ANALYSIS_SCOPE,
  caseAnalysisServicesToAdd
} from '@ethicapp/teacher-helpers/case-analysis-options.js';
import { API_ERROR_KINDS, isApiError } from '../../api/apiError.js';

/** The state of the installation's YouTube or Google support. */
export const MATERIAL_SUPPORT = Object.freeze({
  LOADING: 'loading',
  ENABLED: 'enabled',
  DISABLED: 'disabled',
  ERROR: 'error'
});

// An expired session is the expiry flow's to handle; anything else is logged.
function report(what) {
  return (error) => {
    if (!(isApiError(error) && error.kind === API_ERROR_KINDS.EXPIRED)) {
      console.error(`[caseForm] Could not load the ${what}.`, error);
    }
  };
}

function supportState(support) {
  return support.enabled ? MATERIAL_SUPPORT.ENABLED : MATERIAL_SUPPORT.DISABLED;
}

const INITIAL_OPTIONS = Object.freeze({
  languages: null,
  licenses: null,
  profile: null,
  profileLoaded: false,
  videoSupport: MATERIAL_SUPPORT.LOADING,
  documentSupport: MATERIAL_SUPPORT.LOADING,
  analysisServices: null
});

/**
 * What the case form offers, loaded once per page (#1607), as the AngularJS
 * form loaded it: the languages and licenses, the teacher's profile, whether
 * YouTube and Google support are configured, and on creation the
 * case-scoped AI services (GET /external-services?scope=case), asked in the
 * page's language.
 *
 * `languages`, `licenses` and `analysisServices` are null until they load;
 * `ready` once the languages and licenses have, which the form needs to show
 * its selects, and the profile has been asked for, which the edit page needs
 * to tell whether the teacher is the first author. A list that fails to load is empty; a support check that fails
 * is `error`; a profile that fails stays null (no "Yo soy el primer autor").
 *
 * @param {{ services: object, locale: string, withAnalyses?: boolean }} options
 *     `services`: CASE_EDITOR_SERVICES or fakes.
 */
export function useCaseFormOptions({ services, locale, withAnalyses = false }) {
  const [options, setOptions] = useState(INITIAL_OPTIONS);

  useEffect(() => {
    let active = true;
    const set = (patch) => {
      if (active) {
        setOptions((previous) => ({ ...previous, ...patch }));
      }
    };
    const { casesApi, languagesApi, loadProfile } = services;

    languagesApi.languages()
      .then((languages) => set({ languages }), (error) => {
        report('languages')(error);
        set({ languages: [] });
      });
    casesApi.licenses()
      .then((licenses) => set({ licenses }), (error) => {
        report('licenses')(error);
        set({ licenses: [] });
      });
    loadProfile()
      .then((profile) => set({ profile: profile ?? null, profileLoaded: true }), (error) => {
        report('profile')(error);
        set({ profileLoaded: true });
      });
    casesApi.videoSupport()
      .then((support) => set({ videoSupport: supportState(support) }), (error) => {
        report('video support')(error);
        set({ videoSupport: MATERIAL_SUPPORT.ERROR });
      });
    casesApi.documentSupport()
      .then((support) => set({ documentSupport: supportState(support) }), (error) => {
        report('document support')(error);
        set({ documentSupport: MATERIAL_SUPPORT.ERROR });
      });

    return () => {
      active = false;
    };
  }, [services]);

  useEffect(() => {
    if (!withAnalyses) {
      return undefined;
    }
    let active = true;
    services.externalServicesApi.catalog({ scopes: [CASE_ANALYSIS_SCOPE], locale })
      .then((list) => caseAnalysisServicesToAdd(list, []), (error) => {
        report('analysis services')(error);
        return [];
      })
      .then((analysisServices) => {
        if (active) {
          setOptions((previous) => ({ ...previous, analysisServices }));
        }
      });
    return () => {
      active = false;
    };
  }, [services, locale, withAnalyses]);

  return {
    ...options,
    ready: options.languages !== null && options.licenses !== null && options.profileLoaded
  };
}
