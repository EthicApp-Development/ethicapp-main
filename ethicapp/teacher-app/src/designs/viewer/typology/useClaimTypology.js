// The claim typology of a design (#1554, epic #1505), the state of the
// AngularJS `claim-typology-panel` component (#849, epic #846): it reads the
// `case-analyst-claim-typology` analysis of the design with the questions it
// covers (GET /designs/:id/analyses/:serviceId, #865), the case's evidence
// inventory for the facts it cites, reads it again every few seconds while a
// generation is in flight, and asks for a new generation after the teacher
// confirms. Only the design's owner can read it.
//
// The backend decides the questions, their text hashes and each tutor
// question's expected mode; claim-typology.js only crosses them with the
// stored document, as in the AngularJS panel.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  canGenerateClaimTypology,
  CLAIM_TYPOLOGY_POLL_INTERVAL_MS,
  CLAIM_TYPOLOGY_SERVICE_ID,
  citesEvidence,
  claimTypologyGenerateNotice,
  claimTypologyQuestions,
  claimTypologyView,
  EVIDENCE_INVENTORY_SERVICE_ID,
  evidenceFactsById
} from '@ethicapp/teacher-helpers/claim-typology.js';
import { designAnalysesApi as defaultAnalysesApi } from '../../api/designAnalysesApi.js';
import { caseAnalysisApi as defaultCaseAnalysisApi } from './caseAnalysisApi.js';
import { generateRefusalOutcome } from './typologyView.js';

// What the panel holds before the first read, or when the read fails.
const EMPTY_SELECTION = Object.freeze({
  analysis: null,
  units: [],
  unitsReason: null,
  producerUsable: false,
  tutorModes: {},
  tutorPhases: []
});

const NO_FACTS = Object.freeze({});

// The statements of the evidence the typology cites, from the case's
// evidence inventory; read again only when the document changes.
async function factsFor({ caseAnalysisApi, caseId, document, factsCache }) {
  const key = document ? JSON.stringify(document) : null;
  if (key === factsCache.current.key) {
    return factsCache.current.facts;
  }
  let facts = NO_FACTS;
  if (caseId && citesEvidence(document)) {
    try {
      const inventory = await caseAnalysisApi.get(caseId, EVIDENCE_INVENTORY_SERVICE_ID);
      facts = evidenceFactsById(inventory?.document);
    } catch {
      // Without the inventory, the cited ids are shown alone.
    }
  }
  factsCache.current = { key, facts };
  return facts;
}

// One read of the typology and the facts it cites.
async function readTypology({ analysesApi, caseAnalysisApi, designId, caseId, factsCache }) {
  const selection = (await analysesApi.get(designId, CLAIM_TYPOLOGY_SERVICE_ID)) ?? EMPTY_SELECTION;
  const facts = await factsFor({ caseAnalysisApi, caseId, document: selection.analysis?.document ?? null, factsCache });
  return { loaded: true, loadFailed: false, selection, facts };
}

/**
 * @param {object|null} design - The design as GET /designs lists it (`id`,
 *     `caseId`, `userOwned`).
 * @param {{ analysesApi?: object, caseAnalysisApi?: object,
 *     pollIntervalMs?: number, logger?: { error: Function } }} [options]
 * @returns {{
 *   visible: boolean, loaded: boolean, loadFailed: boolean,
 *   analysis: object|null, view: object, state: string,
 *   producerUnavailable: boolean, canGenerate: boolean,
 *   confirming: boolean, generating: boolean,
 *   notice: { type: string, key: string }|null,
 *   questionFor: (itemKey: string) => object|null,
 *   phaseNote: (phaseNumber: number) => object|null,
 *   reload: () => void, askToGenerate: () => void,
 *   cancelGenerate: () => void, confirmGenerate: () => Promise<void>
 * }} `view` is claimTypologyView()'s, and `questionFor` gives the question
 *   of claimTypologyQuestions() whose unit is the item with that key.
 */
export function useClaimTypology(design, {
  analysesApi = defaultAnalysesApi,
  caseAnalysisApi = defaultCaseAnalysisApi,
  pollIntervalMs = CLAIM_TYPOLOGY_POLL_INTERVAL_MS,
  logger = console
} = {}) {
  const designId = design?.id ?? null;
  const caseId = design?.caseId ?? null;
  const owned = design?.userOwned === true;
  const [read, setRead] = useState({ loaded: false, loadFailed: false, selection: EMPTY_SELECTION, facts: NO_FACTS });
  const [confirming, setConfirming] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [notice, setNotice] = useState(null);
  const [version, setVersion] = useState(0);
  // The facts of the last document read, so polls do not read them again.
  const factsRef = useRef({ key: null, facts: NO_FACTS });

  useEffect(() => {
    if (!owned || !designId) {
      return undefined;
    }
    let active = true;
    readTypology({ analysesApi, caseAnalysisApi, designId, caseId, factsCache: factsRef }).then(
      (next) => {
        if (active) {
          setRead(next);
        }
      },
      (error) => {
        logger.error('[ClaimTypology] Could not load the claim typology.', error);
        if (active) {
          setRead((previous) => ({ ...previous, loaded: true, loadFailed: true }));
        }
      }
    );
    return () => {
      // A read that answers after the page closed is dropped.
      active = false;
    };
  }, [analysesApi, caseAnalysisApi, caseId, designId, logger, owned, version]);

  const reload = useCallback(() => setVersion((value) => value + 1), []);

  const { selection, facts } = read;
  const analysis = selection.analysis ?? null;
  const view = useMemo(() => {
    const questions = claimTypologyQuestions({
      units: selection.units,
      document: analysis?.document ?? null,
      facts,
      tutorModes: selection.tutorModes
    });
    return {
      ...claimTypologyView({
        analysis,
        questions,
        unitsReason: selection.unitsReason,
        tutorPhases: selection.tutorPhases
      }),
      questionsById: new Map(questions.map((question) => [question.id, question]))
    };
  }, [analysis, facts, selection]);

  // While a fresh generation is in flight, the analysis is read again.
  const inFlight = view.inFlight;
  useEffect(() => {
    if (!inFlight) {
      return undefined;
    }
    const timer = setTimeout(reload, pollIntervalMs);
    return () => clearTimeout(timer);
  }, [inFlight, read, reload, pollIntervalMs]);

  const units = Array.isArray(selection.units) ? selection.units : [];
  const canGenerate = !generating && canGenerateClaimTypology({
    design,
    analysis,
    units,
    producerUsable: selection.producerUsable
  });

  // Shown to the owner of a design with a case and questions the typology
  // covers, with a stored analysis, or when the services that use the
  // typology are switched off, to say so.
  const visible = read.loaded && owned && (
    Boolean(analysis) || read.loadFailed ||
    (Boolean(caseId) && (units.length > 0 || selection.unitsReason === 'consumers-unusable'))
  );

  const askToGenerate = useCallback(() => {
    setNotice(null);
    setConfirming(true);
  }, []);

  const cancelGenerate = useCallback(() => setConfirming(false), []);

  const confirmGenerate = useCallback(async () => {
    if (generating || !designId) {
      return;
    }
    setConfirming(false);
    setGenerating(true);
    setNotice(null);
    try {
      await analysesApi.generate(designId, CLAIM_TYPOLOGY_SERVICE_ID);
    } catch (error) {
      const outcome = generateRefusalOutcome(error);
      if (outcome === 'error') {
        logger.error('[ClaimTypology] Could not request a new generation.', error);
      }
      setNotice(claimTypologyGenerateNotice(outcome));
    } finally {
      setGenerating(false);
      reload();
    }
  }, [analysesApi, designId, generating, reload, logger]);

  const questionFor = useCallback((itemKey) => view.questionsById.get(itemKey) ?? null, [view]);
  const phaseNote = useCallback((phaseNumber) => view.phaseNotes[phaseNumber] ?? null, [view]);

  return {
    visible,
    loaded: read.loaded,
    loadFailed: read.loadFailed,
    analysis,
    view,
    state: view.state ?? 'none',
    // The typology covers questions but its own service is switched off.
    producerUnavailable: units.length > 0 && selection.producerUsable !== true,
    canGenerate,
    confirming,
    generating,
    notice,
    caseId,
    questionFor,
    phaseNote,
    reload,
    askToGenerate,
    cancelGenerate,
    confirmGenerate
  };
}
