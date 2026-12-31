import { useState } from 'react';
import {
  MAX_CASE_VIDEOS,
  addCaseVideo,
  caseVideoFromPreview,
  caseVideoWarningKey,
  checkCaseVideoId,
  checkCaseVideoUrl,
  formatVideoDuration,
  isLongVideoDescription,
  moveCaseVideo,
  previewErrorMessageKey,
  removeCaseVideo
} from '@ethicapp/teacher-helpers/case-videos-form.js';
import { useTranslation } from '../../../i18n/useTranslation.js';
import { helperErrorOf } from '../caseForm.js';
import EditorSection from './EditorSection.jsx';
import MaterialListEditor from './MaterialListEditor.jsx';

const KEYS = Object.freeze({
  list: 'case_videos_list_label',
  empty: 'case_videos_empty',
  none: 'case_editor_videos_none',
  moveUp: 'case_videos_move_up',
  moveDown: 'case_videos_move_down',
  remove: 'case_videos_remove',
  urlLabel: 'case_videos_url_label',
  urlHelp: 'case_videos_url_help',
  add: 'case_videos_add',
  previewing: 'case_videos_previewing',
  limitReached: 'case_videos_limit_reached',
  previewHeading: 'case_videos_preview_heading',
  addToCase: 'case_videos_add_to_case',
  discard: 'case_videos_discard',
  notConfigured: 'case_videos_not_configured',
  supportError: 'case_videos_support_error',
  previewReady: 'case_videos_preview_ready_announcement',
  added: 'case_videos_added_announcement',
  removed: 'case_videos_removed_announcement',
  moved: 'case_videos_moved_announcement'
});

function videoKey(video) {
  return video.youtubeVideoId;
}

function videoTitle(video) {
  return video?.metadata?.title || video?.youtubeVideoId || '';
}

function VideoMeta({ video }) {
  const { t } = useTranslation();
  const duration = formatVideoDuration(video.metadata?.durationSeconds);
  return (
    <div className="case-editor-material-meta">
      <span className="badge rounded-pill text-bg-light border">{t('case_videos_source_youtube')}</span>
      {duration && <span>{`${t('case_videos_duration')}: ${duration}`}</span>}
      {video.metadata?.channelTitle && <span>{`${t('case_videos_channel')}: ${video.metadata.channelTitle}`}</span>}
    </div>
  );
}

function VideoPreview({ video, titleId }) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  const description = video.metadata?.description;
  const long = isLongVideoDescription(description);
  const descriptionId = `${titleId}-description`;
  return (
    <>
      <h3 id={titleId} className="case-editor-material-name h6">{videoTitle(video)}</h3>
      <VideoMeta video={video} />
      {description && (
        <p id={descriptionId} className={`case-editor-video-description${long && !expanded ? ' is-collapsed' : ''}`}>
          {description}
        </p>
      )}
      {description && long && (
        <button
          type="button"
          className="btn btn-link btn-sm p-0"
          aria-controls={descriptionId}
          aria-expanded={expanded ? 'true' : 'false'}
          onClick={() => setExpanded((value) => !value)}
        >
          {t(expanded ? 'case_videos_show_less' : 'case_videos_show_more')}
        </button>
      )}
    </>
  );
}

/**
 * "Videos" (#1607; frames C and E): the case's YouTube videos, in their
 * order, up to 50, added through their preview (POST /cases/videos/preview).
 * Each shows its title, source, duration and channel, YouTube's warnings and
 * what a refused save said about it (`videoFieldErrors`). Videos already in
 * the case can be moved and removed even without YouTube support.
 *
 * Props: `{ value, onChange(updater), locked, support, previewVideo(url) }`:
 * `previewVideo` is casesApi.previewVideo.
 */
export default function VideosSection({ value, onChange, locked = false, support, previewVideo }) {
  const { t } = useTranslation();
  const videos = value.videos;

  const renderItem = (video) => {
    const warningKey = caseVideoWarningKey(video);
    const errorKey = value.videoFieldErrors?.[video.youtubeVideoId];
    return (
      <>
        <strong className="case-editor-material-name">{videoTitle(video)}</strong>
        <VideoMeta video={video} />
        {warningKey && (
          <p className="case-editor-material-notice text-warning-emphasis">
            <i className="fa-solid fa-triangle-exclamation me-1" aria-hidden="true" />
            {t(warningKey)}
          </p>
        )}
        {errorKey && (
          <p className="case-editor-material-notice text-danger">
            <i className="fa-solid fa-circle-exclamation me-1" aria-hidden="true" />
            {t(errorKey)}
          </p>
        )}
      </>
    );
  };

  return (
    <EditorSection
      sectionId="videos"
      titleKey="case_videos_section"
      locked={locked}
      aside={!locked && (
        <span className="case-editor-section-count">
          {t('case_editor_material_count', { count: videos.length, max: MAX_CASE_VIDEOS })}
        </span>
      )}
    >
      <MaterialListEditor
        idPrefix="caseVideo"
        keys={KEYS}
        items={videos}
        onChange={(next, { removed }) => onChange((form) => {
          const videoFieldErrors = { ...form.videoFieldErrors };
          if (removed) {
            delete videoFieldErrors[removed.youtubeVideoId];
          }
          return { ...form, videos: next, videoFieldErrors };
        })}
        itemKey={videoKey}
        controlKey={videoKey}
        itemName={videoTitle}
        max={MAX_CASE_VIDEOS}
        support={support}
        locked={locked}
        placeholder="https://www.youtube.com/watch?v=..."
        checkUrl={checkCaseVideoUrl}
        checkItem={(list, video) => checkCaseVideoId(list, video.youtubeVideoId)}
        addItem={addCaseVideo}
        moveItem={moveCaseVideo}
        removeItem={removeCaseVideo}
        requestPreview={async (url) => caseVideoFromPreview(await previewVideo(url))}
        previewErrorKey={(error) => previewErrorMessageKey(helperErrorOf(error))}
        renderItem={renderItem}
        renderPreview={(video, titleId) => <VideoPreview key={video.youtubeVideoId} video={video} titleId={titleId} />}
      />
    </EditorSection>
  );
}
