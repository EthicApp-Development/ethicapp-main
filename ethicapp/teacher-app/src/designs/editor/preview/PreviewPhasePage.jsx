import { useMemo, useState } from 'react';
import PhaseTimer from '@ethicapp/shared/participant-phase/PhaseTimer.jsx';
import { useTranslation } from '../../../i18n/useTranslation.js';
import CaseTab from '../../../dashboard/tabs/CaseTab.jsx';
import PreviewPhaseView from './PreviewPhaseView.jsx';
import { previewTimer, sampleGroup } from './previewSamples.js';

const CASE_TAB = 'case';

function phaseTabId(number) {
  return `phase-${number}`;
}

/**
 * The student app's activity page in the participant preview (#1560), at
 * the moment phase `phaseIndex` is the current one: the design's title, the
 * timer, the tabs ("Caso" when the design has a case, then the phases
 * started so far) and the open tab. It starts on the current phase and goes
 * back to it whenever the editor selects another phase.
 *
 * The tabs repeat the markup of the student app's ActivityTabsPanel.jsx,
 * whose content needs the student's session; what they show is drawn with
 * the shared components: the case viewer (through the dashboard's CaseTab,
 * the preview's only request), the timer and the participant views.
 */
export default function PreviewPhasePage({
  document,
  phases,
  phaseIndex,
  caseId,
  drafts,
  onDraftChange,
  selectedItemKey,
  caseApi
}) {
  const { t } = useTranslation();
  const current = phases[phaseIndex];
  const designPhase = document.phases[phaseIndex];
  // The tab chosen while this phase, at this place, is the current one;
  // selecting another phase, or moving this one, goes back to its tab.
  const shownFor = `${designPhase.key}:${current.number}`;
  const [chosen, setChosen] = useState({ shownFor, tab: null });
  const activeTab = chosen.shownFor === shownFor && chosen.tab ? chosen.tab : phaseTabId(current.number);
  const setActiveTab = (tab) => setChosen({ shownFor, tab });

  const tabs = useMemo(() => [
    ...(caseId ? [{ id: CASE_TAB, label: t('sessionDetail.caseTab'), iconClass: 'fa-solid fa-book' }] : []),
    ...phases.slice(0, phaseIndex + 1).map((phase) => ({
      id: phaseTabId(phase.number),
      label: `${t('sessionDetail.phaseN')} ${phase.number}`,
      iconClass: 'fa-regular fa-file'
    }))
  ], [caseId, phaseIndex, phases, t]);

  const shownIndex = activeTab === CASE_TAB ? -1 : phases.findIndex((phase) => phaseTabId(phase.number) === activeTab);
  const shown = shownIndex >= 0 && shownIndex <= phaseIndex ? phases[shownIndex] : null;
  const shownDesignPhase = shown ? document.phases[shownIndex] : null;
  const group = useMemo(() => sampleGroup(shownDesignPhase, t), [shownDesignPhase, t]);
  const timer = useMemo(() => previewTimer(designPhase), [designPhase]);
  const timerVisible = activeTab === CASE_TAB || activeTab === phaseTabId(current.number);

  return (
    <article className="card shadow-sm design-preview-activity">
      <div className="card-header bg-white">
        <p className="h5 mb-0">{document.title.trim() || t('design_editor_untitled')}</p>
      </div>
      <div className="card-body">
        <PhaseTimer timer={timer} visible={timerVisible} t={t} />
        <section className="activity-tabs-panel mt-3">
          <ul className="nav nav-tabs" role="tablist">
            {tabs.map((tab) => (
              <li key={tab.id} className="nav-item" role="presentation">
                <button
                  type="button"
                  className={`nav-link ${activeTab === tab.id ? 'active' : ''}`}
                  role="tab"
                  aria-selected={activeTab === tab.id}
                  onClick={() => setActiveTab(tab.id)}
                >
                  <span className="d-inline-flex align-items-center gap-2">
                    <i className={tab.iconClass} aria-hidden="true" />
                    <span>{tab.label}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
          <div className={`activity-tabs-panel-content border border-top-0 rounded-bottom ${activeTab === CASE_TAB ? 'p-1 p-sm-3' : 'p-3'}`}>
            {activeTab === CASE_TAB && caseId ? (
              <div className="design-preview-case">
                <CaseTab caseId={caseId} {...(caseApi ? { api: caseApi } : {})} />
              </div>
            ) : null}
            {shown ? (
              <PreviewPhaseView
                phases={phases}
                phase={shown}
                designPhase={shownDesignPhase}
                group={group}
                isCurrent={shownIndex === phaseIndex}
                drafts={drafts}
                onDraftChange={onDraftChange}
                selectedItemKey={shownIndex === phaseIndex ? selectedItemKey : null}
              />
            ) : null}
          </div>
        </section>
      </div>
    </article>
  );
}
