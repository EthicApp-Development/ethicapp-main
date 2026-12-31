import { useEffect, useState } from 'react';
import {
  CASE_ANALYSIS_SCOPE,
  caseAnalysisAddErrorKey,
  caseAnalysisServicesToAdd,
  selectedCaseAnalysisServiceIds
} from '@ethicapp/teacher-helpers/case-analysis-options.js';
import ModalDialog from '../../dashboard/corrections/ModalDialog.jsx';
import { useTranslation } from '../../i18n/useTranslation.js';
import CaseAnalysisServiceChoices from './CaseAnalysisServiceChoices.jsx';
import { httpRejectionOf } from './caseAnalysisRefusals.js';
import { useMountedRef } from './useMountedRef.js';

/**
 * The case view's "Add analysis" dialog (#1605, #1039), the port of the
 * AngularJS CaseAnalysisAddDialogService: the usable case-scoped services
 * the case has not chosen, read again when it opens (the operator may have
 * changed the policy). "Add" sends the choice (POST /cases/:id/analyses);
 * while it runs the dialog cannot be closed, so a second click sends
 * nothing. A refused request keeps the dialog open and says why.
 *
 * - `caseId`, `chosenServiceIds`: the case and the services it has, left out.
 * - `onAdded(analyses)`: the case's analyses as the request answered them,
 *   the new ones reserved for their first generation; the opener closes it.
 * - `onCancel()`.
 * - `apis`: `{ caseAnalysesApi, externalServicesApi }`; `logger`.
 */
export default function AddCaseAnalysisDialog({ caseId, chosenServiceIds, onAdded, onCancel, apis, logger = console }) {
  const { t, locale } = useTranslation();
  const { caseAnalysesApi, externalServicesApi } = apis;
  const [services, setServices] = useState(null);
  const [selection, setSelection] = useState({});
  const [attempted, setAttempted] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorKey, setErrorKey] = useState(null);
  const mounted = useMountedRef();
  // The services are read once, when the dialog opens.
  const [opening] = useState(() => ({ locale, chosenServiceIds }));

  useEffect(() => {
    let active = true;
    externalServicesApi.catalog({ scopes: [CASE_ANALYSIS_SCOPE], locale: opening.locale }).then(
      (listed) => {
        if (active) {
          setServices(caseAnalysisServicesToAdd(listed, opening.chosenServiceIds));
        }
      },
      (error) => {
        logger.error('[AddCaseAnalysisDialog] Could not load the analysis services.', error);
        if (active) {
          setServices([]);
        }
      }
    );
    return () => {
      active = false;
    };
  }, [externalServicesApi, logger, opening]);

  const loading = services === null;
  const offered = services ?? [];
  const hasServices = offered.length > 0;
  const formModel = { analysisEnabled: true, analysisSelection: selection };
  const selectedIds = selectedCaseAnalysisServiceIds(formModel, offered);
  const canConfirm = !loading && !submitting && hasServices;

  const confirm = async () => {
    if (!canConfirm) {
      return;
    }
    setAttempted(true);
    if (selectedIds.length === 0) {
      return;
    }
    setSubmitting(true);
    setErrorKey(null);
    try {
      const analyses = await caseAnalysesApi.add(caseId, selectedIds);
      if (mounted.current) {
        setSubmitting(false);
        onAdded(analyses);
      }
    } catch (error) {
      logger.error('[AddCaseAnalysisDialog] Could not add the analyses.', error);
      if (mounted.current) {
        setSubmitting(false);
        setErrorKey(caseAnalysisAddErrorKey(httpRejectionOf(error)));
      }
    }
  };

  const footer = (
    <>
      <button type="button" className="btn btn-outline-secondary" disabled={submitting} onClick={onCancel}>
        {t('cancel')}
      </button>
      <button type="button" className="btn btn-primary" disabled={!canConfirm} onClick={confirm}>
        {submitting && <i className="fa-solid fa-spinner fa-spin me-1" aria-hidden="true" />}
        {t(submitting ? 'case_analysis_add_submitting' : 'case_analysis_add_confirm')}
      </button>
    </>
  );

  return (
    <ModalDialog
      title={t('case_analysis_add_title')}
      onCancel={onCancel}
      busy={submitting}
      footer={footer}
      className="case-analysis-add-dialog"
    >
      {loading && (
        <p className="text-body-secondary">
          <i className="fa-solid fa-spinner fa-spin me-1" aria-hidden="true" />
          {t('loading')}
        </p>
      )}
      {!loading && !hasServices && <p className="text-body-secondary mb-0">{t('case_analysis_add_none')}</p>}
      {hasServices && (
        <>
          <p>{t('case_analysis_add_intro')}</p>
          <CaseAnalysisServiceChoices
            services={offered}
            selection={selection}
            onChange={setSelection}
            errorKey={attempted && selectedIds.length === 0 ? 'case_analysis_add_select_tool' : null}
          />
        </>
      )}
      {errorKey && (
        // case_analysis_save_invalid, case_analysis_add_failed
        <div className="alert alert-danger mt-3 mb-0" role="alert">{t(errorKey)}</div>
      )}
    </ModalDialog>
  );
}
