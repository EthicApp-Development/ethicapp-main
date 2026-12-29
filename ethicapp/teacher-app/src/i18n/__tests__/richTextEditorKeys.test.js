import { describe, expect, it } from 'vitest';
import editorSource from '@ethicapp/shared/rich-text-editor/RichTextEditor.jsx?raw';
import { TOOLBAR_GROUPS } from '@ethicapp/shared/rich-text-editor/richTextEditorState.js';
import videoCardSource from '@ethicapp/shared/rich-text-editor/richTextEditorVideo.js?raw';
import { TEACHER_SOURCE_CATALOGS } from '../catalogs.js';
import { keysMissingFrom, staticTranslationKeys } from './translationKeys.js';

// The shared rich text editor (#1550) reads its texts with the teacher
// catalogs' keys, which the AngularJS editor uses too: its toolbar labels,
// the literal keys it passes to `t`, and those the video card passes to
// `translate`.
const CARD_KEY = /translate\(\s*'([^']+)'\s*\)/g;
const editorKeys = [
  ...TOOLBAR_GROUPS.flat().map((button) => button.label),
  ...staticTranslationKeys([editorSource]),
  ...[...videoCardSource.matchAll(CARD_KEY)].map((match) => match[1])
];

describe('the rich text editor\'s keys', () => {
  it('are found', () => {
    expect(editorKeys).toEqual(expect.arrayContaining([
      'rich_text_bold', 'rich_text_toolbar_label', 'rich_text_editor_video_insert', 'rich_text_editor_video_remove'
    ]));
  });

  it.each(['en_US', 'es_CL'])('all have a text in the teacher catalog of %s', (locale) => {
    expect(keysMissingFrom(editorKeys, TEACHER_SOURCE_CATALOGS[locale])).toEqual([]);
  });
});
