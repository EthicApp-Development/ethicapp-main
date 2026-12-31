import { useEffect, useState } from 'react';
import { CASE_ANALYSIS_SCOPE } from '@ethicapp/teacher-helpers/case-analysis-options.js';

const NO_SERVICES = Object.freeze([]);

/**
 * The case-scoped services the installation offers now (GET
 * /external-services?scope=case), in the page's language, read when
 * `enabled` (the teacher is the case's creator) so that the tabs know
 * whether "Add analysis" has anything to offer. A failed read offers
 * nothing, as the AngularJS tabs did; the dialog reads them again when it
 * opens.
 * @param {boolean} enabled
 * @param {{ externalServicesApi: object, locale: string, logger: object }} options
 * @returns {object[]}
 */
export function useCaseAnalysisServices(enabled, { externalServicesApi, locale, logger }) {
  const [read, setRead] = useState({ key: null, services: NO_SERVICES });
  const key = enabled ? locale : null;

  useEffect(() => {
    if (key === null) {
      return undefined;
    }
    let active = true;
    externalServicesApi.catalog({ scopes: [CASE_ANALYSIS_SCOPE], locale: key }).then(
      (services) => {
        if (active) {
          setRead({ key, services: Array.isArray(services) ? services : NO_SERVICES });
        }
      },
      (error) => {
        logger.warn('[CaseAnalysisTabs] Could not load the case analysis services.', error);
        if (active) {
          setRead({ key, services: NO_SERVICES });
        }
      }
    );
    return () => {
      active = false;
    };
  }, [externalServicesApi, key, logger]);

  return read.key === key && key !== null ? read.services : NO_SERVICES;
}
