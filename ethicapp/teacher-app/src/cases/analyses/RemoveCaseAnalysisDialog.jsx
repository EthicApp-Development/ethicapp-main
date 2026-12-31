import { useState } from 'react';
import ModalDialog from '../../dashboard/corrections/ModalDialog.jsx';
import { useTranslation } from '../../i18n/useTranslation.js';
import { useMountedRef } from './useMountedRef.js';

/**
 * The case view's "Remove analysis" dialog (#1605, #1040), the port of the
 * AngularJS CaseAnalysisRemoveDialogService. It asks before removing an
 * analysis from the case: its result and the teacher's changes are deleted,
 * and it can be added again later. While a generation is in flight it adds
 * that the service may still finish its work, but its result will be
 * discarded. "Remove" sends DELETE /cases/:id/analyses/:serviceId; while it
 * runs the dialog cannot be closed, so a second click sends nothing. A
 * failed request keeps the dialog open and says so. "Cancel" has the focus.
 *
 * - `caseId`, `serviceId`, `title` (the analysis's tab title), `inFlight`.
 * - `onRemoved()`: once the analysis was removed; the opener closes it.
 * - `onCancel()`.
 * - `caseAnalysesApi`, `logger`.
 */
export default function RemoveCaseAnalysisDialog({
  caseId,
  serviceId,
  title = '',
  inFlight = false,
  onRemoved,
  onCancel,
  caseAnalysesApi,
  logger = console
}) {
  const { t } = useTranslation();
  const [submitting, setSubmitting] = useState(false);
  const [failed, setFailed] = useState(false);
  const mounted = useMountedRef();

  const confirm = async () => {
    if (submitting) {
      return;
    }
    setSubmitting(true);
    setFailed(false);
    try {
      await caseAnalysesApi.remove(caseId, serviceId);
      if (mounted.current) {
        setSubmitting(false);
        onRemoved();
      }
    } catch (error) {
      logger.error('[RemoveCaseAnalysisDialog] Could not remove the analysis.', error);
      if (mounted.current) {
        setSubmitting(false);
        setFailed(true);
      }
    }
  };

  const footer = (
    <>
      <button type="button" className="btn btn-outline-secondary" data-autofocus disabled={submitting} onClick={onCancel}>
        {t('cancel')}
      </button>
      <button type="button" className="btn btn-danger" disabled={submitting} onClick={confirm}>
        {submitting && <i className="fa-solid fa-spinner fa-spin me-1" aria-hidden="true" />}
        {t(submitting ? 'case_analysis_remove_submitting' : 'case_analysis_remove_confirm')}
      </button>
    </>
  );

  return (
    <ModalDialog
      title={t('case_analysis_remove_title', { title: String(title).trim() })}
      onCancel={onCancel}
      busy={submitting}
      footer={footer}
      className="case-analysis-remove-dialog"
    >
      <p>{t('case_analysis_remove_body')}</p>
      {inFlight && (
        <p className="text-warning-emphasis">
          <i className="fa-solid fa-circle-info me-1" aria-hidden="true" />
          {t('case_analysis_remove_in_flight')}
        </p>
      )}
      {failed && <div className="alert alert-danger mb-0" role="alert">{t('case_analysis_remove_failed')}</div>}
    </ModalDialog>
  );
}
