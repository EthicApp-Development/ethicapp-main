import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { embeddedVideoStatus } from '@ethicapp/teacher-helpers/case-video-embeds.js';
import RichTextEditor from '@ethicapp/shared/rich-text-editor/RichTextEditor.jsx';
import CaseVideoPickerDialog from './CaseVideoPickerDialog.jsx';
import { useCaseVideos } from './caseVideos.js';
import './design-rich-text.scss';

/**
 * The design editor's rich text field (epic #1505): the shared
 * RichTextEditor (#1550) with what the design adds to it, the case's videos
 * (#787, #1557). The phase instructions (sub-issue 09) and the question
 * texts (sub-issue 10) both use it.
 *
 * The case is `state.columns.case` (caseVideos.js): while it has videos and
 * the editor is not read-only, the toolbar offers "Insert a case video",
 * which opens CaseVideoPickerDialog; the video cards show each video's
 * duration, and warn about a video the case does not hold or YouTube reports
 * unavailable (`embeddedVideoStatus`), as the AngularJS rich-text-editor
 * component does.
 *
 * Props: `store` and `state` (the editor's), then RichTextEditor's own:
 * `ref`, `text`, `contentType`, `onChange({ text, contentType })`, `label`,
 * `labelledBy`, `describedBy`, `placeholder`, `invalid`, `className`.
 */
export default function DesignRichTextEditor({ store, state, ...editorProps }) {
  const videos = useCaseVideos(store, state?.columns?.case ?? null);
  const [picking, setPicking] = useState(false);
  // The pending pickVideo() promise's resolve.
  const resolveRef = useRef(null);

  const settle = useCallback((choice) => {
    const resolve = resolveRef.current;
    resolveRef.current = null;
    setPicking(false);
    resolve?.(choice);
  }, []);

  const pickVideo = useCallback(() => new Promise((resolve) => {
    resolveRef.current?.(null);
    resolveRef.current = resolve;
    setPicking(true);
  }), []);

  // A field that unmounts with the dialog open inserts nothing.
  useEffect(() => () => resolveRef.current?.(null), []);

  // A new function redraws the video cards, so it changes with the videos only.
  const videoStatus = useMemo(() => (videoId) => embeddedVideoStatus(videos, videoId), [videos]);
  const offersVideos = Array.isArray(videos) && videos.length > 0 && state?.readOnly !== true;

  return (
    <>
      <RichTextEditor
        {...editorProps}
        pickVideo={offersVideos ? pickVideo : undefined}
        videoStatus={videoStatus}
      />
      {picking && (
        <CaseVideoPickerDialog
          videos={videos ?? []}
          onChoose={(choice) => settle(choice)}
          onCancel={() => settle(null)}
        />
      )}
    </>
  );
}
