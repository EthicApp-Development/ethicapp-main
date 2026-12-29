import { useEffect, useMemo, useState } from 'react';
import PhaseInstructions from '@ethicapp/shared/participant-items/PhaseInstructions.jsx';
import UnavailableItemView from '@ethicapp/shared/participant-items/UnavailableItemView.jsx';
import { ITEM_RENDERERS, phaseItemViews } from '@ethicapp/shared/participant-items/itemRenderers.js';
import { savedResponsesByItemInstanceId } from '@ethicapp/shared/participant-items/phaseItems.js';
import { legacyUserApi } from '../../../api/studentApi.js';
import PhaseChatOverlay from './PhaseChatOverlay.jsx';
import SemanticDifferentialItemView from './SemanticDifferentialItemView.jsx';
import { isPhaseAnonymous } from '../../../utils/phaseAnonymity.js';
import { unsentDrafts } from '../../../utils/phaseDrafts.js';

// The component of each renderer id of itemRenderers.js
// (frontend-shared/participant-items/), which holds the registry of item
// types. An item without a renderer gets UnavailableItemView.
const ITEM_RENDERER_COMPONENTS = {
  [ITEM_RENDERERS.semanticDifferential]: SemanticDifferentialItemView
};

function positiveId(value) {
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

/**
 * A phase of the activity (#1377, epic #1364): its instructions, its items
 * in order, each through the renderer of its type (itemRenderers.js), and
 * the group's chat in the phase's room (`chatRoomId` of the state).
 *
 * Every item renderer receives the same props: the item and its id, the
 * participant's stored response (the latest iteration) and draft, what
 * became of the draft when time ran out, whether the phase still takes
 * answers, and `onSubmitResponse(body)`, which posts `{ itemInstanceId,
 * body }` and resolves to `{ ok, message }`.
 *
 * The group's previous responses are loaded again when `contentRevision`
 * changes: a correction of an earlier phase's items (epic #1414).
 */
export default function PhaseView({
  phase,
  draftByItemInstanceId,
  onItemDraftChange,
  autoSendOutcomeByItemInstanceId,
  isReadOnly,
  isActivePhase,
  onSubmitPhaseResponse,
  isExternalResponseProcessing,
  chatRefreshToken,
  chatSocket,
  userId,
  contentRevision = 0,
  t
}) {
  const itemViews = useMemo(() => phaseItemViews(phase), [phase]);
  const savedResponses = useMemo(() => savedResponsesByItemInstanceId(phase), [phase]);
  const drafts = draftByItemInstanceId ?? {};
  const unsentByItemInstanceId = useMemo(() => Object.fromEntries(
    unsentDrafts(phase, draftByItemInstanceId ?? {}).map((draft) => [draft.itemInstanceId, draft])
  ), [draftByItemInstanceId, phase]);
  const isPhaseOver = isReadOnly || !isActivePhase;
  const [isChatOpen, setIsChatOpen] = useState(false);
  const [chatOverlayHeightPx, setChatOverlayHeightPx] = useState(0);
  const [previousResponsesState, setPreviousResponsesState] = useState({
    loading: false,
    error: '',
    data: null
  });

  const previousPhaseNumbers = useMemo(() => {
    const configuredPreviousResponses = Array.isArray(phase?.features?.previousResponses)
      ? phase.features.previousResponses
      : [];

    return Array.from(new Set(
      configuredPreviousResponses
        .map((phaseNumber) => Number(phaseNumber))
        .filter((phaseNumber) => Number.isInteger(phaseNumber) && phaseNumber > 0)
    )).sort((left, right) => left - right);
  }, [phase]);
  const previousPhaseNumbersKey = previousPhaseNumbers.join(',');

  // The group's chat is its room in the phase (#1373): the state names the
  // open room of the participant's group (#1377).
  const chatRoomId = positiveId(phase?.chatRoomId);
  const canOpenGroupChat = phase?.features?.chat === true && chatRoomId !== null;
  const canPostGroupChat = canOpenGroupChat && isActivePhase && !isReadOnly;

  useEffect(() => {
    const phaseId = Number(phase?.id);
    const normalizedUserId = Number(userId);

    if (previousPhaseNumbersKey.length === 0 || !Number.isInteger(phaseId) || phaseId <= 0 || !Number.isInteger(normalizedUserId) || normalizedUserId <= 0) {
      setPreviousResponsesState({ loading: false, error: '', data: null });
      return;
    }

    let isCancelled = false;
    setPreviousResponsesState((current) => ({
      ...current,
      loading: true,
      error: ''
    }));

    legacyUserApi.get(`/phases/${phaseId}/user_group/${normalizedUserId}/previous_responses`, {
      params: {
        phase_numbers: previousPhaseNumbersKey
      }
    })
      .then(({ data }) => {
        if (isCancelled) {
          return;
        }

        setPreviousResponsesState({
          loading: false,
          error: '',
          data
        });
      })
      .catch(() => {
        if (isCancelled) {
          return;
        }

        setPreviousResponsesState({
          loading: false,
          error: t('sessionDetail.previousResponsesLoadError'),
          data: null
        });
      });

    return () => {
      isCancelled = true;
    };
    // A correction (`contentRevision`, epic #1414) may change an earlier
    // phase's item text shown here.
  }, [contentRevision, phase?.id, previousPhaseNumbersKey, t, userId]);

  useEffect(() => {
    if (!canOpenGroupChat && isChatOpen) {
      setIsChatOpen(false);
      setChatOverlayHeightPx(0);
    }
  }, [canOpenGroupChat, isChatOpen]);

  const previousResponses = {
    enabled: previousPhaseNumbers.length > 0,
    loading: previousResponsesState.loading,
    error: previousResponsesState.error,
    data: previousResponsesState.data,
    useAnonymousLabels: isPhaseAnonymous(phase) || previousResponsesState.data?.phaseAnonymous === true
  };

  const chatButton = canOpenGroupChat ? (
    <button
      type="button"
      className="btn btn-danger btn-sm"
      onClick={() => setIsChatOpen(true)}
    >
      <span className="d-inline-flex align-items-center gap-2">
        <i className="fa-solid fa-cloud" aria-hidden="true" />
        <span>{t('sessionDetail.openChat')}</span>
      </span>
    </button>
  ) : null;

  const submitItemResponse = (itemInstanceId, body) => onSubmitPhaseResponse({
    responseKey: itemInstanceId,
    responsePayload: {
      phaseId: Number(phase?.id),
      itemInstanceId,
      body
    }
  });

  return (
    <div className="d-flex flex-column gap-3">
      {!isActivePhase && !isReadOnly ? (
        <div className="alert alert-info py-2 mb-0" role="status">
          {t('sessionDetail.phaseReadOnlyWhileInactive')}
        </div>
      ) : null}

      <PhaseInstructions phase={phase} t={t} />
      {isExternalResponseProcessing ? (
        <div className="alert alert-info py-2 mb-0 d-inline-flex align-items-center gap-2" role="status" aria-live="polite">
          <span className="spinner-border spinner-border-sm" aria-hidden="true" />
          <span>{t('sessionDetail.externalResponseProcessing')}</span>
        </div>
      ) : null}

      {itemViews.map(({ item, itemInstanceId, renderer, first }) => {
        const ItemRenderer = renderer ? ITEM_RENDERER_COMPONENTS[renderer] ?? null : null;
        const chatAction = first ? chatButton : null;

        if (!ItemRenderer) {
          return <UnavailableItemView key={itemInstanceId} chatAction={chatAction} t={t} />;
        }

        return (
          <ItemRenderer
            key={itemInstanceId}
            item={item}
            itemInstanceId={itemInstanceId}
            savedResponse={savedResponses[itemInstanceId]}
            draft={drafts[itemInstanceId]}
            onDraftChange={(partialUpdate) => onItemDraftChange?.(itemInstanceId, partialUpdate)}
            autoSendOutcome={autoSendOutcomeByItemInstanceId?.[itemInstanceId]}
            unsentDraft={unsentByItemInstanceId[itemInstanceId]}
            phaseOver={isPhaseOver}
            disabled={isPhaseOver}
            externalResponseProcessing={Boolean(isExternalResponseProcessing)}
            onSubmitResponse={(body) => submitItemResponse(itemInstanceId, body)}
            previousResponses={previousResponses}
            chatAction={chatAction}
            t={t}
          />
        );
      })}

      {itemViews.length === 0 && chatButton ? (
        <div className="d-flex justify-content-end">{chatButton}</div>
      ) : null}

      {isChatOpen ? <div aria-hidden="true" style={{ height: `${chatOverlayHeightPx}px` }} /> : null}

      <PhaseChatOverlay
        isOpen={isChatOpen}
        onClose={() => {
          setIsChatOpen(false);
          setChatOverlayHeightPx(0);
        }}
        onHeightChange={setChatOverlayHeightPx}
        phase={phase}
        chatRoomId={chatRoomId}
        userId={userId}
        chatRefreshToken={chatRefreshToken}
        readOnly={!canPostGroupChat}
        chatSocket={chatSocket}
        t={t}
      />
    </div>
  );
}
