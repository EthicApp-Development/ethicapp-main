import { useEffect, useMemo, useRef } from 'react';
import ChatMessageList from '@ethicapp/shared/participant-phase/ChatMessageList.jsx';
import { participantsByUserIdOf } from '@ethicapp/shared/participant-phase/chatMessageView.js';
import { useTranslation } from '../../../i18n/useTranslation.js';
import { PREVIEW_USER_ID, sampleChatMessages } from './previewSamples.js';

/**
 * The group's chat in the participant preview (#1560): what the student
 * app's PhaseChatOverlay shows at the bottom of the screen, here at the
 * bottom of the preview's screen. The messages are samples, drawn by the
 * shared ChatMessageList with the members as the phase's anonymity names
 * them, and say where the phase's AI agent would intervene; nothing is
 * loaded or sent, and the composer is off.
 */
export default function PreviewChat({ designPhase, group, onClose }) {
  const { t } = useTranslation();
  const closeRef = useRef(null);
  const messages = useMemo(() => sampleChatMessages(designPhase, group, t), [designPhase, group, t]);
  const participantsByUserId = useMemo(() => participantsByUserIdOf(group), [group]);

  useEffect(() => {
    closeRef.current?.focus();
  }, []);

  return (
    <section
      className="design-preview-chat bg-white border-top shadow-lg"
      aria-label={t('design_editor_preview_chat_title')}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.stopPropagation();
          onClose();
        }
      }}
    >
      <div className="d-flex justify-content-between align-items-center border-bottom px-3 py-2">
        <h4 className="h6 mb-0">{t('design_editor_preview_chat_title')}</h4>
        <button ref={closeRef} type="button" className="btn btn-outline-secondary btn-sm" onClick={onClose}>
          {t('design_editor_close')}
        </button>
      </div>
      <div className="design-preview-chat-messages px-3 py-2">
        <ChatMessageList
          messages={messages}
          participantsByUserId={participantsByUserId}
          isAnonymous={designPhase?.anonymous === true}
          userId={PREVIEW_USER_ID}
          readOnly
          t={t}
        />
      </div>
      <div className="border-top p-2">
        <div className="d-flex gap-2">
          <input
            className="form-control"
            disabled
            aria-label={t('design_editor_preview_chat_composer')}
            placeholder={t('design_editor_preview_chat_composer')}
          />
          <button type="button" className="btn btn-danger" disabled>{t('design_editor_preview_chat_send')}</button>
        </div>
      </div>
    </section>
  );
}
