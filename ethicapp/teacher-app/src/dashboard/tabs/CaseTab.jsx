import CaseDocumentViewer from '@ethicapp/shared/case-material/CaseDocumentViewer.jsx';
import CaseMaterial from '@ethicapp/shared/case-material/CaseMaterial.jsx';
import { CaseVideosProvider } from '@ethicapp/shared/videos/CaseVideosContext.jsx';
import { useTranslation } from '../../i18n/useTranslation.js';
import { CASE_PROCESSING_POLL_MS, CASE_READ_STATUS, useCaseDocument } from './hooks.js';
import { tabsApi } from './tabsApi.js';
import './dashboard-tabs.scss';

/**
 * The dashboard's Caso tab (#1530, epic #1502): the case of the activity's
 * design, as the AngularJS dashboard showed it with `case-document-viewer`
 * and `case-material`, through the shared components of
 * frontend-shared/case-material/ (#1508):
 *
 * - the rendered pages once the PDF render worker produced them, else a
 *   notice while it renders or after it failed, and the protected PDF;
 * - the case's videos and documents below.
 *
 * `caseId` is the case's id (the page passes the design's case, and leaves
 * the tab out for a design without one). While the PDF renders, the tab
 * checks it every `pollIntervalMs` and shows the pages once they are ready.
 * `api` is for tests; the page's tabsApi otherwise.
 */
export default function CaseTab({ caseId, api = tabsApi, pollIntervalMs = CASE_PROCESSING_POLL_MS }) {
  const { t } = useTranslation();
  const { status, caseItem } = useCaseDocument(caseId, { api, pollIntervalMs });

  if (status === CASE_READ_STATUS.FAILED) {
    return (
      <div className="alert alert-danger dashboard-case-tab" role="alert">{t('case_view_load_failed')}</div>
    );
  }
  if (!caseItem) {
    return (
      <p className="text-body-secondary dashboard-case-tab" role="status">{t('loading')}</p>
    );
  }

  return (
    <section className="dashboard-case-tab" aria-label={t('activity_case_tab_title')}>
      {caseItem.title && <h3 className="dashboard-case-title">{caseItem.title}</h3>}
      <CaseDocumentViewer caseDocument={caseItem} caseDocumentUrl={caseItem.pdfPath} t={t} />
      <CaseVideosProvider videos={caseItem.videos}>
        <CaseMaterial videos={caseItem.videos} documents={caseItem.documents} t={t} />
      </CaseVideosProvider>
    </section>
  );
}
