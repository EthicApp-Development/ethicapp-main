import { useCallback, useEffect, useRef, useState } from 'react';
import {
  canRegenerateCaseAnalysis,
  caseAnalysisChanged,
  caseAnalysisErrorKey,
  caseAnalysisIndicator,
  caseAnalysisState,
  hasLatestGenerationFailed,
  showsPreviousCaseAnalysisResult
} from '@ethicapp/teacher-helpers/case-analyses.js';
import { formatGeneratedAt } from '../../designs/viewer/typology/typologyView.js';
import { useTranslation } from '../../i18n/useTranslation.js';
import { CASE_ANALYSIS_VIEWS, registeredCaseAnalysisView } from './caseAnalysisViews.js';
import GenericAnalysisView from './GenericAnalysisView.jsx';
import { useMountedRef } from './useMountedRef.js';

// What the panel says when a generation request was not accepted.
const GENERATE_NOTICES = Object.freeze({
  busy: { type: 'warning', key: 'case_analysis_generate_busy' },
  disabled: { type: 'warning', key: 'case_analysis_generate_disabled' },
  error: { type: 'danger', key: 'case_analysis_generate_failed' }
});

function ErrorDetail({ titleKey, summary }) {
  const { t } = useTranslation();
  const message = summary?.errorMessage || '';
  return (
    <>
      <p className={message ? 'mb-1' : 'mb-0'}>
        <i className={`fa-solid ${titleKey === 'case_analysis_failed_message' ? 'fa-circle-xmark' : 'fa-triangle-exclamation'} me-1`} aria-hidden="true" />
        <strong>{t(titleKey)}</strong>
        {` ${t(caseAnalysisErrorKey(summary?.errorCode))}`}
      </p>
      {message && <p className="small mb-0">{t('case_analysis_error_detail', { message })}</p>}
    </>
  );
}

/**
 * The content of one analysis tab (#1605), the port of the AngularJS
 * `case-analysis-panel` (#651, #1040). It exists only while its tab is open,
 * so the analysis's document is read only then, and again when the list
 * reports another state. It shows the status and the latest error, offers
 * "Generate again" with a confirmation, renders the document with the view
 * registered for the service's component (caseAnalysisViews.js) or the
 * generic read-only view, and offers the case's creator "Remove analysis".
 *
 * - `caseId`, `summary`: the case and the analysis as the list gives it,
 *   which is the source of truth for the status; the document read may be
 *   a previous generation's while a new one runs.
 * - `removable`, `removing`, `onRemove(serviceId)`: "Remove analysis", for
 *   the creator; the tabs open its dialog, and `removing` is true while it
 *   is open.
 * - `onGenerate(serviceId)`: requests a generation and resolves its outcome
 *   ("accepted", "busy", "disabled"); the tabs apply its result.
 * - `onAnalysisChanged(analysis)`: a view stored an edit.
 * - `caseAnalysesApi`, `logger`.
 */
export default function CaseAnalysisPanel({
  caseId,
  summary,
  removable = false,
  removing = false,
  onRemove,
  onGenerate,
  onAnalysisChanged,
  caseAnalysesApi,
  logger = console
}) {
  const { t } = useTranslation();
  const [detail, setDetail] = useState(null);
  const [loadState, setLoadState] = useState({ loading: false, failed: false });
  const [confirming, setConfirming] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [notice, setNotice] = useState(null);
  const detailRef = useRef(null);
  const loadSequence = useRef(0);
  const mounted = useMountedRef();

  const serviceId = summary?.serviceId ?? null;

  const keepDetail = useCallback((next) => {
    detailRef.current = next;
    setDetail(next);
  }, []);

  const loadDetail = useCallback(async () => {
    if (!caseId || !serviceId) {
      return;
    }
    const sequence = ++loadSequence.current;
    setLoadState({ loading: true, failed: false });
    try {
      const read = await caseAnalysesApi.get(caseId, serviceId);
      if (mounted.current && sequence === loadSequence.current) {
        keepDetail(read);
        setLoadState({ loading: false, failed: false });
      }
    } catch (error) {
      if (mounted.current && sequence === loadSequence.current) {
        logger.error('[CaseAnalysisPanel] Could not load the analysis.', error);
        setLoadState({ loading: false, failed: true });
      }
    }
  }, [caseAnalysesApi, caseId, keepDetail, logger, mounted, serviceId]);

  // Read on opening, and again when the list reports another state.
  const status = summary?.status;
  const updatedAt = summary?.updatedAt;
  const stale = summary?.stale;
  useEffect(() => {
    if (caseAnalysisChanged({ status, updatedAt, stale }, detailRef.current)) {
      loadDetail();
    }
  }, [loadDetail, status, updatedAt, stale]);

  const state = caseAnalysisState(summary);
  const indicator = caseAnalysisIndicator(summary);
  const document = detail?.document;
  const hasDocument = document !== null && document !== undefined;
  const viewName = registeredCaseAnalysisView(summary?.ui?.component);
  const View = viewName ? CASE_ANALYSIS_VIEWS[viewName] : null;
  const canGenerate = canRegenerateCaseAnalysis(summary) && !generating;
  const generatedAt = formatGeneratedAt(summary?.generatedAt);
  const reviewedAt = formatGeneratedAt(summary?.reviewedAt);

  const askToGenerate = () => {
    setNotice(null);
    setConfirming(true);
  };

  // The tabs send the request and apply its result, so an accepted
  // generation is followed even if this panel closes meanwhile.
  const confirmGenerate = async () => {
    if (!serviceId || generating) {
      return;
    }
    setConfirming(false);
    setGenerating(true);
    setNotice(null);
    try {
      const outcome = await onGenerate(serviceId);
      if (mounted.current && outcome !== 'accepted') {
        setNotice(GENERATE_NOTICES[outcome] ?? GENERATE_NOTICES.error);
      }
    } catch (error) {
      logger.error('[CaseAnalysisPanel] Could not request a new generation.', error);
      if (mounted.current) {
        setNotice(GENERATE_NOTICES.error);
      }
    } finally {
      if (mounted.current) {
        setGenerating(false);
      }
    }
  };

  const askToRemove = () => {
    if (!serviceId || removing || !removable) {
      return;
    }
    setConfirming(false);
    setNotice(null);
    onRemove?.(serviceId);
  };

  // A view stored an edit: keep its document and update the tab.
  const handleAnalysisUpdated = (analysis) => {
    if (!analysis) {
      return;
    }
    keepDetail(analysis);
    onAnalysisChanged?.(analysis);
  };

  return (
    <div className="card case-analysis-panel">
      <div className="card-body">
        <div className="case-analysis-panel-header">
          <span className="case-analysis-panel-status">
            <i className={`${indicator.iconClass} me-1`} aria-hidden="true" />
            {t(indicator.statusKey)}
          </span>
          <span className="text-body-secondary small">
            {generatedAt && t('case_analysis_generated_at', { date: generatedAt })}
            {reviewedAt && ` · ${t('case_analysis_reviewed_at', { date: reviewedAt })}`}
          </span>
          <span className="case-analysis-panel-actions">
            {canGenerate && !confirming && (
              <button type="button" className="btn btn-outline-secondary btn-sm" onClick={askToGenerate}>
                <i className="fa-solid fa-rotate me-1" aria-hidden="true" />
                {t('case_analysis_generate_again')}
              </button>
            )}
            {generating && (
              <span className="text-body-secondary small">
                <i className="fa-solid fa-circle-notch fa-spin me-1" aria-hidden="true" />
                {t('case_analysis_generate_requesting')}
              </span>
            )}
            {removable && (
              <button
                type="button"
                className="btn btn-outline-secondary btn-sm"
                disabled={removing || generating}
                onClick={askToRemove}
              >
                <i className="fa-solid fa-trash-can me-1" aria-hidden="true" />
                {t('case_analysis_remove_action')}
              </button>
            )}
          </span>
        </div>

        {confirming && (
          <div className="alert alert-info" role="group" aria-label={t('case_analysis_generate_again')}>
            <p>{t(hasDocument ? 'case_analysis_generate_confirm_replace' : 'case_analysis_generate_confirm')}</p>
            <div className="d-flex flex-wrap gap-2">
              <button type="button" className="btn btn-primary btn-sm" onClick={confirmGenerate}>
                {t('case_analysis_generate_confirm_action')}
              </button>
              <button type="button" className="btn btn-outline-secondary btn-sm" onClick={() => setConfirming(false)}>
                {t('cancel')}
              </button>
            </div>
          </div>
        )}

        {notice && (
          // case_analysis_generate_busy, case_analysis_generate_disabled,
          // case_analysis_generate_failed
          <div className={`alert alert-${notice.type}`} role="alert">{t(notice.key)}</div>
        )}

        <div role="status">
          {state === 'pending' && (
            <div className="alert alert-info">
              <i className="fa-solid fa-circle-notch fa-spin me-1" aria-hidden="true" />
              {t('case_analysis_pending_message')}
              {showsPreviousCaseAnalysisResult(summary, detail) && ` ${t('case_analysis_previous_result_note')}`}
            </div>
          )}
          {state === 'stuck' && (
            <div className="alert alert-warning">
              <i className="fa-solid fa-triangle-exclamation me-1" aria-hidden="true" />
              {t('case_analysis_stuck_message')}
            </div>
          )}
        </div>

        {state === 'failed' && (
          <div className="alert alert-danger">
            <ErrorDetail titleKey="case_analysis_failed_message" summary={summary} />
          </div>
        )}

        {hasLatestGenerationFailed(summary) && (
          <div className="alert alert-warning">
            <ErrorDetail titleKey="case_analysis_latest_failed_message" summary={summary} />
          </div>
        )}

        {summary?.usable !== true && state !== 'pending' && (
          <p className="text-body-secondary small">
            <i className="fa-solid fa-circle-info me-1" aria-hidden="true" />
            {t('case_analysis_service_unavailable_note')}
          </p>
        )}

        {loadState.loading && !detail && (
          <p className="text-body-secondary">
            <i className="fa-solid fa-circle-notch fa-spin me-1" aria-hidden="true" />
            {t('loading')}
          </p>
        )}

        {loadState.failed && (
          <div className="alert alert-warning d-flex flex-wrap align-items-center gap-2" role="alert">
            <span>{t('case_analysis_load_failed')}</span>
            <button type="button" className="btn btn-outline-secondary btn-sm" onClick={loadDetail}>
              {t('case_analysis_retry')}
            </button>
          </div>
        )}

        {hasDocument && (
          <div className="case-analysis-content">
            {View ? (
              <View
                analysis={detail}
                caseId={caseId}
                onAnalysisUpdated={handleAnalysisUpdated}
                caseAnalysesApi={caseAnalysesApi}
                logger={logger}
              />
            ) : (
              <GenericAnalysisView document={document} />
            )}
          </div>
        )}
      </div>
    </div>
  );
}
