import { useCallback, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { CaseVideosProvider } from '@ethicapp/shared/videos/CaseVideosContext.jsx';
import { activitiesApi as defaultActivitiesApi } from '../api/activitiesApi.js';
import { casesApi as defaultCasesApi } from '../../cases/api/casesApi.js';
import { designAnalysesApi as defaultAnalysesApi } from '../api/designAnalysesApi.js';
import { designsApi as defaultDesignsApi } from '../api/designsApi.js';
import { externalServicesApi as defaultExternalServicesApi } from '../api/externalServicesApi.js';
import DesignTab from '../../dashboard/tabs/DesignTab.jsx';
import { useTranslation } from '../../i18n/useTranslation.js';
import { designsLibraryTarget } from '../designLinks.js';
import DesignShareSwitch from '../share/DesignShareSwitch.jsx';
import DesignSummary from './DesignSummary.jsx';
import { designIdOf, designSummary } from './designViewerData.js';
import PhaseServicesSummary from './PhaseServicesSummary.jsx';
import ClaimTypologyPanel from './typology/ClaimTypologyPanel.jsx';
import ClaimTypologyQuestion from './typology/ClaimTypologyQuestion.jsx';
import { caseAnalysesApi as defaultCaseAnalysesApi } from '../../cases/api/caseAnalysesApi.js';
import TutorPhaseNote from './typology/TutorPhaseNote.jsx';
import { useClaimTypology } from './typology/useClaimTypology.js';
import { useDesignViewer, VIEWER_STATUS } from './useDesignViewer.js';
import { createViewerServicesApi } from './viewerServicesApi.js';
import './design-viewer.scss';

const DEFAULT_APIS = Object.freeze({
  designsApi: defaultDesignsApi,
  activitiesApi: defaultActivitiesApi,
  casesApi: defaultCasesApi,
  analysesApi: defaultAnalysesApi,
  caseAnalysesApi: defaultCaseAnalysesApi,
  externalServicesApi: defaultExternalServicesApi
});

function BackButton({ onBack }) {
  const { t } = useTranslation();

  return (
    <button type="button" className="btn btn-outline-secondary btn-sm" onClick={onBack}>
      <i className="fa-solid fa-arrow-left me-1" aria-hidden="true" />
      {t('go_back')}
    </button>
  );
}

// A design the teacher may not read: another teacher's that is no longer
// public, a deleted one, or an id that is none.
function DesignUnavailable({ onBack }) {
  const { t } = useTranslation();

  return (
    <div className="text-center py-5 design-viewer-unavailable">
      <h2 className="h3">{t('design_unavailable_title')}</h2>
      <p>{t('design_unavailable_explanation')}</p>
      <BackButton onBack={onBack} />
    </div>
  );
}

// What the viewer says after an action: a notice of designActionFeedback.js
// (`{ messageKey, params, tone }`), shown above the summary.
function ViewerNotice({ notice, onDismiss }) {
  const { t } = useTranslation();

  return (
    <div className={`alert alert-${notice.tone} alert-dismissible`} role="alert">
      {/* design_viewer_restore_failed, and the share switch's designs_share_* notices */}
      {t(notice.messageKey, notice.params)}
      <button type="button" className="btn-close" aria-label={t('design_viewer_notice_dismiss')} onClick={onDismiss} />
    </div>
  );
}

function DesignViewerContent({ viewer, apis, openLink, onBack }) {
  const { t } = useTranslation();
  const { design, activities, languages, designCase, reload, replaceDesign } = viewer;
  const typology = useClaimTypology(design, { analysesApi: apis.analysesApi, caseAnalysesApi: apis.caseAnalysesApi });
  const [servicesApi] = useState(() => createViewerServicesApi(apis.externalServicesApi));
  const [restoring, setRestoring] = useState(false);
  const [notice, setNotice] = useState(null);
  const panelRef = useRef(null);
  const summary = useMemo(
    () => designSummary(design, { activities, associatedCase: designCase }),
    [design, activities, designCase]
  );

  const restore = useCallback(async () => {
    setRestoring(true);
    setNotice(null);
    try {
      await apis.designsApi.setArchived(design.id, false);
      reload();
    } catch {
      setNotice({ messageKey: 'design_viewer_restore_failed', params: {}, tone: 'danger' });
    } finally {
      setRestoring(false);
    }
  }, [apis.designsApi, design.id, reload]);

  // "Generate the typology again" under a question asks for the panel's
  // confirmation, and brings the panel into view.
  const { canGenerate, askToGenerate } = typology;
  const requestGenerate = useCallback(() => {
    if (!canGenerate) {
      return;
    }
    askToGenerate();
    panelRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
  }, [askToGenerate, canGenerate]);

  const renderPhaseFooter = (phase) => (
    <>
      <PhaseServicesSummary designPhase={phase.designPhase} api={servicesApi} />
      <TutorPhaseNote note={typology.phaseNote(phase.number)} phaseNumber={phase.number} />
    </>
  );

  const renderItemFooter = (phase, item) => {
    const question = typology.questionFor(item.key);
    return question && (
      <ClaimTypologyQuestion
        question={question}
        state={typology.state}
        caseId={typology.caseId}
        canGenerate={typology.canGenerate}
        onGenerate={requestGenerate}
      />
    );
  };

  return (
    <>
      <header className="design-viewer-header">
        <h2 className="design-viewer-title">
          <i className="fa-solid fa-paint-brush me-2" aria-hidden="true" />
          {`${t('view_design_title')}: ${summary.title}`}
        </h2>
        <BackButton onBack={onBack} />
      </header>
      {notice && <ViewerNotice notice={notice} onDismiss={() => setNotice(null)} />}
      <DesignSummary
        summary={summary}
        languages={languages}
        onOpen={openLink}
        onRestore={restore}
        restoring={restoring}
        shareControl={summary.own ? (
          // The share switch of src/designs/share/ (#1553), with its visible
          // label: the viewer has no column header to name it (#1638).
          <DesignShareSwitch
            design={design}
            title={summary.title}
            showLabel
            onChanged={({ visibility }) => replaceDesign({ visibility, public: visibility === 'public' })}
            onNotice={setNotice}
            designsApi={apis.designsApi}
            casesApi={apis.casesApi}
          />
        ) : null}
      />
      <ClaimTypologyPanel typology={typology} ref={panelRef} />
      <CaseVideosProvider videos={designCase?.videos}>
        <DesignTab
          design={design.design}
          renderPhaseFooter={renderPhaseFooter}
          renderItemFooter={renderItemFooter}
        />
      </CaseVideosProvider>
    </>
  );
}

/**
 * The design viewer (#1554, epic #1505) of design `designId`, at
 * /teacher/designs/:id. Its summary and actions (DesignSummary), the claim
 * typology panel (ClaimTypologyPanel), and the design phase by phase with
 * the dashboard's DesignTab, each phase closing with its AI services and
 * each tutor question followed by its claim typology.
 *
 * The owner's summary carries the share switch of src/designs/share/
 * (#1553); its failures show in the viewer's notice, above the summary.
 *
 * - `apis`: the designs area's APIs (src/designs/api/), the page's by default.
 */
export function DesignViewer({ designId, apis = DEFAULT_APIS }) {
  const { t } = useTranslation();
  const viewer = useDesignViewer(designId, apis);
  const navigate = useNavigate();
  const openLink = useCallback((target) => navigate(target), [navigate]);

  const goBack = useCallback(() => {
    if (window.history.length > 1) {
      window.history.back();
    } else {
      openLink(designsLibraryTarget());
    }
  }, [openLink]);

  let content;
  if (viewer.status === VIEWER_STATUS.UNAVAILABLE) {
    content = <DesignUnavailable onBack={goBack} />;
  } else if (viewer.status === VIEWER_STATUS.FAILED) {
    content = (
      <div className="alert alert-danger d-flex flex-wrap align-items-center gap-2" role="alert">
        <span>{t('design_viewer_load_failed')}</span>
        <button type="button" className="btn btn-outline-secondary btn-sm" onClick={viewer.reload}>
          {t('design_viewer_retry')}
        </button>
      </div>
    );
  } else if (viewer.status === VIEWER_STATUS.LOADING) {
    content = <p className="text-body-secondary" role="status">{t('loading')}</p>;
  } else {
    content = (
      <DesignViewerContent
        viewer={viewer}
        apis={apis}
        openLink={openLink}
        onBack={goBack}
      />
    );
  }

  return <div className="container-xl py-4 design-viewer">{content}</div>;
}

/** The route `designs/:id` (#1554). */
export default function DesignViewerPage() {
  const { id } = useParams();
  const designId = designIdOf(id);

  // Another design gets a new read.
  return <DesignViewer key={designId ?? 'none'} designId={designId} />;
}
