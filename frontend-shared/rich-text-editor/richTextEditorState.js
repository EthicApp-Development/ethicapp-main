// The rich text editor's state, commands and toolbar (#767, #1550): what the
// AngularJS component (ethicapp/frontend/assets/js/components/
// rich-text-editor.component.js) and the React RichTextEditor have in common,
// so the same edits give the same Markdown in both. Bold, italic, bulleted
// and numbered lists, line breaks (Shift+Enter) and clear formatting, with
// undo and redo; Tab and Shift+Tab indent and outdent list items.
import { baseKeymap, toggleMark } from 'prosemirror-commands';
import { history, redo, undo } from 'prosemirror-history';
import { keymap } from 'prosemirror-keymap';
import { liftListItem, sinkListItem, splitListItem, wrapInList } from 'prosemirror-schema-list';
import { EditorState } from 'prosemirror-state';
import { richTextSchema as schema } from './richTextEditorSchema.js';
import { docFromText } from './richTextMarkdown.js';
import { trailingParagraphPlugin, withTrailingParagraph } from './richTextEditorVideo.js';

const {
  bullet_list: bulletList, ordered_list: orderedList, list_item: listItem, hard_break: hardBreak,
} = schema.nodes;

function enclosingList(state) {
  const { $from } = state.selection;
  for (let depth = $from.depth; depth > 0; depth -= 1) {
    const node = $from.node(depth);
    if (node.type === bulletList || node.type === orderedList) {
      return { node, position: $from.before(depth) };
    }
  }
  return null;
}

// Wraps the selection in a list of `type`, lifts it out of one, or switches
// the enclosing list's kind.
function toggleList(type) {
  return (state, dispatch) => {
    const list = enclosingList(state);
    if (!list) {
      return wrapInList(type)(state, dispatch);
    }
    if (list.node.type === type) {
      return liftListItem(listItem)(state, dispatch);
    }
    if (dispatch) {
      const attrs = type === orderedList ? { order: 1 } : null;
      dispatch(state.tr.setNodeMarkup(list.position, type, attrs));
    }
    return true;
  };
}

function clearFormatting(state, dispatch) {
  const { from, to, empty } = state.selection;
  if (dispatch) {
    const tr = empty ? state.tr.setStoredMarks([]) : state.tr;
    if (!empty) {
      Object.values(schema.marks).forEach(mark => tr.removeMark(from, to, mark));
    }
    dispatch(tr);
  }
  return true;
}

function insertHardBreak(state, dispatch) {
  if (dispatch) {
    dispatch(state.tr.replaceSelectionWith(hardBreak.create()).scrollIntoView());
  }
  return true;
}

function isMarkActive(state, type) {
  const { from, to, empty, $from } = state.selection;
  if (empty) {
    return Boolean(type.isInSet(state.storedMarks || $from.marks()));
  }
  return state.doc.rangeHasMark(from, to, type);
}

/** The toolbar's commands, by button name. */
export const EDITOR_COMMANDS = Object.freeze({
  bold:         toggleMark(schema.marks.strong),
  italic:       toggleMark(schema.marks.em),
  bulletList:   toggleList(bulletList),
  numberedList: toggleList(orderedList),
  clear:        clearFormatting,
});

/**
 * The toolbar's buttons, in groups: the command name, the Font Awesome icon,
 * the translation key of the label, and the letter of the keyboard shortcut.
 * "Clear formatting" is an action, not a state: it is not `pressable`.
 */
export const TOOLBAR_GROUPS = Object.freeze([
  Object.freeze([
    Object.freeze({ name: 'bold', icon: 'fa-bold', label: 'rich_text_bold', shortcut: 'B', pressable: true }),
    Object.freeze({ name: 'italic', icon: 'fa-italic', label: 'rich_text_italic', shortcut: 'I', pressable: true }),
  ]),
  Object.freeze([
    Object.freeze({ name: 'bulletList', icon: 'fa-list-ul', label: 'rich_text_bullet_list', pressable: true }),
    Object.freeze({ name: 'numberedList', icon: 'fa-list-ol', label: 'rich_text_numbered_list', pressable: true }),
  ]),
  Object.freeze([
    Object.freeze({ name: 'clear', icon: 'fa-eraser', label: 'rich_text_clear_formatting', pressable: false }),
  ]),
]);

/** How the toolbar's titles write the shortcut key: "⌘" on Apple systems, else "Ctrl+". */
export function shortcutPrefix(platform = globalThis.navigator?.platform ?? '') {
  return /Mac|iPhone|iPad/u.test(platform) ? '⌘' : 'Ctrl+';
}

/** A new editor state for `text`, read as `contentType` says. */
export function createEditorState(text, contentType) {
  return EditorState.create({
    doc:     withTrailingParagraph(docFromText(schema, text, contentType)),
    plugins: [
      trailingParagraphPlugin,
      history(),
      keymap({
        'Mod-b':       EDITOR_COMMANDS.bold,
        'Mod-i':       EDITOR_COMMANDS.italic,
        'Mod-z':       undo,
        'Shift-Mod-z': redo,
        'Mod-y':       redo,
        'Shift-Enter': insertHardBreak,
        'Enter':       splitListItem(listItem),
        // Only inside lists: elsewhere Tab keeps moving the focus.
        'Tab':         sinkListItem(listItem),
        'Shift-Tab':   liftListItem(listItem),
      }),
      keymap(baseKeymap),
    ],
  });
}

/** Which toolbar buttons show as pressed for the selection of `state`. */
export function toolbarState(state) {
  const list = enclosingList(state);
  return {
    bold:         isMarkActive(state, schema.marks.strong),
    italic:       isMarkActive(state, schema.marks.em),
    bulletList:   list?.node.type === bulletList,
    numberedList: list?.node.type === orderedList,
  };
}

/**
 * The attributes of the editable area: a multiline textbox styled as a form
 * control, with the placeholder shown while the text is empty (`is-empty`).
 * `labelledBy`, `describedBy` and `invalid` are set only when given.
 * @param {EditorState} state
 * @param {{ label?: string, placeholder?: string, labelledBy?: string, describedBy?: string,
 *   invalid?: boolean }} [options]
 * @returns {Record<string, string>}
 */
export function contentAttributes(state, { label, placeholder, labelledBy, describedBy, invalid } = {}) {
  const { firstChild } = state.doc;
  const isEmpty = state.doc.childCount === 1 && firstChild.isTextblock && firstChild.content.size === 0;
  const attributes = {
    'class':            `form-control rich-text-editor-content${isEmpty ? ' is-empty' : ''}`,
    'role':             'textbox',
    'aria-multiline':   'true',
    'aria-label':       label || '',
    'data-placeholder': placeholder || '',
  };
  if (labelledBy) {
    attributes['aria-labelledby'] = labelledBy;
  }
  if (describedBy) {
    attributes['aria-describedby'] = describedBy;
  }
  if (invalid) {
    attributes['aria-invalid'] = 'true';
  }
  return attributes;
}
