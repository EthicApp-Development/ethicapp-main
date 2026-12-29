import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { AllSelection, TextSelection } from 'prosemirror-state';

import { markdownFromDoc } from '../richTextMarkdown.js';
import {
  EDITOR_COMMANDS, TOOLBAR_GROUPS, contentAttributes, createEditorState, shortcutPrefix, toolbarState,
} from '../richTextEditorState.js';

// The commands and keyboard shortcuts both editors run (#767, #1550). Run by
// the AngularJS frontend's node:test suite, which has ProseMirror installed.

const MARKDOWN = 'text/markdown';

function run(state, command) {
  let next = state;
  command(state, (tr) => {
    next = state.apply(tr);
  });
  return next;
}

function selectAll(state) {
  return state.apply(state.tr.setSelection(new AllSelection(state.doc)));
}

function cursorAt(state, position) {
  return state.apply(state.tr.setSelection(TextSelection.create(state.doc, position)));
}

// prosemirror-keymap reads "Mod" as Cmd where navigator.platform is Apple's.
const MAC = /Mac|iP(hone|[oa]d)/u.test(globalThis.navigator?.platform ?? '');

// Presses a key through the state's keymaps, as an EditorView does, with a
// stand-in for the view: the keymap plugin only reads `state` and calls
// `dispatch`.
function press(state, key, { shift = false, mod = false } = {}) {
  const view = {
    state,
    dispatch(tr) {
      view.state = view.state.apply(tr);
    },
  };
  const event = {
    key, shiftKey: shift, ctrlKey: mod && !MAC, metaKey: mod && MAC, altKey: false, keyCode: 0, type: 'keydown',
  };
  const handled = state.plugins.some((plugin) => plugin.props.handleKeyDown?.(view, event));
  return { handled, state: view.state };
}

describe('the rich text editor state (#1550)', () => {
  it('loads text by its content type and keeps a paragraph after a final video', () => {
    const video = '[Intro](https://www.youtube.com/watch?v=M7lc1UVf-VE)';
    const state = createEditorState(`Uno\n\n${video}`, MARKDOWN);
    assert.equal(state.doc.lastChild.type.name, 'paragraph');
    assert.equal(markdownFromDoc(state.doc), `Uno\n\n${video}`);
    assert.equal(markdownFromDoc(createEditorState('**literal**', 'text/plain').doc), '\\*\\*literal\\*\\*');
  });

  it('toggles bold and italic, and shows them as pressed', () => {
    let state = selectAll(createEditorState('Hola', MARKDOWN));
    state = run(state, EDITOR_COMMANDS.bold);
    assert.equal(markdownFromDoc(state.doc), '**Hola**');
    assert.deepEqual(toolbarState(state), { bold: true, italic: false, bulletList: false, numberedList: false });
    state = run(state, EDITOR_COMMANDS.italic);
    assert.equal(markdownFromDoc(state.doc), '*__Hola__*');
    state = run(state, EDITOR_COMMANDS.clear);
    assert.equal(markdownFromDoc(state.doc), 'Hola');
  });

  it('wraps in a list, switches its kind and lifts out of it', () => {
    let state = cursorAt(createEditorState('Uno', MARKDOWN), 2);
    state = run(state, EDITOR_COMMANDS.bulletList);
    assert.equal(markdownFromDoc(state.doc), '- Uno');
    assert.equal(toolbarState(state).bulletList, true);
    state = run(state, EDITOR_COMMANDS.numberedList);
    assert.equal(markdownFromDoc(state.doc), '1. Uno');
    assert.equal(toolbarState(state).numberedList, true);
    state = run(state, EDITOR_COMMANDS.numberedList);
    assert.equal(markdownFromDoc(state.doc), 'Uno');
  });

  it('runs the keyboard shortcuts: marks, breaks, list items, undo and redo', () => {
    let state = selectAll(createEditorState('Hola', MARKDOWN));
    state = press(state, 'b', { mod: true }).state;
    assert.equal(markdownFromDoc(state.doc), '**Hola**');
    state = press(state, 'z', { mod: true }).state;
    assert.equal(markdownFromDoc(state.doc), 'Hola');
    state = press(state, 'z', { mod: true, shift: true }).state;
    assert.equal(markdownFromDoc(state.doc), '**Hola**');

    state = press(cursorAt(createEditorState('UnoDos', MARKDOWN), 4), 'Enter', { shift: true }).state;
    assert.equal(markdownFromDoc(state.doc), 'Uno\\\nDos');

    state = cursorAt(createEditorState('- Uno\n- Dos', MARKDOWN), 10);
    state = press(state, 'Tab').state;
    assert.equal(markdownFromDoc(state.doc), '- Uno\n  - Dos');
    state = press(state, 'Tab', { shift: true }).state;
    assert.equal(markdownFromDoc(state.doc), '- Uno\n- Dos');
    // Outside a list, Tab is left to the browser, which moves the focus.
    assert.equal(press(cursorAt(createEditorState('Uno', MARKDOWN), 2), 'Tab').handled, false);
  });

  it('describes a toolbar whose buttons all have a command', () => {
    const buttons = TOOLBAR_GROUPS.flat();
    assert.deepEqual(buttons.map((button) => button.name), Object.keys(EDITOR_COMMANDS));
    assert.deepEqual(buttons.filter((button) => !button.pressable).map((button) => button.name), ['clear']);
    assert.equal(shortcutPrefix('MacIntel'), '⌘');
    assert.equal(shortcutPrefix('Win32'), 'Ctrl+');
  });

  it('gives the editable area its role, labels, placeholder and empty state', () => {
    const empty = createEditorState('', MARKDOWN);
    assert.deepEqual(contentAttributes(empty, { label: 'Question', placeholder: 'Type' }), {
      'class':            'form-control rich-text-editor-content is-empty',
      'role':             'textbox',
      'aria-multiline':   'true',
      'aria-label':       'Question',
      'data-placeholder': 'Type',
    });
    const filled = contentAttributes(createEditorState('Uno', MARKDOWN), {
      labelledBy: 'label-id', describedBy: 'help-id', invalid: true,
    });
    assert.equal(filled.class, 'form-control rich-text-editor-content');
    assert.equal(filled['aria-labelledby'], 'label-id');
    assert.equal(filled['aria-describedby'], 'help-id');
    assert.equal(filled['aria-invalid'], 'true');
  });
});
