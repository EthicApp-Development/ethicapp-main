import { useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { EditorView } from 'prosemirror-view';
import { TEXT_MARKDOWN } from '@ethicapp/common/text-content-types.js';
import { useI18n } from '../i18n/i18nContext.js';
import { markdownFromDoc } from './richTextMarkdown.js';
import {
  EDITOR_COMMANDS, TOOLBAR_GROUPS, contentAttributes, createEditorState, shortcutPrefix, toolbarState,
} from './richTextEditorState.js';
import { VideoCardView, insertVideo } from './richTextEditorVideo.js';
import './richTextEditor.css';

// The video card's Bootstrap 5 classes (VIDEO_CARD_CLASSES has Bootstrap 3's).
const CARD_CLASSES = Object.freeze({
  titleInput:   'form-control form-control-sm',
  meta:         'text-body-secondary',
  sourceLabel:  'badge text-bg-secondary',
  warning:      'text-warning-emphasis',
  removeButton: 'btn btn-outline-secondary btn-sm',
});

const NO_VIDEO_STATUS = () => ({ duration: '', warningKey: null });
const NO_ACTIVE_BUTTONS = Object.freeze({});

/**
 * The rich text editor of teacher-written texts (#767, #1550), on the
 * ProseMirror schema, commands and Markdown conversion that the AngularJS
 * editor uses (rich-text-editor/), so both write the same Markdown for the
 * same edits: bold, italic, bulleted and numbered lists, line breaks
 * (Shift+Enter), clear formatting, and case videos.
 *
 * It loads `text` as `contentType` says, and reports each change as
 * `onChange({ text, contentType: 'text/markdown' })`. The parent stores what
 * it reports and passes it back; a `text` that did not come from the editor
 * reloads it, with a fresh undo history.
 *
 * Case videos (#787): when `pickVideo` is given, the toolbar offers "Insert a
 * case video". It calls `pickVideo()`, where the app asks for one of the
 * case's videos, and inserts what it resolves with, `{ videoId, title }`, at
 * the cursor, or at the end when the text was never focused; null or
 * undefined inserts nothing. Video cards show `videoStatus(videoId)`:
 * `{ duration, warningKey }`, as `embeddedVideoStatus` of the AngularJS
 * helpers (case-video-embeds.js) gives them. A new `videoStatus` function
 * redraws the cards.
 *
 * `ref` receives `{ focus() }`, which focuses the text and scrolls it into
 * view. Texts are read from the I18nContext, with the teacher catalogs' keys.
 * @param {{
 *   ref?: import('react').Ref<{ focus: (options?: { preventScroll?: boolean }) => void }>,
 *   text?: string,
 *   contentType?: string,
 *   onChange?: (change: { text: string, contentType: string }) => void,
 *   label?: string,
 *   labelledBy?: string,
 *   describedBy?: string,
 *   placeholder?: string,
 *   invalid?: boolean,
 *   pickVideo?: () => Promise<{ videoId: string, title?: string } | null | undefined>,
 *   videoStatus?: (videoId: string) => { duration: string, warningKey: string | null },
 *   className?: string
 * }} props
 */
export default function RichTextEditor({
  ref,
  text = '',
  contentType,
  onChange,
  label,
  labelledBy,
  describedBy,
  placeholder,
  invalid = false,
  pickVideo,
  videoStatus = NO_VIDEO_STATUS,
  className = ''
}) {
  const { t } = useI18n();
  const hostRef = useRef(null);
  const viewRef = useRef(null);
  const lastEmittedRef = useRef(text);
  // Whether the teacher has placed the cursor in the current text.
  const hasCursorRef = useRef(false);
  // What the editor's callbacks read, kept current by the effect below.
  const latestRef = useRef(null);
  const [active, setActive] = useState(NO_ACTIVE_BUTTONS);

  const attributeOptions = { label, labelledBy, describedBy, placeholder, invalid };
  const attributeKey = JSON.stringify(attributeOptions);

  useEffect(() => {
    latestRef.current = { onChange, t, videoStatus, attributeOptions };
  });

  const nodeViews = useCallback(() => {
    const context = {
      translate: (key) => latestRef.current.t(key),
      status: (videoId) => latestRef.current.videoStatus(videoId),
      classes: CARD_CLASSES
    };
    return {
      video: (node, view, getPos) => new VideoCardView(node, view, getPos, context)
    };
  }, []);

  // The editor lives as long as the component; text changes update it.
  useEffect(() => {
    const attributes = (state) => contentAttributes(state, latestRef.current?.attributeOptions);
    const view = new EditorView(hostRef.current, {
      state: createEditorState(lastEmittedRef.current, contentType),
      nodeViews: nodeViews(),
      attributes,
      handleDOMEvents: {
        focus() {
          hasCursorRef.current = true;
          return false;
        }
      },
      dispatchTransaction(transaction) {
        const state = view.state.apply(transaction);
        view.updateState(state);
        setActive(toolbarState(state));
        if (!transaction.docChanged) {
          return;
        }
        const markdown = markdownFromDoc(state.doc);
        if (markdown !== lastEmittedRef.current) {
          lastEmittedRef.current = markdown;
          latestRef.current.onChange?.({ text: markdown, contentType: TEXT_MARKDOWN });
        }
      }
    });
    viewRef.current = view;
    setActive(toolbarState(view.state));
    return () => {
      view.destroy();
      viewRef.current = null;
    };
    // The content type is read when the text loads: on mount, and below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nodeViews]);

  // Reload only for text that did not come from this editor.
  useEffect(() => {
    const view = viewRef.current;
    if (!view || text === lastEmittedRef.current) {
      return;
    }
    lastEmittedRef.current = text;
    hasCursorRef.current = false;
    view.updateState(createEditorState(text, contentType));
    setActive(toolbarState(view.state));
  }, [text, contentType]);

  useEffect(() => {
    viewRef.current?.setProps({
      attributes: (state) => contentAttributes(state, latestRef.current.attributeOptions)
    });
  }, [attributeKey]);

  // Card labels and statuses are read when cards are drawn.
  useEffect(() => {
    viewRef.current?.setProps({ nodeViews: nodeViews() });
  }, [nodeViews, t, videoStatus]);

  useImperativeHandle(ref, () => ({
    focus({ preventScroll = false } = {}) {
      const view = viewRef.current;
      if (!view) {
        return;
      }
      view.focus();
      if (!preventScroll) {
        view.dom.scrollIntoView?.({ block: 'center' });
      }
    }
  }), []);

  const run = (name) => {
    const view = viewRef.current;
    if (!view) {
      return;
    }
    EDITOR_COMMANDS[name](view.state, view.dispatch, view);
    view.focus();
  };

  const insertCaseVideo = async () => {
    const atEnd = !hasCursorRef.current;
    let choice;
    try {
      choice = await pickVideo();
    } catch {
      return;
    }
    const view = viewRef.current;
    if (!view || !choice) {
      return;
    }
    insertVideo(choice, { atEnd })(view.state, view.dispatch);
    view.focus();
  };

  // Keeps the text's selection while a toolbar button is pressed.
  const keepSelection = (event) => event.preventDefault();
  const prefix = shortcutPrefix();
  const classes = ['rich-text-editor', invalid ? 'rich-text-editor-invalid' : '', className].filter(Boolean).join(' ');

  return (
    <div className={classes}>
      <div className="btn-toolbar rich-text-editor-toolbar" role="toolbar" aria-label={t('rich_text_toolbar_label')}>
        {TOOLBAR_GROUPS.map((group) => (
          <div className="btn-group" role="group" key={group[0].name}>
            {group.map(({ name, icon, label: labelKey, shortcut, pressable }) => {
              const buttonLabel = t(labelKey);
              return (
                <button
                  key={name}
                  type="button"
                  className={`btn btn-outline-secondary btn-sm${pressable && active[name] ? ' active' : ''}`}
                  title={shortcut ? `${buttonLabel} (${prefix}${shortcut})` : buttonLabel}
                  aria-pressed={pressable ? Boolean(active[name]) : undefined}
                  onMouseDown={keepSelection}
                  onClick={() => run(name)}
                >
                  <i className={`fa-solid ${icon}`} aria-hidden="true" />
                  <span className="visually-hidden">{buttonLabel}</span>
                </button>
              );
            })}
          </div>
        ))}
        {typeof pickVideo === 'function' && (
          <div className="btn-group" role="group">
            <button
              type="button"
              className="btn btn-outline-secondary btn-sm rich-text-editor-insert-video"
              aria-haspopup="dialog"
              onMouseDown={keepSelection}
              onClick={insertCaseVideo}
            >
              <i className="fa-solid fa-film" aria-hidden="true" /> {t('rich_text_editor_video_insert')}
            </button>
          </div>
        )}
      </div>
      <div className="rich-text-editor-host" ref={hostRef} />
    </div>
  );
}
