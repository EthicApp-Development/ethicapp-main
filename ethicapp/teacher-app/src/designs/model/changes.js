// The description of each change the editor's model makes (#1552, epic
// #1505): plain data the UI turns into text, for the list of unsaved changes
// of a save refused with DESIGN_CHANGED and the "Deshacer" notice
// (sub-issue 08, #1556). The model writes no text: the UI maps `kind` to a
// translation key and fills it with the numbers and labels below.
//
// Every change has a `kind`; the other fields depend on it:
//
// | kind | fields |
// | --- | --- |
// | phase-added | phaseKey, phaseNumber |
// | phase-duplicated | phaseKey (the copy), phaseNumber, sourceKey, sourceNumber, itemCount |
// | phase-moved | phaseKey, from: { phaseNumber }, to: { phaseNumber }, previousPhasesDropped |
// | phase-deleted | phaseKey, phaseNumber, itemCount, previousPhasesDropped |
// | item-added | itemKey, itemType, itemNumber, phaseKey, phaseNumber |
// | item-duplicated | itemKey (the copy), itemType, itemNumber, itemLabel, sourceKey, phaseKey, phaseNumber |
// | item-moved | itemKey, itemType, itemLabel, from: { phaseKey, phaseNumber, itemNumber }, to: { same } |
// | item-deleted | itemKey, itemType, itemNumber, itemLabel, phaseKey, phaseNumber |
// | field-set | path, typing; phaseKey, phaseNumber, itemKey, itemType, itemNumber, itemLabel inside one |
// | column-set | field: "caseId", "languageCode" or "tagIds" (the design's row fields, outside the document) |
// | undo, redo | change: the change undone or redone |
//
// Numbers are positions as the editor shows them, from 1, in the document
// the change produced; a deleted phase or item keeps the number it had.
// `previousPhasesDropped` lists the later phases that stopped showing a
// phase's responses: `[{ phaseKey, phaseNumber, droppedKeys }]`.
// `path` addresses phases and items by key (fieldOperations.js), so it
// stays right when they move.

export const CHANGE_KINDS = Object.freeze({
  PHASE_ADDED: 'phase-added',
  PHASE_DUPLICATED: 'phase-duplicated',
  PHASE_MOVED: 'phase-moved',
  PHASE_DELETED: 'phase-deleted',
  ITEM_ADDED: 'item-added',
  ITEM_DUPLICATED: 'item-duplicated',
  ITEM_MOVED: 'item-moved',
  ITEM_DELETED: 'item-deleted',
  FIELD_SET: 'field-set',
  COLUMN_SET: 'column-set',
  UNDO: 'undo',
  REDO: 'redo'
});

/** The design's row fields a column-set change names. */
export const DESIGN_COLUMNS = Object.freeze(['caseId', 'languageCode', 'tagIds']);

const STRUCTURAL_KINDS = new Set([
  CHANGE_KINDS.PHASE_ADDED,
  CHANGE_KINDS.PHASE_DUPLICATED,
  CHANGE_KINDS.PHASE_MOVED,
  CHANGE_KINDS.PHASE_DELETED,
  CHANGE_KINDS.ITEM_ADDED,
  CHANGE_KINDS.ITEM_DUPLICATED,
  CHANGE_KINDS.ITEM_MOVED,
  CHANGE_KINDS.ITEM_DELETED
]);

/**
 * Whether the change adds, duplicates, moves or deletes a phase or an item,
 * or undoes or redoes one: the editor saves those at once, and waits for the
 * teacher to stop typing after the others (decision 2 of the editor
 * proposal).
 */
export function isStructuralChange(change) {
  if (change?.kind === CHANGE_KINDS.UNDO || change?.kind === CHANGE_KINDS.REDO) {
    return isStructuralChange(change.change);
  }
  return STRUCTURAL_KINDS.has(change?.kind);
}

/**
 * The description of a change to one of the design's row fields, which the
 * editor keeps beside the document.
 * @param {'caseId'|'languageCode'|'tagIds'} field
 */
export function columnChange(field) {
  if (!DESIGN_COLUMNS.includes(field)) {
    throw new TypeError(`Not a design column: ${String(field)}`);
  }
  return { kind: CHANGE_KINDS.COLUMN_SET, field };
}

function samePath(left, right) {
  return Array.isArray(left) && Array.isArray(right) && left.length === right.length
    && left.every((segment, index) => segment === right[index]);
}

/**
 * Whether `next` continues `previous`: both typed into the same field, so
 * the history and the list of unsaved changes keep them as one change.
 */
export function continuesTyping(previous, next) {
  return previous?.kind === CHANGE_KINDS.FIELD_SET && next?.kind === CHANGE_KINDS.FIELD_SET
    && previous.typing === true && next.typing === true && samePath(previous.path, next.path);
}
