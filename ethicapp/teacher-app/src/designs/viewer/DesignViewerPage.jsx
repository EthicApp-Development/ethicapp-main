import { useCallback, useMemo, useRef, useState } from 'react';
import { useParams } from 'react-router';
import { CaseVideosProvider } from '@ethicapp/shared/videos/CaseVideosContext.jsx';
import { activitiesApi as defaultActivitiesApi } from '../api/activitiesApi.js';
import { designAnalysesApi as defaultAnalysesApi } from '../api/designAnalysesApi.js';
import { designsApi as defaultDesignsApi } from '../api/designsApi.js';
import { externalServicesApi as defaultExternalServicesApi } from '../api/externalServicesApi.js';
import DesignTab from '../../dashboard/tabs/DesignTab.jsx';
import { useTranslation } from '../../i18n/useTranslation.js';
import { designLinks } from './designLinks.js';
import DesignSummary from './DesignSummary.jsx';
import { designIdOf, designSummary } from './designViewerData.js';
import PhaseServicesSummary from './PhaseServicesSummary.jsx';
import ClaimTypologyPanel from './typology/ClaimTypologyPanel.jsx';
import ClaimTypologyQuestion from './typology/ClaimTypologyQuestion.jsx';
import { caseAnalysisApi as defaultCaseAnalysisApi } from './typology/caseAnalysisApi.js';
import TutorPhaseNote from './typology/TutorPhaseNote.jsx';
import { useClaimTypology } from './typology/useClaimTypology.js';
import { useDesignViewer, VIEWER_STATUS } from './useDesignViewer.js';
import { useOpenLink } from './useOpenLink.js';
import { createViewerServicesApi } from './viewerServicesApi.js';
import './design-viewer.scss';

const DEFAULT_APIS = Object.freeze({
  designsApi: defaultDesignsApi,
  activitiesApi: defaultActivitiesApi,
  analysesApi: defaultAnalysesApi,
  caseAnalysisApi: defaultCaseAnalysisApi,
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

function DesignViewerContent({ viewer, apis, openLink, onBack, shareControl }) {
  const { t } = useTranslation();
  const { design, activities, languages, designCase, reload } = viewer;
  const typology = useClaimTypology(design, { analysesApi: apis.analysesApi, caseAnalysisApi: apis.caseAnalysisApi });
  const [servicesApi] = useState(() => createViewerServicesApi(apis.externalServicesApi));
  const [restoring, setRestoring] = useState(false);
  const [restoreFailed, setRestoreFailed] = useState(false);
  const panelRef = useRef(null);
  const summary = useMemo(
    () => designSummary(design, { activities, associatedCase: designCase }),
    [design, activities, designCase]
  );

  const restore = useCallback(async () => {
    setRestoring(true);
    setRestoreFailed(false);
    try {
      await apis.designsApi.setArchived(design.id, false);
      reload();
    } catch {
      setRestoreFailed(true);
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
      {restoreFailed && <div className="alert alert-danger" role="alert">{t('design_viewer_restore_failed')}</div>}
      <DesignSummary
        summary={summary}
        languages={languages}
        onOpen={openLink}
        onRestore={restore}
        restoring={restoring}
        shareControl={shareControl}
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
 * The design viewer (#1554, epic #1505) of design `designId`: the React
 * port of the AngularJS `#!/designs/:id` (design-viewer.controller.js,
 * design.view.html). Its summary and actions (DesignSummary), the claim
 * typology panel (ClaimTypologyPanel), and the design phase by phase with
 * the dashboard's DesignTab, each phase closing with its AI services and
 * each tutor question followed by its claim typology.
 *
 * - `apis`: the designs area's APIs (src/designs/api/), the page's by default.
 * - `assignLocation(url)`: the full navigation to an AngularJS page, for tests.
 * - `shareControl(viewer)`: the share switch of sub-issue 05 (#1553,
 *   src/designs/share/), given the viewer's read (`design`, `replaceDesign`,
 *   `reload`); none until it is mounted.
 */
export function DesignViewer({ designId, apis = DEFAULT_APIS, assignLocation, shareControl = null }) {
  const { t } = useTranslation();
  const viewer = useDesignViewer(designId, apis);
  const openLink = useOpenLink(assignLocation);

  const goBack = useCallback(() => {
    if (window.history.length > 1) {
      window.history.back();
    } else {
      openLink(designLinks.library());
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
        shareControl={shareControl ? shareControl(viewer) : null}
      />
    );
  }

  return <div className="container-xl py-4 design-viewer">{content}</div>;
}

/** The route `designs/:id` (#1554). */
export default function DesignViewerPage() {
  const { id } = useParams();
  const designId = designIdOf(id);

  // TODO(#1553): mount the share switch of src/designs/share/ here, as
  // `shareControl={(viewer) => <... design={viewer.design} onChange={viewer.replaceDesign} />}`.
  // Another design gets a new read.
  return <DesignViewer key={designId ?? 'none'} designId={designId} />;
}
