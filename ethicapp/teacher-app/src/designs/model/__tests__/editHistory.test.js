// @vitest-environment node
// The editor's undo history and list of unsaved changes (#1552).
import { describe, expect, it } from 'vitest';
import { CHANGE_KINDS, columnChange, isStructuralChange } from '../changes.js';
import {
  canRedo,
  canUndo,
  createHistory,
  hasUnsavedChanges,
  lastChange,
  markSaved,
  recordChange,
  redo,
  savePoint,
  undo,
  unsavedChanges
} from '../editHistory.js';
import { setField } from '../fieldOperations.js';
import { deleteItem, moveItem } from '../itemOperations.js';
import { deletePhase } from '../phaseOperations.js';
import { sampleDesign } from './modelTestSupport.js';

// Applies a model operation to the present document and records it.
function apply(history, operation) {
  const result = operation(history.present);
  expect(result.ok).toBe(true);
  return recordChange(history, result.document, result.change);
}

function typeTitle(history, title) {
  return apply(history, (document) => setField(document, ['title'], title));
}

describe('recordChange, undo and redo', () => {
  it('undoes a delete back to the very document before it, and redoes it', () => {
    const { document, keys } = sampleDesign();
    const loaded = createHistory(document);

    const deleted = apply(loaded, (current) => deletePhase(current, keys.p2));
    const undone = undo(deleted);
    const redone = redo(undone);

    expect(canUndo(loaded)).toBe(false);
    expect(lastChange(deleted)).toMatchObject({ kind: CHANGE_KINDS.PHASE_DELETED, phaseKey: keys.p2 });
    expect(undone.present).toBe(document);
    expect(canRedo(undone)).toBe(true);
    expect(redone.present).toBe(deleted.present);
    expect(canRedo(redone)).toBe(false);
  });

  it('undoes a cross-phase move with every key back in place', () => {
    const { document, keys } = sampleDesign();

    const moved = apply(createHistory(document), (current) => moveItem(current, keys.q1, keys.p3, 0));

    expect(undo(moved).present).toBe(document);
  });

  it('ignores an operation that changed nothing', () => {
    const { document, keys } = sampleDesign();
    const history = createHistory(document);

    const result = moveItem(document, keys.q2, keys.p1, 1);

    expect(recordChange(history, result.document, result.change)).toBe(history);
    expect(undo(history)).toBe(history);
    expect(redo(history)).toBe(history);
  });

  it('keeps one undo step for a field typed in, and a new one for another field', () => {
    const { document, keys } = sampleDesign();

    let history = createHistory(document);
    for (const title of ['R', 'Re', 'Rep']) {
      history = typeTitle(history, title);
    }
    history = apply(history, (current) => setField(current, ['phases', keys.p1, 'instructions'], 'Read.'));

    expect(history.past).toHaveLength(2);
    expect(undo(history).present.title).toBe('Rep');
    expect(undo(undo(history)).present).toBe(document);
  });

  it('forgets redo after a new change, and keeps at most `limit` steps', () => {
    const { document, keys } = sampleDesign();

    let history = createHistory(document, { limit: 2 });
    history = apply(history, (current) => deleteItem(current, keys.q1));
    history = apply(undo(history), (current) => deleteItem(current, keys.q2));
    expect(canRedo(history)).toBe(false);

    history = apply(history, (current) => deleteItem(current, keys.q3));
    history = apply(history, (current) => deleteItem(current, keys.q4));
    expect(history.past).toHaveLength(2);
  });
});

describe('unsaved changes', () => {
  it('lists the changes since the load, typing into one field as one change', () => {
    const { document, keys } = sampleDesign();

    let history = createHistory(document);
    history = typeTitle(history, 'R');
    history = typeTitle(history, 'Re');
    history = apply(history, (current) => deleteItem(current, keys.r1));

    expect(hasUnsavedChanges(history)).toBe(true);
    expect(unsavedChanges(history).map((change) => change.kind))
      .toEqual([CHANGE_KINDS.FIELD_SET, CHANGE_KINDS.ITEM_DELETED]);
    expect(unsavedChanges(history)[1]).toMatchObject({ itemKey: keys.r1, itemLabel: 'Order the people by responsibility.' });
  });

  it('clears what a save held, and keeps what was made while it was in flight', () => {
    const { document, keys } = sampleDesign();

    let history = apply(createHistory(document), (current) => deleteItem(current, keys.q1));
    const point = savePoint(history);
    history = apply(history, (current) => deleteItem(current, keys.q2));
    history = markSaved(history, point);

    expect(unsavedChanges(history).map((change) => change.itemKey)).toEqual([keys.q2]);
    expect(markSaved(history, savePoint(history)).unsaved).toEqual([]);
    expect(hasUnsavedChanges(markSaved(history, savePoint(history)))).toBe(false);
  });

  it('keeps a field still being typed when the save started', () => {
    const { document } = sampleDesign();

    let history = typeTitle(createHistory(document), 'R');
    const point = savePoint(history);
    history = typeTitle(history, 'Re');
    history = markSaved(history, point);

    expect(unsavedChanges(history)).toEqual([{ kind: CHANGE_KINDS.FIELD_SET, path: ['title'], typing: true }]);
  });

  it('ignores a save older than the last one saved', () => {
    const { document, keys } = sampleDesign();

    let history = apply(createHistory(document), (current) => deleteItem(current, keys.q1));
    const older = savePoint(history);
    history = apply(history, (current) => deleteItem(current, keys.q2));
    history = markSaved(history, savePoint(history));

    expect(markSaved(history, older)).toBe(history);
  });

  it('lists an undo after a save, and nothing once back at the saved design', () => {
    const { document, keys } = sampleDesign();

    let history = apply(createHistory(document), (current) => deletePhase(current, keys.p3));
    history = markSaved(history, savePoint(history));
    const undone = undo(history);

    expect(unsavedChanges(undone)).toEqual([{ kind: CHANGE_KINDS.UNDO, change: lastChange(history) }]);
    expect(isStructuralChange(unsavedChanges(undone)[0])).toBe(true);
    expect(unsavedChanges(redo(undone))).toEqual([]);
    expect(hasUnsavedChanges(redo(undone))).toBe(false);
  });

  it('holds snapshots of any shape, such as the document with the row fields', () => {
    const { document } = sampleDesign();
    const loaded = { document, columns: { caseId: 4, languageCode: 'es_CL', tagIds: [] } };

    const history = recordChange(createHistory(loaded), { ...loaded, columns: { ...loaded.columns, caseId: null } },
      columnChange('caseId'));

    expect(unsavedChanges(history)).toEqual([{ kind: CHANGE_KINDS.COLUMN_SET, field: 'caseId' }]);
    expect(isStructuralChange(lastChange(history))).toBe(false);
    expect(() => columnChange('title')).toThrow(TypeError);
  });
});
