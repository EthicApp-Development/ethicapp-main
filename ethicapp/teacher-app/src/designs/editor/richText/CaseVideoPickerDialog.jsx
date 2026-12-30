import { useState } from 'react';
import { caseVideoChoices } from '@ethicapp/teacher-helpers/case-video-embeds.js';
import ModalDialog from '../../../dashboard/corrections/ModalDialog.jsx';
import { useTranslation } from '../../../i18n/useTranslation.js';

/**
 * "Insert a case video" (#1557, epic #1505), the port of the AngularJS
 * dialog (services/case-video-picker.service.js,
 * case-video-picker-modal.template.html, #787): the case's videos with their
 * title, duration, channel, description and availability, from
 * `caseVideoChoices`. A video YouTube reports as private, not embeddable or
 * removed cannot be chosen; one without metadata can, with a notice.
 *
 * `onChoose({ videoId, title })` with the video chosen; `onCancel()` for
 * Cancel, the close button and Escape.
 */
export default function CaseVideoPickerDialog({ videos, onChoose, onCancel }) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(() => new Set());
  const choices = caseVideoChoices(videos);
  const toggle = (videoId) => setExpanded((current) => {
    const next = new Set(current);
    if (next.has(videoId)) {
      next.delete(videoId);
    } else {
      next.add(videoId);
    }
    return next;
  });

  return (
    <ModalDialog
      title={t('rich_text_editor_video_dialog_title')}
      onCancel={onCancel}
      className="design-editor-dialog case-video-picker"
      footer={<button type="button" className="btn btn-outline-secondary" onClick={onCancel}>{t('cancel')}</button>}
    >
      <p className="form-text mt-0">{t('rich_text_editor_video_dialog_help')}</p>
      <ul className="list-unstyled case-video-picker-list mb-0">
        {choices.map((choice) => {
          const noticeId = `case-video-picker-notice-${choice.videoId}`;
          const descriptionId = `case-video-picker-description-${choice.videoId}`;
          const collapsed = choice.longDescription && !expanded.has(choice.videoId);
          return (
            <li
              key={choice.videoId}
              className={`case-video-picker-entry${choice.selectable ? '' : ' is-unavailable'}`}
              data-video-id={choice.videoId}
            >
              <div className="case-video-picker-body">
                <strong className="d-block">{choice.title}</strong>
                <div className="text-body-secondary small case-video-picker-meta">
                  <span className="badge text-bg-secondary">{t('case_videos_source_youtube')}</span>
                  {choice.duration && <span>{`${t('case_videos_duration')}: ${choice.duration}`}</span>}
                  {choice.channelTitle && <span>{`${t('case_videos_channel')}: ${choice.channelTitle}`}</span>}
                  {choice.hasMetadata && !choice.noticeKey && <span>{t('rich_text_editor_video_available')}</span>}
                </div>
                {choice.noticeKey && (
                  <p id={noticeId} className="text-warning-emphasis small mb-1">
                    <i className="fa-solid fa-triangle-exclamation me-1" aria-hidden="true" />
                    {t(choice.noticeKey)}
                    {!choice.selectable && ` ${t('rich_text_editor_video_not_selectable')}`}
                  </p>
                )}
                {choice.description && (
                  <p id={descriptionId} className={`small mb-1 case-video-picker-description${collapsed ? ' is-collapsed' : ''}`}>
                    {choice.description}
                  </p>
                )}
                {choice.description && choice.longDescription && (
                  <button
                    type="button"
                    className="btn btn-link btn-sm p-0"
                    aria-controls={descriptionId}
                    aria-expanded={collapsed ? 'false' : 'true'}
                    onClick={() => toggle(choice.videoId)}
                  >
                    {t(collapsed ? 'case_videos_show_more' : 'case_videos_show_less')}
                  </button>
                )}
              </div>
              <button
                type="button"
                className="btn btn-outline-primary btn-sm"
                disabled={!choice.selectable}
                aria-label={`${t('rich_text_editor_video_choose')}: ${choice.title}`}
                aria-describedby={choice.noticeKey ? noticeId : undefined}
                onClick={() => onChoose({ videoId: choice.videoId, title: choice.title })}
              >
                <i className="fa-solid fa-plus me-1" aria-hidden="true" />
                {t('rich_text_editor_video_choose')}
              </button>
            </li>
          );
        })}
      </ul>
    </ModalDialog>
  );
}
