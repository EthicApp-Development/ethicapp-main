import { useMemo } from 'react';
import CaseDocumentViewer from '@ethicapp/shared/case-material/CaseDocumentViewer.jsx';
import CaseMaterial from '@ethicapp/shared/case-material/CaseMaterial.jsx';
import ExternalServiceResultPanel from './external-services/ExternalServiceResultPanel.jsx';
import PhaseView from './phases/PhaseView.jsx';

export default function ActivityTabsPanel({
  tabEntries,
  activeTab,
  setActiveTab,
  hasCaseTab,
  caseDocument,
  caseDocumentUrl,
  phases,
  currentPhaseId,
  isSessionFinished,
  onSubmitPhaseResponse,
  draftsByPhaseId,
  onItemDraftChange,
  autoSendOutcomesByPhaseId,
  chatRefreshTokenByRoomId,
  chatSocket,
  externalResponseProcessingByPhaseId,
  externalResultsByPhaseId,
  expandedExternalResultKeys,
  onToggleExternalResult,
  userId,
  locale,
  contentRevision = 0,
  t
}) {
  const activePhase = useMemo(() => {
    if (typeof activeTab !== 'string' || !activeTab.startsWith('phase-')) {
      return null;
    }

    const phaseId = Number(activeTab.replace('phase-', ''));
    if (!Number.isInteger(phaseId) || phaseId <= 0) {
      return null;
    }

    return Array.isArray(phases) ? phases.find((phase) => Number(phase?.id) === phaseId) ?? null : null;
  }, [activeTab, phases]);

  const isActivePhase = Number(activePhase?.id) === Number(currentPhaseId);
  const activePhaseId = Number(activePhase?.id);

  const panelPaddingClass = activeTab === 'case' ? 'p-1 p-sm-3' : 'p-3';

  return (
    <section className="activity-tabs-panel mt-4" aria-label={t('sessionDetail.activityPhasesLabel')}>
      <ul className="nav nav-tabs" role="tablist">
        {tabEntries.map((tabEntry) => (
          <li key={tabEntry.id} className="nav-item" role="presentation">
            <button
              type="button"
              className={`nav-link ${activeTab === tabEntry.id ? 'active' : ''}`}
              role="tab"
              aria-selected={activeTab === tabEntry.id}
              onClick={() => setActiveTab(tabEntry.id)}
            >
              <span className="d-inline-flex align-items-center gap-2">
                {typeof tabEntry.iconClass === 'string' && tabEntry.iconClass.length > 0 ? (
                  <i className={`fa-${tabEntry.iconStyle ?? 'solid'} ${tabEntry.iconClass}`} aria-hidden="true" />
                ) : null}
                <span>{tabEntry.label}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>

      <div className={`activity-tabs-panel-content border border-top-0 rounded-bottom ${panelPaddingClass}`}>
        {activeTab === 'case' && hasCaseTab ? (
          <>
            <CaseDocumentViewer caseDocument={caseDocument} caseDocumentUrl={caseDocumentUrl} t={t} />
            <CaseMaterial videos={caseDocument?.videos} documents={caseDocument?.documents} t={t} />
          </>
        ) : null}

        {/* A phase renders its items by type (#1377): no branch on the
            design's type. */}
        {activeTab !== 'case' && activePhase ? (
          <PhaseView
            phase={activePhase}
            draftByItemInstanceId={draftsByPhaseId?.[activePhaseId] ?? {}}
            onItemDraftChange={(itemInstanceId, partialUpdate) => onItemDraftChange?.(activePhaseId, itemInstanceId, partialUpdate)}
            autoSendOutcomeByItemInstanceId={autoSendOutcomesByPhaseId?.[activePhaseId] ?? {}}
            isReadOnly={isSessionFinished}
            isActivePhase={isActivePhase}
            onSubmitPhaseResponse={onSubmitPhaseResponse}
            isExternalResponseProcessing={Boolean(externalResponseProcessingByPhaseId?.[activePhaseId])}
            chatRefreshToken={chatRefreshTokenByRoomId?.[activePhase.chatRoomId] ?? 0}
            chatSocket={chatSocket}
            userId={userId}
            contentRevision={contentRevision}
            t={t}
          />
        ) : null}

        {activeTab !== 'case' && !activePhase ? (
          <p className="mb-0 text-secondary">{t('sessionDetail.phaseTabPlaceholder')}</p>
        ) : null}

        {activeTab !== 'case' && activePhase ? (
          <ExternalServiceResultPanel
            results={externalResultsByPhaseId?.[activePhaseId] ?? []}
            expandedKeys={expandedExternalResultKeys}
            onToggle={onToggleExternalResult}
            locale={locale}
            t={t}
          />
        ) : null}
      </div>
    </section>
  );
}
