import { useCallback, useMemo, useRef, useState } from 'react';
import { caseVideoChoices, embeddedVideoStatus } from '@ethicapp/teacher-helpers/case-video-embeds.js';
import RichText from '@ethicapp/shared/rich-text/RichText.jsx';
import RichTextEditor from '@ethicapp/shared/rich-text-editor/RichTextEditor.jsx';
import { useTranslation } from '../i18n/useTranslation.js';

// A development-only page (#1550): /teacher/dev/rich-text, registered only
// when import.meta.env.DEV, so it is not in the production build. It drives
// the shared rich text editor with a made-up case: three videos, one of them
// removed from YouTube, and a starting text that embeds a video the case does
// not hold, so the card warnings show. The Markdown the editor reports is
// shown below it, with the shared read-only rendering. Its own text is
// English and not translated because it never ships; the editor's texts come
// from the teacher catalogs.

const CASE_VIDEOS = [
  {
    youtubeVideoId: 'M7lc1UVf-VE',
    position: 1,
    metadata: { title: 'YouTube Developers Live', durationSeconds: 1505, channelTitle: 'Google for Developers' }
  },
  {
    youtubeVideoId: 'aqz-KE-bpKQ',
    position: 2,
    metadata: { title: 'Big Buck Bunny', durationSeconds: 635, channelTitle: 'Blender' }
  },
  {
    youtubeVideoId: 'dQw4w9WgXcQ',
    position: 3,
    metadata: { title: 'A removed video', durationSeconds: 212, availability: 'removed' }
  }
];

const STARTING_TEXT = [
  'Read **the case** and answer *in your own words*.',
  '- First point',
  '- Second point',
  '[A video outside the case](https://www.youtube.com/watch?v=jNQXAC9IVRw)'
].join('\n\n');

const OUTSIDE_TEXT = 'A text set from outside the editor, which reloads it.';

function VideoPicker({ onChoose, onCancel }) {
  const { t } = useTranslation();
  const choices = caseVideoChoices(CASE_VIDEOS);

  return (
    <div className="card mt-2" role="dialog" aria-modal="false" aria-labelledby="dev-video-picker-title">
      <div className="card-body">
        <h2 id="dev-video-picker-title" className="h6">Pick a case video</h2>
        <ul className="list-unstyled d-flex flex-column gap-2">
          {choices.map((choice) => (
            <li key={choice.videoId} className="d-flex align-items-center gap-2">
              <button
                type="button"
                className="btn btn-outline-primary btn-sm"
                disabled={!choice.selectable}
                onClick={() => onChoose({ videoId: choice.videoId, title: choice.title })}
              >
                Insert
              </button>
              <span>{choice.title} ({choice.duration})</span>
              {choice.noticeKey && <small className="text-warning-emphasis">{t(choice.noticeKey)}</small>}
            </li>
          ))}
        </ul>
        <button type="button" className="btn btn-outline-secondary btn-sm" onClick={onCancel}>Cancel</button>
      </div>
    </div>
  );
}

export default function RichTextEditorDevPage() {
  const [value, setValue] = useState({ text: STARTING_TEXT, contentType: 'text/markdown' });
  const [invalid, setInvalid] = useState(false);
  const [withVideos, setWithVideos] = useState(true);
  const [picking, setPicking] = useState(null);
  const editorRef = useRef(null);

  const pickVideo = useCallback(() => new Promise((resolve) => {
    setPicking(() => (choice) => {
      setPicking(null);
      resolve(choice);
    });
  }), []);
  const videoStatus = useMemo(() => (
    withVideos ? (videoId) => embeddedVideoStatus(CASE_VIDEOS, videoId) : undefined
  ), [withVideos]);

  return (
    <div className="container-fluid py-3">
      <h1 className="h4">Rich text editor (development)</h1>
      <p className="text-body-secondary">
        Edit the text: <kbd>Mod+B</kbd>, <kbd>Mod+I</kbd>, <kbd>Shift+Enter</kbd> for a line break, <kbd>Tab</kbd> in
        a list. The case has three videos; the starting text embeds a fourth, which warns.
      </p>
      <div className="d-flex flex-wrap gap-2 mb-3">
        <button type="button" className="btn btn-outline-secondary btn-sm" onClick={() => editorRef.current?.focus()}>
          Focus the editor
        </button>
        <button
          type="button"
          className="btn btn-outline-secondary btn-sm"
          onClick={() => setValue({ text: OUTSIDE_TEXT, contentType: 'text/plain' })}
        >
          Set the text from outside
        </button>
        <div className="form-check form-switch">
          <input
            id="dev-rich-text-invalid"
            className="form-check-input"
            type="checkbox"
            checked={invalid}
            onChange={(event) => setInvalid(event.target.checked)}
          />
          <label className="form-check-label" htmlFor="dev-rich-text-invalid">Invalid</label>
        </div>
        <div className="form-check form-switch">
          <input
            id="dev-rich-text-videos"
            className="form-check-input"
            type="checkbox"
            checked={withVideos}
            onChange={(event) => setWithVideos(event.target.checked)}
          />
          <label className="form-check-label" htmlFor="dev-rich-text-videos">Case videos</label>
        </div>
      </div>
      <p id="dev-rich-text-label" className="form-label fw-semibold mb-1">Question text</p>
      <RichTextEditor
        ref={editorRef}
        text={value.text}
        contentType={value.contentType}
        onChange={setValue}
        labelledBy="dev-rich-text-label"
        describedBy="dev-rich-text-help"
        placeholder="Write the question"
        invalid={invalid}
        pickVideo={withVideos ? pickVideo : undefined}
        videoStatus={videoStatus}
      />
      <p id="dev-rich-text-help" className="form-text">
        {invalid ? 'The text is marked invalid.' : 'What participants read.'}
      </p>
      {picking && <VideoPicker onChoose={picking} onCancel={() => picking(null)} />}
      <div className="row mt-3">
        <div className="col-md-6">
          <h2 className="h6">Reported value ({value.contentType})</h2>
          <pre className="border rounded p-2 bg-body-tertiary" data-testid="rich-text-markdown">{value.text}</pre>
        </div>
        <div className="col-md-6">
          <h2 className="h6">Rendered</h2>
          <div className="border rounded p-2">
            <RichText text={value.text} contentType={value.contentType} />
          </div>
        </div>
      </div>
    </div>
  );
}
