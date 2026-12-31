import CaseDocumentViewer from '@ethicapp/shared/case-material/CaseDocumentViewer.jsx';
import CaseMaterial from '@ethicapp/shared/case-material/CaseMaterial.jsx';
import { CaseVideosProvider } from '@ethicapp/shared/videos/CaseVideosContext.jsx';
import { useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import DesignLink from '../../designs/DesignLink.jsx';
import { useTranslation } from '../../i18n/useTranslation.js';
import CaseAnalysisTabs from '../analyses/CaseAnalysisTabs.jsx';
import { CASE_TAB_MATERIAL, CASE_TAB_RIGHTS, CASE_TAB_TEXT } from '../analyses/caseTabs.js';
import CasesFeedback from '../library/CasesFeedback.jsx';
import { casesListTarget } from '../library/casesListLocation.js';
import DeleteCaseDialog from '../library/DeleteCaseDialog.jsx';
import { caseViewModel } from '../model/index.js';
import { caseDocumentTranslator } from './caseDocumentText.js';
import CaseFacts from './CaseFacts.jsx';
import CaseRights from './CaseRights.jsx';
import CaseUses from './CaseUses.jsx';
import CaseViewActions from './CaseViewActions.jsx';
import { CASE_VIEW_SERVICES } from './caseViewServices.js';
import { CASE_VIEW_STATES, DOCUMENT_PROCESSING_POLL_MS, caseIdFromRoute, useCaseView } from './useCaseView.js';
import { caseViewNotice, useCaseViewActions } from './useCaseViewActions.js';
import '../library/cases-library.scss';
import './case-view.scss';

const LOAD_ERROR_KEYS = Object.freeze({
  [CASE_VIEW_STATES.NOT_FOUND]: 'case_view_not_found',
  [CASE_VIEW_STATES.FAILED]: 'case_view_load_failed'
});

// The view's tabs, around the analyses: the case text (kept mounted, so its
// pages are not loaded again), the material when the case has any, and the
// rights.
function caseTabs({ caseItem, view, t }) {
  const documentT = caseDocumentTranslator(t);
  return {
    leadingTabs: [
      {
        key: CASE_TAB_TEXT,
        label: t('case_analysis_tab_case_text'),
        icon: 'fa-solid fa-book',
        keepMounted: true,
        content: <CaseDocumentViewer caseDocument={caseItem} caseDocumentUrl={caseItem.pdfPath} t={documentT} />
      },
      ...(view.materialCount > 0 ? [{
        key: CASE_TAB_MATERIAL,
        label: t('case_view_tab_material'),
        count: view.materialCount,
        className: 'case-view-material',
        content: (
          <CaseVideosProvider videos={caseItem.videos}>
            <CaseMaterial videos={caseItem.videos} documents={caseItem.documents} t={t} headingLevel={3} />
          </CaseVideosProvider>
        )
      }] : [])
    ],
    trailingTabs: [{ key: CASE_TAB_RIGHTS, label: t('case_view_tab_rights'), content: <CaseRights rights={view.rights} /> }]
  };
}

function CaseViewContent({ caseId, services, pollIntervalMs }) {
  const { t, locale } = useTranslation();
  const navigate = useNavigate();
  const data = useCaseView(caseId, services, { pollIntervalMs });
  const actions = useCaseViewActions({
    caseItem: data.caseItem,
    casesApi: services.casesApi,
    navigate,
    reload: data.reload,
    updateCase: data.updateCase,
    setOwnCases: data.setOwnCases
  });
  // The open tab is the page's state: the AngularJS view kept it out of the
  // URL too.
  const [activeTab, setActiveTab] = useState(CASE_TAB_TEXT);
  const { caseItem, uses, profile, ownCases, languages, licenses } = data;
  const view = useMemo(
    () => (caseItem
      ? caseViewModel({ caseItem, uses, profile, ownCases, languages, licenses, uiLanguage: locale })
      : null),
    [caseItem, uses, profile, ownCases, languages, licenses, locale]
  );
  const ready = data.state === CASE_VIEW_STATES.READY && view !== null;
  const loadErrorKey = LOAD_ERROR_KEYS[data.state];
  const subject = view ? { id: view.id, title: view.title } : null;
  const runAction = (action) => actions.runAction(subject, action);

  return (
    <>
      {data.state === CASE_VIEW_STATES.LOADING && <p className="text-body-secondary">{t('loading')}</p>}
      {loadErrorKey && <div className="alert alert-danger case-view-load-failed" role="alert">{t(loadErrorKey)}</div>}

      {ready && (
        <>
          <header className="case-view-head">
            <div className="case-view-heading">
              <h2 className="case-view-title">{view.title}</h2>
              <p className="case-view-byline">
                {view.authors && <span className="case-view-authors">{view.authors}</span>}
                {view.authors && view.createdOn && ' · '}
                {view.createdOn && <span className="case-view-created">{t('case_view_created', { date: view.createdOn })}</span>}
              </p>
            </div>
            <CaseViewActions view={view} busy={actions.busy} onRun={runAction} />
          </header>

          <CaseFacts chips={view.chips} />
          <CaseUses uses={view.uses} failed={uses === null} />

          <CaseAnalysisTabs
            caseId={view.id}
            isCreator={view.isAuthor}
            {...caseTabs({ caseItem, view, t })}
            activeTab={activeTab}
            onActiveTabChange={setActiveTab}
            onAnalysisRemoved={({ title }) => actions.showNotice(caseViewNotice('case_analysis_remove_notice', { params: { title } }))}
            {...(services.analysisApis ? { apis: services.analysisApis } : {})}
          />
        </>
      )}

      <CasesFeedback
        sharing={null}
        notice={actions.notice}
        onNoticeAction={() => {}}
        onDismissNotice={actions.dismissNotice}
      />

      {actions.deleting && (
        <DeleteCaseDialog
          caseId={actions.deleting.caseId}
          title={actions.deleting.title}
          canArchive={actions.deleting.canArchive}
          onChoice={actions.chooseDelete}
          casesApi={services.casesApi}
        />
      )}
    </>
  );
}

/**
 * The case view (#1606, epic #1504) at /teacher/cases/:id: the React port of
 * the AngularJS view `#!/cases/:id` (CaseViewController, cases.view.html,
 * #1018). "← Cases" returns to the library as the teacher left it in this
 * page load; then the case's title, byline and actions, its facts as chips,
 * "Where it is used", and the tabs: the case text, its material, one per
 * AI analysis (CaseAnalysisTabs, #1605) and its rights. A case the server
 * answers 404 for, or an id that is none, shows the not-found state.
 *
 * - `services`: the API modules (caseViewServices.js), for tests;
 *   `pollIntervalMs` likewise.
 */
export default function CaseViewPage({ services = CASE_VIEW_SERVICES, pollIntervalMs = DOCUMENT_PROCESSING_POLL_MS }) {
  const { t } = useTranslation();
  const { id } = useParams();
  const caseId = caseIdFromRoute(id);

  return (
    <div className="case-view">
      <DesignLink target={casesListTarget()} className="case-view-back">
        <span aria-hidden="true">←</span> {t('cases_page_title')}
      </DesignLink>
      {/* Another case (its copy, or a link) starts over. */}
      <CaseViewContent key={id} caseId={caseId} services={services} pollIntervalMs={pollIntervalMs} />
    </div>
  );
}
