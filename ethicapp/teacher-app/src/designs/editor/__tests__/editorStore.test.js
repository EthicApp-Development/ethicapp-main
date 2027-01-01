import { describe, expect, it } from 'vitest';
import { ApiError, API_ERROR_KINDS } from '../../../api/apiError.js';
import { CHANGE_KINDS, hasUnsavedChanges, OPERATION_REFUSALS, unsavedChanges } from '../../model/index.js';
import { INSPECTOR_TABS } from '../editorSelection.js';
import { createDesignEditorStore, EDITOR_REFUSALS, EDITOR_STATUS, itemCardOpen, saveFieldsOf } from '../editorStore.js';
import {
  CASE,
  DESIGN_ID,
  designEntry,
  fakeDesignsApi,
  itemKeys,
  LANGUAGES,
  loadedStore,
  phaseKeys,
  sampleDesign
} from './editorTestSupport.jsx';

describe('createDesignEditorStore: loading', () => {
  it('loads the design with its tags, case and languages, and selects the first phase', async () => {
    const { store, api, keys } = await loadedStore();
    const state = store.getState();

    expect(api.getWithTags).toHaveBeenCalledWith(DESIGN_ID);
    expect(api.designCase).toHaveBeenCalledWith(DESIGN_ID);
    expect(state.contentRevision).toBe(3);
    expect(state.columns).toEqual({ caseId: CASE.id, case: CASE, languageCode: 'es_CL', tags: [{ id: 5, label: 'honestidad' }] });
    expect(state.languages).toEqual(LANGUAGES);
    expect(state.columnsLocked).toBe(false);
    expect(state.selection).toEqual({ phaseKey: keys.p1, itemKey: null, tab: INSPECTOR_TABS.PHASE });
    expect(hasUnsavedChanges(state.history)).toBe(false);
  });

  it('keeps the case when its details cannot be read', async () => {
    const sample = sampleDesign();
    const api = fakeDesignsApi({ entry: designEntry(sample.document) });
    api.designCase.mockRejectedValue(new Error('offline'));
    const store = createDesignEditorStore({ designId: DESIGN_ID, api });
    await store.load();

    expect(store.getState().columns.caseId).toBe(CASE.id);
    expect(store.getState().columns.case).toEqual({ id: CASE.id, title: `#${CASE.id}` });
  });

  it('locks the case and the language of a design that activities use', async () => {
    const { store } = await loadedStore({ entry: designEntry(sampleDesign().document, { inUse: true }) });
    expect(store.getState().columnsLocked).toBe(true);
  });

  it.each([
    ['a 404', new ApiError({ kind: API_ERROR_KINDS.APPLICATION, status: 404 }), EDITOR_STATUS.NOT_FOUND],
    ['a 500', new ApiError({ kind: API_ERROR_KINDS.APPLICATION, status: 500 }), EDITOR_STATUS.FAILED]
  ])('says when the design cannot be read: %s', async (label, error, status) => {
    const store = createDesignEditorStore({ designId: DESIGN_ID, api: fakeDesignsApi({ error }) });
    await store.load();
    expect(store.getState().status).toBe(status);
  });

  it('does not edit a document that is not v2, nor another teacher\'s design', async () => {
    const notV2 = createDesignEditorStore({
      designId: DESIGN_ID,
      api: fakeDesignsApi({ entry: designEntry({ metainfo: {}, phases: [] }) })
    });
    await notV2.load();
    expect(notV2.getState().status).toBe(EDITOR_STATUS.UNSUPPORTED);

    const others = createDesignEditorStore({
      designId: DESIGN_ID,
      api: fakeDesignsApi({ entry: designEntry(sampleDesign().document, { userOwned: false }) })
    });
    await others.load();
    expect(others.getState().status).toBe(EDITOR_STATUS.NOT_OWNED);
  });
});

describe('createDesignEditorStore: operations', () => {
  it('adds a phase at the end and selects it', async () => {
    const { store } = await loadedStore();
    const result = store.addPhase();

    expect(result.ok).toBe(true);
    expect(phaseKeys(store)).toHaveLength(4);
    expect(store.getState().selection.phaseKey).toBe(phaseKeys(store)[3]);
    expect(store.getState().lastApplied.change.kind).toBe(CHANGE_KINDS.PHASE_ADDED);
  });

  it('duplicates a phase right after it and selects the copy', async () => {
    const { store, keys } = await loadedStore();
    store.duplicatePhase(keys.p1);

    const order = phaseKeys(store);
    expect(order[0]).toBe(keys.p1);
    expect(order[2]).toBe(keys.p2);
    expect(store.getState().selection.phaseKey).toBe(order[1]);
  });

  it('moves a phase to a position and keeps it selected', async () => {
    const { store, keys } = await loadedStore();
    store.selectPhase(keys.p3);
    store.movePhase(keys.p3, 0);

    expect(phaseKeys(store)).toEqual([keys.p3, keys.p1, keys.p2]);
    expect(store.getState().selection.phaseKey).toBe(keys.p3);
  });

  it('deletes a phase and selects the one that takes its place', async () => {
    const { store, keys } = await loadedStore();
    store.selectPhase(keys.p2);
    store.deletePhase(keys.p2);

    expect(phaseKeys(store)).toEqual([keys.p1, keys.p3]);
    expect(store.getState().selection.phaseKey).toBe(keys.p3);
    expect(store.getState().document.phases[1].prevPhasesResponse).toEqual([keys.p1]);
  });

  it('selects the design\'s data once the last phase is deleted', async () => {
    const { store, keys } = await loadedStore();
    store.deletePhase(keys.p2);
    store.deletePhase(keys.p3);
    store.deletePhase(keys.p1);

    expect(store.getState().selection.phaseKey).toBeNull();
  });

  it('adds, duplicates, moves and deletes questions within their phase', async () => {
    const { store, keys } = await loadedStore();

    store.addItem(keys.p1, 'semantic-differential');
    const added = itemKeys(store, keys.p1)[2];
    expect(store.getState().selection).toEqual({ phaseKey: keys.p1, itemKey: added, tab: INSPECTOR_TABS.ITEM });

    store.moveItem(added, 0);
    expect(itemKeys(store, keys.p1)).toEqual([added, keys.q1, keys.q2]);

    store.deleteItem(added);
    expect(itemKeys(store, keys.p1)).toEqual([keys.q1, keys.q2]);
    expect(store.getState().selection).toEqual({ phaseKey: keys.p1, itemKey: null, tab: INSPECTOR_TABS.PHASE });

    store.duplicateItem(keys.q1);
    expect(itemKeys(store, keys.p1)).toHaveLength(3);
    expect(store.getState().selection.itemKey).toBe(itemKeys(store, keys.p1)[1]);
  });

  it('answers the model\'s refusal, and keeps it for the UI', async () => {
    const { store, keys } = await loadedStore();
    store.addItem(keys.p1, 'semantic-differential');
    const refused = store.addItem(keys.p1, 'semantic-differential');

    expect(refused).toMatchObject({ ok: false, reason: OPERATION_REFUSALS.ITEM_LIMIT_REACHED });
    expect(store.getState().lastRefusal).toBe(refused);
  });

  it('records typed fields as one change', async () => {
    const { store } = await loadedStore();
    store.setField(['title'], 'R', { typing: true });
    store.setField(['title'], 'Re', { typing: true });

    expect(store.getState().document.title).toBe('Re');
    expect(unsavedChanges(store.getState().history)).toHaveLength(1);
    store.undo();
    expect(store.getState().document.title).toBe('Reporting a colleague');
  });
});

describe('createDesignEditorStore: folded question cards (#1639)', () => {
  it('opens every card on load, and folds and opens one without touching the selection', async () => {
    const { store, keys } = await loadedStore();
    const before = store.getState();
    expect(itemCardOpen(before, keys.q1)).toBe(true);
    expect(itemCardOpen(before, keys.q2)).toBe(true);

    store.setItemFolded(keys.q2, true);
    const folded = store.getState();
    expect(itemCardOpen(folded, keys.q2)).toBe(false);
    expect(itemCardOpen(folded, keys.q1)).toBe(true);
    expect(folded.selection).toBe(before.selection);
    // Folding again changes nothing.
    store.setItemFolded(keys.q2, true);
    expect(store.getState()).toBe(folded);

    store.setItemFolded(keys.q2, false);
    expect(itemCardOpen(store.getState(), keys.q2)).toBe(true);
  });

  it('keeps folds out of the document, the undo history and a save, and a load forgets them', async () => {
    const { store, keys } = await loadedStore();
    const { document, history } = store.getState();

    store.setItemFolded(keys.q1, true);
    expect(store.getState().document).toBe(document);
    expect(store.getState().history).toBe(history);
    expect(saveFieldsOf(store.savePoint().snapshot, 3).design).toBe(document);

    store.setField(['title'], 'Folded');
    store.undo();
    expect(itemCardOpen(store.getState(), keys.q1)).toBe(false);

    await store.load();
    expect(itemCardOpen(store.getState(), keys.q1)).toBe(true);
  });

  it('opens the card of a question added or copied', async () => {
    const { store, keys } = await loadedStore();
    store.setItemFolded(keys.q1, true);

    store.duplicateItem(keys.q1);
    const copy = itemKeys(store, keys.p1)[1];
    expect(itemCardOpen(store.getState(), copy)).toBe(true);
    expect(itemCardOpen(store.getState(), keys.q1)).toBe(false);
  });

  it('folds while read-only, which changes nothing of the design', async () => {
    const { store, keys } = await loadedStore();
    store.setReadOnly(true);

    store.setItemFolded(keys.q1, true);
    expect(itemCardOpen(store.getState(), keys.q1)).toBe(false);
  });

  it('reveals a question: selects it and opens its card', async () => {
    const { store, keys } = await loadedStore();
    store.setItemFolded(keys.q2, true);

    store.revealItem(keys.q2);
    expect(store.getState().selection).toEqual({ phaseKey: keys.p1, itemKey: keys.q2, tab: INSPECTOR_TABS.ITEM });
    expect(itemCardOpen(store.getState(), keys.q2)).toBe(true);
  });
});

describe('createDesignEditorStore: the row fields', () => {
  it('changes the case, the language and the tags', async () => {
    const { store } = await loadedStore();
    store.setColumn('caseId', { id: 9, title: 'Otro caso' });
    store.setColumn('languageCode', 'en_US');
    store.setColumn('tagIds', [{ id: 5, label: 'honestidad' }, { id: 6, label: 'lealtad' }]);

    expect(store.getState().columns).toEqual({
      caseId: 9,
      case: { id: 9, title: 'Otro caso' },
      languageCode: 'en_US',
      tags: [{ id: 5, label: 'honestidad' }, { id: 6, label: 'lealtad' }]
    });
    expect(unsavedChanges(store.getState().history).map((change) => change.field)).toEqual(['caseId', 'languageCode', 'tagIds']);

    store.setColumn('caseId', null);
    expect(store.getState().columns).toMatchObject({ caseId: null, case: null });
  });

  it('refuses the case and the language of a design in use, and keeps the tags editable', async () => {
    const { store } = await loadedStore({ entry: designEntry(sampleDesign().document, { inUse: true }) });

    expect(store.setColumn('caseId', null)).toMatchObject({ ok: false, reason: EDITOR_REFUSALS.COLUMNS_LOCKED });
    expect(store.setColumn('languageCode', 'en_US')).toMatchObject({ ok: false, reason: EDITOR_REFUSALS.COLUMNS_LOCKED });
    expect(store.getState().columns).toMatchObject({ caseId: CASE.id, languageCode: 'es_CL' });
    expect(store.setColumn('tagIds', []).ok).toBe(true);
  });
});

describe('createDesignEditorStore: history and saving', () => {
  it('undoes and redoes, and says which change each step undid', async () => {
    const { store, keys } = await loadedStore();
    store.deletePhase(keys.p2);

    const undone = store.undo();
    expect(undone.change).toMatchObject({ kind: CHANGE_KINDS.UNDO, change: { kind: CHANGE_KINDS.PHASE_DELETED } });
    expect(phaseKeys(store)).toEqual([keys.p1, keys.p2, keys.p3]);

    store.redo();
    expect(phaseKeys(store)).toEqual([keys.p1, keys.p3]);
    expect(store.getState().lastApplied.change.kind).toBe(CHANGE_KINDS.REDO);
  });

  it('gives a save what to send, and marks what it saved', async () => {
    const { store, keys } = await loadedStore();
    store.movePhase(keys.p1, 2);
    const point = store.savePoint();

    expect(saveFieldsOf(point.snapshot, store.getState().contentRevision)).toEqual({
      design: store.getState().document,
      caseId: CASE.id,
      languageCode: 'es_CL',
      tagIds: [5],
      expectedContentRevision: 3
    });

    store.setField(['title'], 'Changed while saving', { typing: true });
    store.markSaved(point, { contentRevision: 4 });

    expect(store.getState().contentRevision).toBe(4);
    expect(unsavedChanges(store.getState().history).map((change) => change.kind)).toEqual([CHANGE_KINDS.FIELD_SET]);
  });

  it('keeps the completeness a save answers, for the problems (#1559)', async () => {
    const { store, keys } = await loadedStore();
    store.setField(['phases', keys.p1, 'instructions'], '', { typing: true });
    const point = store.savePoint();
    const errors = [{ code: 'empty-text', path: '/phases/0/instructions', phaseKey: keys.p1 }];

    store.markSaved(point, { contentRevision: 4, complete: false, completenessErrors: errors });

    expect(store.getState().row).toMatchObject({ complete: false, completenessErrors: errors, inUse: false });
  });

  it('keeps the row\'s completeness when a save answers none', async () => {
    const { store } = await loadedStore();
    const before = store.getState().row;
    store.setField(['title'], 'Renamed', { typing: true });

    store.markSaved(store.savePoint(), { contentRevision: 4 });

    expect(store.getState().row).toBe(before);
    expect(store.getState().row).toMatchObject({ complete: true, completenessErrors: [] });
  });

  it('refuses every change while read-only', async () => {
    const { store, keys } = await loadedStore();
    store.setReadOnly(true);

    expect(store.deletePhase(keys.p1)).toMatchObject({ ok: false, reason: EDITOR_REFUSALS.READ_ONLY });
    expect(store.setColumn('tagIds', [])).toMatchObject({ ok: false, reason: EDITOR_REFUSALS.READ_ONLY });
    expect(phaseKeys(store)).toHaveLength(3);
  });

  it('reloads the stored design, dropping the history', async () => {
    const { store, keys } = await loadedStore();
    store.deletePhase(keys.p1);
    await store.load();

    expect(phaseKeys(store)).toEqual([keys.p1, keys.p2, keys.p3]);
    expect(hasUnsavedChanges(store.getState().history)).toBe(false);
  });
});

describe('createDesignEditorStore: typing problems', () => {
  it('records, replaces and clears a field\'s problem, and a reload forgets them', async () => {
    const { store } = await loadedStore();
    expect(store.getState().typingProblems).toEqual({});

    store.reportTypingProblem('p1:duration', { messageKey: 'invalid_duration' });
    store.reportTypingProblem('p1:groupSize', { messageKey: 'invalid_group_size', params: { min: 2 } });
    expect(store.getState().typingProblems).toEqual({
      'p1:duration': { messageKey: 'invalid_duration' },
      'p1:groupSize': { messageKey: 'invalid_group_size', params: { min: 2 } }
    });

    const before = store.getState();
    store.reportTypingProblem('p1:duration', { messageKey: 'invalid_duration' });
    expect(store.getState()).toBe(before);

    store.reportTypingProblem('p1:duration', null);
    store.reportTypingProblem('unknown', null);
    expect(Object.keys(store.getState().typingProblems)).toEqual(['p1:groupSize']);

    await store.load();
    expect(store.getState().typingProblems).toEqual({});
  });
});
