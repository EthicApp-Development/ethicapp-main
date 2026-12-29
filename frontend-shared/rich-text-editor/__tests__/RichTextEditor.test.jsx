import { createRef } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import fixtures from '../../../canonical-schemas/rich-text/fixtures.json';
import { I18nContext } from '../../i18n/i18nContext.js';
import RichTextEditor from '../RichTextEditor.jsx';
import { richTextSchema as schema } from '../richTextEditorSchema.js';
import { docFromText, markdownFromDoc, videoMarkdown } from '../richTextMarkdown.js';

// A component test of shared code, run by the teacher app's Vitest suite
// (#1550). The schema, commands and Markdown conversion it shares with the
// AngularJS editor have their own Node tests beside this file, which the
// AngularJS frontend's suite runs.

const MARKDOWN = 'text/markdown';
const VIDEO_ID = 'M7lc1UVf-VE';
const VIDEO_URL = `https://www.youtube.com/watch?v=${VIDEO_ID}`;
const { cases } = fixtures;

// prosemirror-keymap reads "Mod" as Cmd where navigator.platform is Apple's.
const MOD = /Mac|iP(hone|[oa]d)/u.test(globalThis.navigator?.platform ?? '') ? { metaKey: true } : { ctrlKey: true };

const TEXTS = {
  rich_text_toolbar_label: 'Text formatting',
  rich_text_bold: 'Bold',
  rich_text_italic: 'Italic',
  rich_text_bullet_list: 'Bulleted list',
  rich_text_numbered_list: 'Numbered list',
  rich_text_clear_formatting: 'Clear formatting',
  rich_text_editor_video_insert: 'Insert a case video',
  rich_text_editor_video_card_label: 'Case video',
  rich_text_editor_video_title_label: 'Video title',
  rich_text_editor_video_remove: 'Remove video',
  rich_text_editor_video_not_in_case: 'Not one of the case\'s videos.',
  case_videos_source_youtube: 'YouTube',
  case_videos_duration: 'Duration'
};
const t = (key) => TEXTS[key] ?? key;

function renderEditor(props = {}) {
  const onChange = vi.fn();
  const ref = createRef();
  const utils = render(
    <I18nContext.Provider value={{ locale: 'en_US', t }}>
      <RichTextEditor ref={ref} label="Question" placeholder="Write the question" onChange={onChange} {...props} />
    </I18nContext.Provider>
  );
  return { ...utils, onChange, ref, textbox: screen.getByRole('textbox', { name: 'Question' }) };
}

function lastChange(onChange) {
  return onChange.mock.calls.at(-1)?.[0];
}

function selectAll(textbox) {
  fireEvent.keyDown(textbox, { key: 'a', ...MOD });
}

// What the AngularJS editor saves for `text` once a video is inserted at its
// end: the same helpers, with the video's paragraph after the text.
function savedWithVideoAtEnd(text, contentType) {
  const saved = markdownFromDoc(docFromText(schema, text, contentType));
  const video = videoMarkdown(VIDEO_ID, 'Intro');
  return saved ? `${saved}\n\n${video}` : video;
}

describe('RichTextEditor', () => {
  it('draws a labelled toolbar and a labelled multiline textbox with its placeholder', () => {
    const { textbox } = renderEditor();

    expect(screen.getByRole('toolbar', { name: 'Text formatting' })).toBeInTheDocument();
    for (const name of ['Bold', 'Italic', 'Bulleted list', 'Numbered list']) {
      expect(screen.getByRole('button', { name })).toHaveAttribute('aria-pressed', 'false');
    }
    expect(screen.getByRole('button', { name: 'Clear formatting' })).not.toHaveAttribute('aria-pressed');
    expect(screen.getByRole('button', { name: 'Bold' }).title).toMatch(/^Bold \((⌘|Ctrl\+)B\)$/u);
    expect(textbox).toHaveAttribute('aria-multiline', 'true');
    expect(textbox).toHaveAttribute('data-placeholder', 'Write the question');
    expect(textbox).toHaveClass('form-control', 'rich-text-editor-content', 'is-empty');
    expect(screen.queryByRole('button', { name: 'Insert a case video' })).toBeNull();
  });

  it('writes bold, italic and cleared text as the AngularJS editor does', () => {
    const { textbox, onChange } = renderEditor({ text: 'Hola', contentType: MARKDOWN });

    selectAll(textbox);
    fireEvent.click(screen.getByRole('button', { name: 'Bold' }));
    expect(lastChange(onChange)).toEqual({ text: '**Hola**', contentType: MARKDOWN });
    expect(screen.getByRole('button', { name: 'Bold' })).toHaveAttribute('aria-pressed', 'true');

    fireEvent.keyDown(textbox, { key: 'i', ...MOD });
    expect(lastChange(onChange).text).toBe('*__Hola__*');
    expect(screen.getByRole('button', { name: 'Italic' })).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(screen.getByRole('button', { name: 'Clear formatting' }));
    expect(lastChange(onChange).text).toBe('Hola');
    fireEvent.keyDown(textbox, { key: 'z', ...MOD });
    expect(lastChange(onChange).text).toBe('*__Hola__*');
  });

  it('wraps the text in lists, switches their kind and lifts it out', () => {
    const { textbox, onChange } = renderEditor({ text: 'Uno\n\nDos', contentType: MARKDOWN });

    selectAll(textbox);
    fireEvent.click(screen.getByRole('button', { name: 'Bulleted list' }));
    expect(lastChange(onChange).text).toBe('- Uno\n- Dos');
    expect(screen.getByRole('button', { name: 'Bulleted list' })).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(screen.getByRole('button', { name: 'Numbered list' }));
    expect(lastChange(onChange).text).toBe('1. Uno\n2. Dos');

    fireEvent.click(screen.getByRole('button', { name: 'Numbered list' }));
    expect(lastChange(onChange).text).toBe('Uno\n\nDos');
  });

  it('loads links as their text and saves them so, as the AngularJS editor does', () => {
    const { textbox, onChange } = renderEditor({
      text: 'Lee [el **caso**](https://example.org/caso) antes.',
      contentType: MARKDOWN
    });

    selectAll(textbox);
    fireEvent.click(screen.getByRole('button', { name: 'Italic' }));
    expect(lastChange(onChange).text).toBe('*Lee el __caso__ antes.*');
  });

  it.each(cases.map((fixture) => [fixture.name, fixture]))(
    'saves the shared fixture "%s" with a video inserted as the AngularJS editor does',
    async (_name, fixture) => {
      const pickVideo = vi.fn(async () => ({ videoId: VIDEO_ID, title: 'Intro' }));
      const { onChange } = renderEditor({ text: fixture.input, contentType: fixture.contentType, pickVideo });

      // Never focused: the video goes at the end.
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Insert a case video' }));
      });
      expect(lastChange(onChange)).toEqual({
        text: savedWithVideoAtEnd(fixture.input, fixture.contentType),
        contentType: MARKDOWN
      });
    }
  );

  it('inserts a picked video at the cursor once the text has been focused', async () => {
    const pickVideo = vi.fn(async () => ({ videoId: VIDEO_ID, title: 'Intro' }));
    const { onChange, ref } = renderEditor({ text: 'Uno', contentType: MARKDOWN, pickVideo });

    // The cursor starts at the beginning of the text.
    act(() => ref.current.focus({ preventScroll: true }));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Insert a case video' }));
    });
    expect(lastChange(onChange).text).toBe(`[Intro](${VIDEO_URL})\n\nUno`);
  });

  it('draws video cards with the status the app gives, and inserts nothing when the picker is dismissed', async () => {
    const pickVideo = vi.fn(async () => null);
    const videoStatus = vi.fn(() => ({ duration: '3:05', warningKey: 'rich_text_editor_video_not_in_case' }));
    const { onChange } = renderEditor({ text: `Uno\n\n[Intro](${VIDEO_URL})`, contentType: MARKDOWN, pickVideo, videoStatus });

    const card = screen.getByRole('group', { name: 'Case video: Intro' });
    expect(card).toHaveClass('has-warning');
    expect(card).toHaveTextContent('Duration: 3:05');
    expect(card).toHaveTextContent('Not one of the case\'s videos.');
    expect(screen.getByRole('textbox', { name: 'Video title' })).toHaveClass('form-control-sm');
    expect(videoStatus).toHaveBeenCalledWith(VIDEO_ID);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Insert a case video' }));
    });
    expect(pickVideo).toHaveBeenCalledTimes(1);
    expect(onChange).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Remove video: Intro' }));
    expect(lastChange(onChange).text).toBe('Uno');
  });

  it('reloads for text from outside, and not for the text it reported', () => {
    const { textbox, onChange, rerender } = renderEditor({ text: 'Hola', contentType: MARKDOWN });
    const renderWith = (props) => rerender(
      <I18nContext.Provider value={{ locale: 'en_US', t }}>
        <RichTextEditor label="Question" onChange={onChange} {...props} />
      </I18nContext.Provider>
    );

    selectAll(textbox);
    fireEvent.click(screen.getByRole('button', { name: 'Bold' }));
    renderWith({ text: '**Hola**', contentType: MARKDOWN });
    // Still the same document: undo goes back to before the bold.
    fireEvent.keyDown(textbox, { key: 'z', ...MOD });
    expect(lastChange(onChange).text).toBe('Hola');

    renderWith({ text: 'Otro *texto*', contentType: MARKDOWN });
    expect(textbox).toHaveTextContent('Otro texto');
    expect(textbox.querySelector('em')).toHaveTextContent('texto');
    const calls = onChange.mock.calls.length;
    // A fresh history: nothing to undo.
    fireEvent.keyDown(textbox, { key: 'z', ...MOD });
    expect(onChange.mock.calls.length).toBe(calls);
  });

  it('marks the field invalid, labels it by other elements, and focuses it through its ref', () => {
    const { textbox, ref, container } = renderEditor({ invalid: true, labelledBy: 'label-id', describedBy: 'help-id' });

    expect(container.firstChild).toHaveClass('rich-text-editor', 'rich-text-editor-invalid');
    expect(textbox).toHaveAttribute('aria-invalid', 'true');
    expect(textbox).toHaveAttribute('aria-labelledby', 'label-id');
    expect(textbox).toHaveAttribute('aria-describedby', 'help-id');

    act(() => ref.current.focus());
    expect(document.activeElement).toBe(textbox);
  });
});
