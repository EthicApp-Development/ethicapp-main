// What the phase's settings read from the server (#1557, epic #1505): the AI
// services catalog and the case inputs check, as the AngularJS editor reads
// them (design-editor.controller.js, loadExternalServices and
// refreshCaseInputs). The APIs come from a context, the page's by default,
// so tests provide fakes.
//
// Reads are kept per editor's store, so the phase area's chips and the
// inspector, and every phase, share them while the editor is open, as the
// AngularJS catalog service's cache did for the page.
import { createContext, useContext, useEffect, useState } from 'react';
import {
  CASE_INPUT_CHECK_DELAY_MS,
  caseAnalysisLabel,
  caseInputNoticesByPhase,
  caseInputsRequestKey
} from '@ethicapp/teacher-helpers/design-case-inputs.js';
import { useLatest } from '../../../dashboard/bar/useLatest.js';
import { designsApi as defaultDesignsApi } from '../../api/designsApi.js';
import { externalServicesApi as defaultExternalServicesApi } from '../../api/externalServicesApi.js';

/** `{ externalServices, designs }`: src/designs/api/ modules. */
export const PhaseServicesContext = createContext(Object.freeze({
  externalServices: defaultExternalServicesApi,
  designs: defaultDesignsApi
}));

export function usePhaseServices() {
  return useContext(PhaseServicesContext);
}

// Phases offer the services that work on participant responses or group
// chats; case services name the analyses a case input needs (#1220).
const PHASE_SCOPES = Object.freeze(['response', 'chat']);
const CASE_SCOPES = Object.freeze(['case']);

/** The catalog's states. */
export const CATALOG_STATUS = Object.freeze({ LOADING: 'loading', READY: 'ready', FAILED: 'failed' });

const catalogReads = new WeakMap();

function readsOf(store) {
  let reads = catalogReads.get(store);
  if (!reads) {
    reads = { listings: new Map(), registeredIds: null };
    catalogReads.set(store, reads);
  }
  return reads;
}

// The listing and the case services in `locale`. A failed listing is not
// kept, so the next view asks again; the case services fall back to none.
function readListing(store, api, locale) {
  const { listings } = readsOf(store);
  if (!listings.has(locale)) {
    const read = Promise.all([
      api.catalog({ scopes: PHASE_SCOPES, locale }),
      api.catalog({ scopes: CASE_SCOPES, locale }).catch(() => [])
    ]).then(([services, caseServices]) => ({ services, caseServices }));
    read.catch(() => listings.delete(locale));
    listings.set(locale, read);
  }
  return listings.get(locale);
}

// Every id the installation registers (#1458), once per editor; null when
// they cannot be read, so no enabled id is called unlisted (#1413).
function readRegisteredIds(store, api) {
  const reads = readsOf(store);
  if (!reads.registeredIds) {
    reads.registeredIds = api.registeredIds().catch(() => null);
  }
  return reads.registeredIds;
}

const LOADING_CATALOG = Object.freeze({
  status: CATALOG_STATUS.LOADING,
  services: Object.freeze([]),
  caseServices: Object.freeze([]),
  registeredIds: null
});

/**
 * The AI services a phase may enable, in the page's language: `{ status,
 * services, caseServices, registeredIds }`. `services` are those usable now
 * (GET /external-services, scopes response and chat), `caseServices` the
 * case-scope ones, and `registeredIds` every id the installation registers,
 * or null while unknown.
 * @param {object} store - The editor's store (the reads' scope).
 * @param {string} locale
 */
export function useServiceCatalog(store, locale) {
  const { externalServices } = usePhaseServices();
  const [catalog, setCatalog] = useState({ locale: null, value: LOADING_CATALOG });

  useEffect(() => {
    let active = true;
    const registered = readRegisteredIds(store, externalServices);
    readListing(store, externalServices, locale)
      .then(async ({ services, caseServices }) => ({
        status: CATALOG_STATUS.READY,
        services: Array.isArray(services) ? services : [],
        caseServices: Array.isArray(caseServices) ? caseServices : [],
        registeredIds: await registered
      }))
      .catch(async () => ({ ...LOADING_CATALOG, status: CATALOG_STATUS.FAILED, registeredIds: await registered }))
      .then((value) => {
        if (active) {
          setCatalog({ locale, value });
        }
      });
    return () => {
      active = false;
    };
  }, [store, externalServices, locale]);

  return catalog.locale === locale ? catalog.value : LOADING_CATALOG;
}

/** A service's name in `locale`: its catalog label, its descriptor's name, else its id. */
export function serviceLabel(service, locale) {
  return service?.ui?.translations?.[locale]?.label || service?.descriptor?.name || service?.id || '';
}

/** A service's description in `locale`, or an empty text. */
export function serviceDescription(service, locale) {
  return service?.ui?.translations?.[locale]?.description || service?.description || '';
}

// The last answer of the case inputs check for each editor's store, so a
// phase shown again does not wait for a new answer.
const lastCaseInputs = new WeakMap();

const NO_NOTICES = Object.freeze({});

/**
 * The case inputs the design's services require (#1220), as the server's
 * validator reports them (POST /designs/case-inputs): asked again 400 ms after
 * the case or a phase's services or settings change, and nothing asked while
 * no phase enables a service. The answer stays until the next one; a failed
 * check keeps it, since saving checks again.
 * @param {object} store
 * @param {object} state - The editor's state.
 * @param {object[]} caseServices - The catalog's case services, to name the analyses.
 * @param {string} locale
 * @returns {(phaseKey: string) => Object<string, object[]>} the notices of a
 *     phase by service id, `{ key, status, ready, analysisLabel, messageKey }`
 */
export function useCaseInputs(store, state, caseServices, locale) {
  const { designs } = usePhaseServices();
  const { document, columns, designId } = state;
  const requestKey = caseInputsRequestKey({ caseId: columns.caseId, phases: document.phases });
  const [answer, setAnswer] = useState(() => lastCaseInputs.get(store) ?? null);
  // What the check sends, read when the pause ends.
  const subjectRef = useLatest({ document, caseId: columns.caseId, designId });

  useEffect(() => {
    if (requestKey === null) {
      return undefined;
    }
    let active = true;
    const timer = setTimeout(() => {
      const subject = subjectRef.current;
      const { phases } = subject.document;
      designs.checkCaseInputs({ design: subject.document, caseId: subject.caseId, designId: subject.designId })
        .then((result) => {
          if (!active) {
            return;
          }
          const next = { inputs: Array.isArray(result?.inputs) ? result.inputs : [], phases };
          lastCaseInputs.set(store, next);
          setAnswer(next);
        })
        // The notices are a preview: saving checks again.
        .catch(() => {});
    }, CASE_INPUT_CHECK_DELAY_MS);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [requestKey, designs, store, subjectRef]);

  if (requestKey === null || !answer) {
    return () => NO_NOTICES;
  }
  const byPhase = caseInputNoticesByPhase(
    answer.inputs,
    answer.phases,
    (input) => caseAnalysisLabel(input, caseServices, locale)
  );
  const byKey = new Map([...byPhase].map(([phase, notices]) => [phase.key, notices]));
  return (phaseKey) => byKey.get(phaseKey) ?? NO_NOTICES;
}
