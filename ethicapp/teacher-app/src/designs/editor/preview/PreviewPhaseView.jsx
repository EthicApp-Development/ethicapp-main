import { useEffect, useMemo, useRef, useState } from 'react';
import PhaseInstructions from '@ethicapp/shared/participant-items/PhaseInstructions.jsx';
import SemanticDifferentialItemForm from '@ethicapp/shared/participant-items/SemanticDifferentialItemForm.jsx';
import UnavailableItemView from '@ethicapp/shared/participant-items/UnavailableItemView.jsx';
import { ITEM_RENDERERS, phaseItemViews } from '@ethicapp/shared/participant-items/itemRenderers.js';
import { useTranslation } from '../../../i18n/useTranslation.js';
import PreviewChat from './PreviewChat.jsx';
import { samplePreviousResponses } from './previewSamples.js';

const NO_ANSWER = Object.freeze({ value: null, justification: '' });

// The semantic differential as the student app's view shows it, with the
// preview's draft and "Enviar respuesta" off: the scale and the
// justification can be tried, its word count against the minimum included.
function PreviewSemanticDifferential({ item, answer, onAnswerChange, readOnly, previousResponses, chatAction, t }) {
  return (
    <SemanticDifferentialItemForm
      item={item}
      answer={answer ?? NO_ANSWER}
      onAnswerChange={onAnswerChange}
      onSubmit={() => {}}
      readOnly={readOnly}
      submitDisabled
      previousResponses={previousResponses}
      chatAction={chatAction}
      t={t}
    />
  );
}

// The preview's component of each renderer id of the shared registry
// (itemRenderers.js), as the student app's PhaseView.jsx maps them to its
// own views. An item without a renderer gets UnavailableItemView, as there.
const PREVIEW_RENDERERS = {
  [ITEM_RENDERERS.semanticDifferential]: PreviewSemanticDifferential
};

/**
 * A phase in the participant preview (#1560), as the student app's
 * PhaseView.jsx draws it: the instructions, the items in order through the
 * shared participant views, the group's previous responses and, in a team
 * phase with chat, "Abrir chat" on the first item. A phase before the
 * current one is shown as the student app shows it once it is over: read
 * only, with a notice.
 *
 * The selected question (`selectedItemKey`) is marked and scrolled into
 * view.
 */
export default function PreviewPhaseView({
  phases,
  phase,
  designPhase,
  group,
  isCurrent,
  drafts,
  onDraftChange,
  selectedItemKey
}) {
  const { t } = useTranslation();
  const [chatOpen, setChatOpen] = useState(false);
  const itemRefs = useRef(new Map());
  const itemViews = useMemo(() => phaseItemViews(phase), [phase]);
  const previousResponses = useMemo(() => (
    phase.features.previousResponses.length > 0
      ? {
        enabled: true,
        loading: false,
        error: '',
        data: samplePreviousResponses(phases, phase, group, t),
        useAnonymousLabels: phase.features.anonymity === true
      }
      : null
  ), [group, phase, phases, t]);
  // A team phase with chat has the group's room; an individual phase has no
  // group, so no room, whatever its chat setting (the server's rule).
  const canOpenChat = phase.features.mode === 'team' && phase.features.chat === true;

  useEffect(() => {
    const node = selectedItemKey ? itemRefs.current.get(selectedItemKey) : null;
    if (node && typeof node.scrollIntoView === 'function') {
      node.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  }, [selectedItemKey, phase]);

  const chatButton = canOpenChat ? (
    <button type="button" className="btn btn-danger btn-sm" onClick={() => setChatOpen(true)}>
      <span className="d-inline-flex align-items-center gap-2">
        <i className="fa-solid fa-cloud" aria-hidden="true" />
        <span>{t('design_editor_preview_open_chat')}</span>
      </span>
    </button>
  ) : null;

  return (
    <div className="d-flex flex-column gap-3">
      {!isCurrent ? (
        <div className="alert alert-info py-2 mb-0" role="status">
          {t('design_editor_preview_phase_over')}
        </div>
      ) : null}

      <PhaseInstructions phase={phase} t={t} />

      {itemViews.map(({ item, itemInstanceId, renderer, first }) => {
        const Renderer = renderer ? PREVIEW_RENDERERS[renderer] ?? null : null;
        const chatAction = first ? chatButton : null;
        const selected = item.itemKey === selectedItemKey;

        return (
          <div
            key={itemInstanceId}
            ref={(node) => {
              if (node) {
                itemRefs.current.set(item.itemKey, node);
              } else {
                itemRefs.current.delete(item.itemKey);
              }
            }}
            className={`design-preview-item${selected ? ' is-selected' : ''}`}
            data-item-key={item.itemKey}
            aria-current={selected ? 'true' : undefined}
          >
            {Renderer ? (
              <Renderer
                item={item}
                answer={drafts[itemInstanceId]}
                onAnswerChange={(change) => onDraftChange(itemInstanceId, change)}
                readOnly={!isCurrent}
                previousResponses={previousResponses}
                chatAction={chatAction}
                t={t}
              />
            ) : (
              <UnavailableItemView chatAction={chatAction} t={t} />
            )}
          </div>
        );
      })}

      {itemViews.length === 0 && chatButton ? (
        <div className="d-flex justify-content-end">{chatButton}</div>
      ) : null}

      {chatOpen && canOpenChat ? (
        <PreviewChat designPhase={designPhase} group={group} onClose={() => setChatOpen(false)} />
      ) : null}
    </div>
  );
}
