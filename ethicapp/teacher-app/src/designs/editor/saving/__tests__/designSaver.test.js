import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, API_ERROR_KINDS } from '../../../../api/apiError.js';
import { hasUnsavedChanges, unsavedChanges } from '../../../model/index.js';
import { EDITOR_STATUS } from '../../editorStore.js';
import { CASE, designEntry, loadedStore, sampleDesign } from '../../__tests__/editorTestSupport.jsx';
import { createDesignSaver, SAVE_STATUS } from '../designSaver.js';

const DEBOUNCE = 1000;
const RETRIES = [2000, 4000, 8000];

function refusal(status, code, body = {}) {
  return new ApiError({ kind: API_ERROR_KINDS.APPLICATION, status, code, body: { code, ...body } });
}

const networkFailure = () => new ApiError({ kind: API_ERROR_KINDS.NETWORK });
const outage = () => new ApiError({ kind: API_ERROR_KINDS.UNAVAILABLE, status: 503 });

// A promise the test settles.
function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

// A designs API whose update() answers the next revision, unless the test
// queues answers with `answerWith(promiseOrError)`.
function savingApi(api) {
  let revision = 3;
  const queued = [];
  api.update = vi.fn(async () => {
    const next = queued.shift();
    if (next instanceof Error) {
      throw next;
    }
    if (next) {
      return next;
    }
    revision += 1;
    return { contentRevision: revision, warnings: [], caseInputs: null };
  });
  api.answerWith = (...answers) => queued.push(...answers);
  return api;
}

async function setUp() {
  const loaded = await loadedStore();
  const api = savingApi(loaded.api);
  const saver = createDesignSaver({ store: loaded.store, api, debounceMs: DEBOUNCE, retryDelaysMs: RETRIES });
  saver.start();
  return { ...loaded, api, saver };
}

// Lets the save's promise chain run.
const settle = () => vi.advanceTimersByTimeAsync(0);

function typeTitle(store, title) {
  return store.setField(['title'], title, { typing: true });
}

function sentDocument(api, call = -1) {
  return api.update.mock.calls.at(call)[1].design;
}

describe('createDesignSaver', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  describe('when it saves', () => {
    it('saves typing a second after the last change, with the revision it loaded', async () => {
      const { store, api, saver } = await setUp();
      expect(saver.getState().status).toBe(SAVE_STATUS.IDLE);

      typeTitle(store, 'L');
      await vi.advanceTimersByTimeAsync(600);
      typeTitle(store, 'Lo');
      expect(saver.getState()).toMatchObject({ status: SAVE_STATUS.PENDING, pending: true });
      await vi.advanceTimersByTimeAsync(999);
      expect(api.update).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(1);
      expect(api.update).toHaveBeenCalledTimes(1);
      const [designId, fields] = api.update.mock.calls[0];
      expect(designId).toBe(41);
      expect(fields).toEqual({
        design: store.getState().document,
        caseId: CASE.id,
        languageCode: 'es_CL',
        tagIds: [5],
        expectedContentRevision: 3
      });
      expect(fields.design.title).toBe('Lo');

      await settle();
      expect(saver.getState()).toMatchObject({ status: SAVE_STATUS.SAVED, pending: false });
      expect(store.getState().contentRevision).toBe(4);
      expect(hasUnsavedChanges(store.getState().history)).toBe(false);
    });

    it('passes the completeness each save answers to the store (#1559)', async () => {
      const { store, api, keys, saver } = await setUp();
      const errors = [{ code: 'empty-text', path: '/phases/0/instructions', phaseKey: keys.p1 }];
      api.answerWith({
        contentRevision: 4, warnings: [], caseInputs: null, complete: false, completenessErrors: errors
      });
      store.setField(['phases', keys.p1, 'instructions'], '', { typing: true });
      await vi.advanceTimersByTimeAsync(DEBOUNCE);
      await settle();

      expect(store.getState().row).toMatchObject({ complete: false, completenessErrors: errors });
      expect(saver.getState().lastAnswer).toMatchObject({ completenessErrors: errors });

      api.answerWith({ contentRevision: 5, warnings: [], caseInputs: null, complete: true, completenessErrors: [] });
      store.setField(['phases', keys.p1, 'instructions'], 'Read the case again.', { typing: true });
      await vi.advanceTimersByTimeAsync(DEBOUNCE);
      await settle();

      expect(store.getState().row).toMatchObject({ complete: true, completenessErrors: [] });
    });

    it('saves a structural change at once, with what was typed before it', async () => {
      const { store, api, keys } = await setUp();
      typeTitle(store, 'Loyalty');
      store.duplicatePhase(keys.p1);
      await settle();

      expect(api.update).toHaveBeenCalledTimes(1);
      expect(sentDocument(api).title).toBe('Loyalty');
      expect(sentDocument(api).phases).toHaveLength(4);
      await vi.advanceTimersByTimeAsync(DEBOUNCE * 3);
      expect(api.update).toHaveBeenCalledTimes(1);
    });

    it('saves the column fields the same way', async () => {
      const { store, api } = await setUp();
      store.setColumn('languageCode', 'en_US');
      store.setColumn('tagIds', [{ id: 5 }, { id: 6 }]);
      await vi.advanceTimersByTimeAsync(DEBOUNCE);

      expect(api.update).toHaveBeenCalledTimes(1);
      expect(api.update.mock.calls[0][1]).toMatchObject({ languageCode: 'en_US', tagIds: [5, 6], caseId: CASE.id });
    });

    it('keeps one save in flight and sends the latest state next, with the revision the first answered', async () => {
      const { store, api, saver, keys } = await setUp();
      const first = deferred();
      api.answerWith(first.promise);

      store.deletePhase(keys.p3);
      await settle();
      expect(api.update).toHaveBeenCalledTimes(1);
      expect(saver.getState().status).toBe(SAVE_STATUS.SAVING);

      store.duplicatePhase(keys.p1);
      typeTitle(store, 'Meanwhile');
      await vi.advanceTimersByTimeAsync(DEBOUNCE * 2);
      expect(api.update).toHaveBeenCalledTimes(1);
      expect(saver.getState().pending).toBe(true);

      // The changes made in flight were not in the first save.
      expect(sentDocument(api, 0).phases).toHaveLength(2);
      first.resolve({ contentRevision: 9 });
      await settle();
      expect(api.update).toHaveBeenCalledTimes(2);
      expect(api.update.mock.calls[1][1].expectedContentRevision).toBe(9);
      expect(sentDocument(api).title).toBe('Meanwhile');
      expect(sentDocument(api).phases).toHaveLength(3);

      await settle();
      expect(saver.getState().status).toBe(SAVE_STATUS.SAVED);
      expect(hasUnsavedChanges(store.getState().history)).toBe(false);
    });

    it('saves the design as it was after an undo', async () => {
      const { store, api, keys } = await setUp();
      store.deletePhase(keys.p2);
      await settle();
      expect(sentDocument(api).phases).toHaveLength(2);

      store.undo();
      await settle();
      expect(api.update).toHaveBeenCalledTimes(2);
      expect(sentDocument(api).phases.map((phase) => phase.key)).toEqual([keys.p1, keys.p2, keys.p3]);
    });

    it('sends nothing when an undo goes back to the saved design before the debounce', async () => {
      const { store, api, saver } = await setUp();
      typeTitle(store, 'Typo');
      store.undo();
      await vi.advanceTimersByTimeAsync(DEBOUNCE);

      expect(api.update).not.toHaveBeenCalled();
      expect(saver.getState()).toMatchObject({ status: SAVE_STATUS.IDLE, pending: false });
    });

    it('tries at once with flush()', async () => {
      const { store, api, saver } = await setUp();
      typeTitle(store, 'Now');
      saver.flush();
      await settle();
      expect(api.update).toHaveBeenCalledTimes(1);
    });
  });

  describe('when it waits', () => {
    it('sends nothing while a field holds a value the server would refuse, then saves', async () => {
      const { store, api, saver, keys } = await setUp();
      store.reportTypingProblem(`${keys.p1}:duration`, { messageKey: 'save_design_invalid_phase_duration' });
      typeTitle(store, 'Waiting');
      store.duplicatePhase(keys.p1);
      await vi.advanceTimersByTimeAsync(DEBOUNCE * 3);

      expect(api.update).not.toHaveBeenCalled();
      expect(saver.getState()).toMatchObject({ status: SAVE_STATUS.WAITING, pending: true });

      store.reportTypingProblem(`${keys.p1}:duration`, null);
      expect(saver.getState().status).toBe(SAVE_STATUS.PENDING);
      await vi.advanceTimersByTimeAsync(DEBOUNCE);
      expect(api.update).toHaveBeenCalledTimes(1);
      expect(sentDocument(api).title).toBe('Waiting');
    });

    it('sends nothing while the editor is read-only', async () => {
      const { store, api } = await setUp();
      typeTitle(store, 'Read only');
      store.setReadOnly(true);
      await vi.advanceTimersByTimeAsync(DEBOUNCE * 2);
      expect(api.update).not.toHaveBeenCalled();
    });
  });

  describe('when a save fails on the network or the server', () => {
    it('tries again after a growing delay, the last one repeating, and says so', async () => {
      const { store, api, saver } = await setUp();
      api.answerWith(networkFailure(), outage(), refusal(500, null), networkFailure());

      typeTitle(store, 'Offline');
      await vi.advanceTimersByTimeAsync(DEBOUNCE);
      expect(api.update).toHaveBeenCalledTimes(1);
      expect(saver.getState()).toMatchObject({
        status: SAVE_STATUS.RETRYING, attempt: 1, retryInMs: 2000, pending: true
      });

      await vi.advanceTimersByTimeAsync(1999);
      expect(api.update).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(api.update).toHaveBeenCalledTimes(2);
      expect(saver.getState()).toMatchObject({ attempt: 2, retryInMs: 4000 });

      await vi.advanceTimersByTimeAsync(4000);
      expect(api.update).toHaveBeenCalledTimes(3);
      expect(saver.getState()).toMatchObject({ attempt: 3, retryInMs: 8000 });

      await vi.advanceTimersByTimeAsync(8000);
      expect(api.update).toHaveBeenCalledTimes(4);
      expect(saver.getState()).toMatchObject({ attempt: 4, retryInMs: 8000 });

      await vi.advanceTimersByTimeAsync(8000);
      expect(api.update).toHaveBeenCalledTimes(5);
      expect(saver.getState()).toMatchObject({ status: SAVE_STATUS.SAVED, attempt: 0, retryInMs: null });
      // Every try expected the revision of the load.
      expect(api.update.mock.calls.every(([, fields]) => fields.expectedContentRevision === 3)).toBe(true);
    });

    it('keeps the delay when the teacher goes on editing, and sends the latest state', async () => {
      const { store, api, saver, keys } = await setUp();
      api.answerWith(networkFailure());
      typeTitle(store, 'One');
      await vi.advanceTimersByTimeAsync(DEBOUNCE);

      store.duplicatePhase(keys.p1);
      typeTitle(store, 'Two');
      await settle();
      expect(api.update).toHaveBeenCalledTimes(1);
      expect(saver.getState().status).toBe(SAVE_STATUS.RETRYING);

      await vi.advanceTimersByTimeAsync(2000);
      expect(api.update).toHaveBeenCalledTimes(2);
      expect(sentDocument(api).title).toBe('Two');
      expect(sentDocument(api).phases).toHaveLength(4);
    });

    it('tries at once with flush() while a retry is due', async () => {
      const { store, api, saver } = await setUp();
      api.answerWith(networkFailure());
      typeTitle(store, 'Retry now');
      await vi.advanceTimersByTimeAsync(DEBOUNCE);

      saver.flush();
      await settle();
      expect(api.update).toHaveBeenCalledTimes(2);
      expect(saver.getState().status).toBe(SAVE_STATUS.SAVED);
    });
  });

  describe('when the design changed elsewhere (409 DESIGN_CHANGED)', () => {
    it('stops saving and makes the editor read-only, keeping the unsaved changes listed', async () => {
      const { store, api, saver, keys } = await setUp();
      api.answerWith(refusal(409, 'DESIGN_CHANGED', { contentRevision: 7 }));

      typeTitle(store, 'Mine');
      store.deletePhase(keys.p3);
      await settle();

      expect(saver.getState()).toMatchObject({
        status: SAVE_STATUS.CONFLICT,
        pending: true,
        conflict: { contentRevision: 7 },
        message: { messageKey: 'save_design_changed', code: 'DESIGN_CHANGED' }
      });
      expect(store.getState().readOnly).toBe(true);
      expect(unsavedChanges(store.getState().history).map((change) => change.kind)).toEqual(['field-set', 'phase-deleted']);
      // The revision stays the one loaded: nothing was saved.
      expect(store.getState().contentRevision).toBe(3);

      expect(store.duplicatePhase(keys.p1)).toMatchObject({ ok: false, reason: 'read-only' });
      saver.flush();
      await vi.advanceTimersByTimeAsync(DEBOUNCE * 5);
      expect(api.update).toHaveBeenCalledTimes(1);
    });

    it('starts over when the design is loaded again', async () => {
      const { store, api, saver, keys } = await setUp();
      api.answerWith(refusal(409, 'DESIGN_CHANGED', { contentRevision: 7 }));
      store.deletePhase(keys.p3);
      await settle();

      const stored = sampleDesign().document;
      stored.title = 'Saved elsewhere';
      api.getWithTags.mockResolvedValue(designEntry(stored, { contentRevision: 7 }));
      await store.load();

      expect(store.getState()).toMatchObject({ status: EDITOR_STATUS.READY, readOnly: false, contentRevision: 7 });
      expect(saver.getState()).toMatchObject({
        status: SAVE_STATUS.IDLE, conflict: null, message: null, pending: false
      });

      typeTitle(store, 'After reload');
      await vi.advanceTimersByTimeAsync(DEBOUNCE);
      expect(api.update).toHaveBeenCalledTimes(2);
      expect(api.update.mock.calls[1][1].expectedContentRevision).toBe(7);
    });

    it('ignores a save in flight when the design is loaded again', async () => {
      const { store, api, saver, keys } = await setUp();
      const first = deferred();
      api.answerWith(first.promise);
      store.deletePhase(keys.p3);
      await settle();

      await store.load();
      first.resolve({ contentRevision: 4 });
      await settle();
      expect(store.getState().contentRevision).toBe(3);
      expect(saver.getState().status).toBe(SAVE_STATUS.IDLE);
    });
  });

  describe('when a save is refused for another reason', () => {
    it('clears a case that is no longer available and saves without it', async () => {
      const { store, api, saver } = await setUp();
      api.answerWith(refusal(404, 'CASE_NOT_AVAILABLE'));
      typeTitle(store, 'Case gone');
      await vi.advanceTimersByTimeAsync(DEBOUNCE);

      expect(store.getState().columns).toMatchObject({ caseId: null, case: null });
      expect(saver.getState().message).toMatchObject({ messageKey: 'save_design_case_not_available', sticky: true });

      await vi.advanceTimersByTimeAsync(DEBOUNCE);
      expect(api.update).toHaveBeenCalledTimes(2);
      expect(api.update.mock.calls[1][1]).toMatchObject({ caseId: null });
      expect(sentDocument(api).title).toBe('Case gone');
      // What the editor did stays said after the save, until dismissed.
      expect(saver.getState()).toMatchObject({ status: SAVE_STATUS.SAVED, message: { sticky: true } });
      saver.dismissMessage();
      expect(saver.getState().message).toBeNull();
    });

    it('puts back the stored case and language of a design in use, locks them and saves the rest', async () => {
      const { store, api, saver } = await setUp();
      api.answerWith(refusal(409, 'DESIGN_CASE_LOCKED'));
      store.setColumn('languageCode', 'en_US');
      store.setColumn('caseId', { id: 9, title: 'Otro caso' });
      typeTitle(store, 'Kept');
      await vi.advanceTimersByTimeAsync(DEBOUNCE);

      expect(store.getState()).toMatchObject({ columnsLocked: true });
      expect(store.getState().columns).toMatchObject({ caseId: CASE.id, languageCode: 'es_CL' });
      expect(saver.getState().message).toMatchObject({ messageKey: 'design_editor_saving_case_locked', sticky: true });

      await vi.advanceTimersByTimeAsync(DEBOUNCE);
      expect(api.update).toHaveBeenCalledTimes(2);
      expect(api.update.mock.calls[1][1]).toMatchObject({ caseId: CASE.id, languageCode: 'es_CL' });
      expect(sentDocument(api).title).toBe('Kept');
    });

    it('says why a document is refused, and tries again with the next change', async () => {
      const { store, api, saver } = await setUp();
      const errors = [{ code: 'required', path: '/title' }];
      api.answerWith(refusal(400, 'INVALID_DESIGN_DOCUMENT', { errors }));
      typeTitle(store, 'Bad');
      await vi.advanceTimersByTimeAsync(DEBOUNCE);

      expect(saver.getState()).toMatchObject({
        status: SAVE_STATUS.REFUSED,
        pending: true,
        message: { messageKey: 'save_design_invalid_document', tone: 'danger', code: 'INVALID_DESIGN_DOCUMENT', errors }
      });
      await vi.advanceTimersByTimeAsync(DEBOUNCE * 5);
      expect(api.update).toHaveBeenCalledTimes(1);

      typeTitle(store, 'Better');
      await vi.advanceTimersByTimeAsync(DEBOUNCE);
      expect(api.update).toHaveBeenCalledTimes(2);
      expect(saver.getState()).toMatchObject({ status: SAVE_STATUS.SAVED, message: null });
    });

    it('keeps the service errors of INVALID_SERVICE_CONFIGURATION for the fields that show them', async () => {
      const { store, api, saver } = await setUp();
      const errors = [{ serviceId: 'polyadic', path: '/x', code: 'type' }];
      api.answerWith(refusal(400, 'INVALID_SERVICE_CONFIGURATION', { errors, warnings: [] }));
      typeTitle(store, 'Services');
      await vi.advanceTimersByTimeAsync(DEBOUNCE);

      expect(saver.getState().message).toMatchObject({
        messageKey: 'save_design_invalid_service_settings',
        code: 'INVALID_SERVICE_CONFIGURATION',
        errors
      });
    });

    it('does not retry an expired session or a refusal without a code', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const { store, api, saver } = await setUp();
      api.answerWith(new ApiError({ kind: API_ERROR_KINDS.EXPIRED, status: 401 }));
      typeTitle(store, 'Expired');
      await vi.advanceTimersByTimeAsync(DEBOUNCE);

      expect(saver.getState()).toMatchObject({ status: SAVE_STATUS.REFUSED, message: { messageKey: 'save_design_failure' } });
      await vi.advanceTimersByTimeAsync(60000);
      expect(api.update).toHaveBeenCalledTimes(1);
    });
  });

  describe('hasPendingWork()', () => {
    it('is true with unsaved changes or a save in flight', async () => {
      const { store, api, saver } = await setUp();
      expect(saver.hasPendingWork()).toBe(false);
      const first = deferred();
      api.answerWith(first.promise);

      typeTitle(store, 'Pending');
      expect(saver.hasPendingWork()).toBe(true);
      saver.flush();
      await settle();
      expect(saver.hasPendingWork()).toBe(true);
      first.resolve({ contentRevision: 4 });
      await settle();
      expect(saver.hasPendingWork()).toBe(false);
    });
  });

  it('saves nothing once stopped', async () => {
    const { store, api, saver } = await setUp();
    typeTitle(store, 'Stopped');
    saver.stop();
    await vi.advanceTimersByTimeAsync(DEBOUNCE * 2);
    expect(api.update).not.toHaveBeenCalled();
  });
});
