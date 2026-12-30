import { useId } from 'react';
import { caseAnalysisIndicator, hasLatestGenerationFailed } from '@ethicapp/teacher-helpers/case-analyses.js';
import { claimTypologyErrorKey } from '@ethicapp/teacher-helpers/claim-typology.js';
import { useTranslation } from '../../../i18n/useTranslation.js';
import { formatGeneratedAt } from './typologyView.js';

// Why the last generation failed, and the service's message when it gave one.
function FailureDetail({ analysis, titleKey }) {
  const { t } = useTranslation();
  const message = analysis?.errorMessage || '';

  return (
    <>
      <p className="mb-1">
        <strong>{t(titleKey)}</strong>
        {` ${t(claimTypologyErrorKey(analysis?.errorCode))}`}
      </p>
      {message && <p className="small mb-0">{t('case_analysis_error_detail', { message })}</p>}
    </>
  );
}

function GenerateButton({ typology }) {
  const { t } = useTranslation();

  if (typology.generating) {
    return (
      <span className="text-body-secondary small">
        <i className="fa-solid fa-circle-notch fa-spin me-1" aria-hidden="true" />
        {t('case_analysis_generate_requesting')}
      </span>
    );
  }
  if (!typology.canGenerate || typology.confirming) {
    return null;
  }
  return (
    <button
      type="button"
      className="btn btn-outline-secondary btn-sm design-viewer-typology-generate"
      onClick={typology.askToGenerate}
    >
      <i className="fa-solid fa-rotate me-1" aria-hidden="true" />
      {t(typology.analysis ? 'case_analysis_generate_again' : 'claim_typology_generate')}
    </button>
  );
}

/**
 * The claim typology panel of the design viewer (#1554, epic #1505), the
 * port of the AngularJS `claim-typology-panel` (#849): the typology's
 * generation state (pending, stuck, failed, out of date), "Generate again"
 * with its confirmation, and why it covers no question. The typology itself
 * is shown under each question (ClaimTypologyQuestion). `typology` is
 * useClaimTypology()'s; the panel shows nothing while it is not `visible`.
 * `ref` is the panel's section, which a question's "Generate the typology
 * again" brings into view.
 */
export default function ClaimTypologyPanel({ typology, ref = null }) {
  const { t } = useTranslation();
  const titleId = useId();

  if (!typology.visible) {
    return null;
  }

  const { analysis, view, state } = typology;
  const indicator = analysis ? caseAnalysisIndicator(analysis) : null;
  const generatedAt = formatGeneratedAt(analysis?.generatedAt);
  const unitsReasonKey = view.unitsReasonKey;

  return (
    <section
      ref={ref}
      className="card design-viewer-typology"
      aria-labelledby={titleId}
      data-testid="claim-typology-panel"
    >
      <div className="card-body">
        <div className="design-viewer-typology-header">
          <h3 className="h5 mb-0" id={titleId}>{t('claim_typology_title')}</h3>
          {indicator && (
            // case_analysis_status_processing, case_analysis_status_requested,
            // case_analysis_status_stuck, case_analysis_status_failed,
            // case_analysis_status_ready, case_analysis_status_ready_with_error,
            // case_analysis_status_unknown
            <span className="design-viewer-typology-status">
              <i className={`${indicator.iconClass} me-1`} aria-hidden="true" />
              {t(indicator.statusKey)}
            </span>
          )}
          {generatedAt && (
            <span className="text-body-secondary small">{t('case_analysis_generated_at', { date: generatedAt })}</span>
          )}
          <GenerateButton typology={typology} />
        </div>

        <p className="text-body-secondary small">{t('claim_typology_intro')}</p>

        {typology.confirming && (
          <div className="alert alert-info" role="group" aria-label={t('case_analysis_generate_again')}>
            <p>{t('claim_typology_generate_confirm')}</p>
            <div className="d-flex flex-wrap gap-2">
              <button type="button" className="btn btn-primary btn-sm" onClick={typology.confirmGenerate}>
                {t('case_analysis_generate_confirm_action')}
              </button>
              <button type="button" className="btn btn-outline-secondary btn-sm" onClick={typology.cancelGenerate}>
                {t('cancel')}
              </button>
            </div>
          </div>
        )}

        {typology.notice && (
          // case_analysis_generate_busy, claim_typology_generate_disabled,
          // claim_typology_generate_not_applicable, claim_typology_generate_changed,
          // case_analysis_generate_failed
          <div className={`alert alert-${typology.notice.type}`} role="alert">{t(typology.notice.key)}</div>
        )}

        {typology.loadFailed && (
          <div className="alert alert-warning d-flex flex-wrap align-items-center gap-2" role="alert">
            <span>{t('case_analysis_load_failed')}</span>
            <button type="button" className="btn btn-outline-secondary btn-sm" onClick={typology.reload}>
              {t('case_analysis_retry')}
            </button>
          </div>
        )}

        <div role="status">
          {state === 'none' && !typology.loadFailed && !unitsReasonKey && (
            <p className="text-body-secondary">
              <i className="fa-solid fa-circle-info me-1" aria-hidden="true" />
              {t('claim_typology_not_generated')}
            </p>
          )}
          {state === 'pending' && (
            <div className="alert alert-info">
              <i className="fa-solid fa-circle-notch fa-spin me-1" aria-hidden="true" />
              {t('claim_typology_pending')}
              {analysis?.document && ` ${t('case_analysis_previous_result_note')}`}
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
            <FailureDetail analysis={analysis} titleKey="claim_typology_failed" />
          </div>
        )}
        {hasLatestGenerationFailed(analysis) && (
          <div className="alert alert-warning">
            <FailureDetail analysis={analysis} titleKey="claim_typology_latest_failed" />
          </div>
        )}

        {view.outOfDateCount > 0 && (
          <p className="text-warning-emphasis">
            <i className="fa-solid fa-clock-rotate-left me-1" aria-hidden="true" />
            {t('claim_typology_out_of_date_summary', { count: view.outOfDateCount })}
          </p>
        )}
        {view.missingCount > 0 && (
          <p className="text-body-secondary">
            <i className="fa-solid fa-circle-info me-1" aria-hidden="true" />
            {t('claim_typology_missing_summary', { count: view.missingCount })}
          </p>
        )}
        {unitsReasonKey && (
          // claim_typology_units_not_applicable, claim_typology_units_no_consumer,
          // claim_typology_units_consumers_unusable, claim_typology_units_no_questions,
          // claim_typology_units_not_needed
          <p className="text-body-secondary" data-testid="claim-typology-units-reason">
            <i className="fa-solid fa-circle-info me-1" aria-hidden="true" />
            {t(unitsReasonKey)}
          </p>
        )}
        {typology.producerUnavailable && (
          <p className="text-body-secondary small" data-testid="claim-typology-producer-unavailable">
            <i className="fa-solid fa-power-off me-1" aria-hidden="true" />
            {t('claim_typology_producer_unavailable')}
          </p>
        )}
        {analysis?.document && !unitsReasonKey && (
          <p className="small mb-0">{t('claim_typology_where_note')}</p>
        )}
      </div>
    </section>
  );
}
