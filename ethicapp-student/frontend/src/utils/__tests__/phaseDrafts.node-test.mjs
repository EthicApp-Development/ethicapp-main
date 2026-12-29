import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DRAFT_OUTCOMES,
  DRAFT_OUTCOMES_KEY_PREFIX,
  PHASE_DRAFTS_KEY_PREFIX,
  createDraftOutcomeStore,
  createPhaseDraftStore,
  draftAnswersOf,
  draftNoteFor,
  draftsOfPhaseItems,
  keepUnsavedDrafts,
  phaseDraftKey,
  sanitizeTaskDrafts,
  unsentDrafts
} from '../phaseDrafts.js';
import { ANSWER_PROBLEMS } from '@ethicapp/shared/participant-items/semanticDifferentialAnswer.js';

const HOUR = 60 * 60 * 1000;
const SCOPE = { userId: 5, sessionId: 7, phaseId: 31 };

// A Storage with the methods the store uses.
function createMemoryStorage(initial = {}) {
  const items = new Map(Object.entries(initial));
  return {
    items,
    get length() {
      return items.size;
    },
    key: (index) => [...items.keys()][index] ?? null,
    getItem: (key) => (items.has(key) ? items.get(key) : null),
    setItem: (key, value) => {
      items.set(key, String(value));
    },
    removeItem: (key) => {
      items.delete(key);
    }
  };
}

function createStore(storage, { start = 1_000_000, ...options } = {}) {
  let current = start;
  const store = createPhaseDraftStore({ getStorage: () => storage, now: () => current, ...options });
  return {
    store,
    advance(ms) {
      current += ms;
    }
  };
}

test('keys drafts by user, session and phase', () => {
  assert.equal(phaseDraftKey(SCOPE), `${PHASE_DRAFTS_KEY_PREFIX}:5:7:31`);
  assert.equal(phaseDraftKey({ userId: 5, sessionId: 7, phaseId: null }), null);
  assert.equal(phaseDraftKey({ userId: 0, sessionId: 7, phaseId: 31 }), null);
  assert.equal(phaseDraftKey({ userId: '5', sessionId: 7, phaseId: 31 }), `${PHASE_DRAFTS_KEY_PREFIX}:5:7:31`);
});

test('keeps only well-formed task drafts', () => {
  assert.deepEqual(sanitizeTaskDrafts({
    3: { value: 2, justification: 'Hola', extra: true },
    4: { value: '2' },
    x: { value: 1 },
    5: null,
    6: { justification: '' }
  }), { 3: { value: 2, justification: 'Hola' }, 6: { justification: '' } });
});

test('saves, restores and removes a phase\'s drafts', () => {
  const storage = createMemoryStorage();
  const { store } = createStore(storage);

  store.save(SCOPE, { 3: { value: 2 }, 4: { justification: 'Borrador' } });
  assert.deepEqual(store.load(SCOPE), { 3: { value: 2 }, 4: { justification: 'Borrador' } });
  assert.deepEqual(store.load({ ...SCOPE, userId: 6 }), {}, 'another user sees nothing');

  store.save(SCOPE, {});
  assert.equal(storage.items.size, 0);
  assert.deepEqual(store.load(SCOPE), {});
});

test('drops drafts not written for the time to live', () => {
  const storage = createMemoryStorage();
  const { store, advance } = createStore(storage, { ttlMs: 24 * HOUR });

  store.save(SCOPE, { 3: { value: 2 } });
  advance(23 * HOUR);
  assert.deepEqual(store.load(SCOPE), { 3: { value: 2 } });

  advance(2 * HOUR);
  assert.deepEqual(store.load(SCOPE), {});
  assert.equal(storage.items.size, 0);
});

test('does not rewrite an unchanged entry, so its age counts from the last change', () => {
  const storage = createMemoryStorage();
  const { store, advance } = createStore(storage, { ttlMs: 10 * HOUR });

  store.save(SCOPE, { 3: { value: 2 } });
  advance(8 * HOUR);
  store.save(SCOPE, { 3: { value: 2 } });
  advance(3 * HOUR);
  assert.deepEqual(store.load(SCOPE), {});
});

test('prunes expired, unreadable and the oldest entries beyond the limit', () => {
  const storage = createMemoryStorage({
    [`${PHASE_DRAFTS_KEY_PREFIX}:5:7:1`]: '{not json',
    'another.app.key': 'kept'
  });
  const { store, advance } = createStore(storage, { ttlMs: 24 * HOUR, maxEntries: 2 });

  store.save({ ...SCOPE, phaseId: 10 }, { 1: { value: 1 } });
  advance(30 * HOUR);
  store.save({ ...SCOPE, phaseId: 11 }, { 1: { value: 1 } });
  advance(HOUR);
  store.save({ ...SCOPE, phaseId: 12 }, { 1: { value: 1 } });
  advance(HOUR);
  store.save({ ...SCOPE, phaseId: 13 }, { 1: { value: 1 } });

  store.prune();

  assert.deepEqual([...storage.items.keys()].sort(), [
    'another.app.key',
    `${PHASE_DRAFTS_KEY_PREFIX}:5:7:12`,
    `${PHASE_DRAFTS_KEY_PREFIX}:5:7:13`
  ]);
});

test('clears every draft on the device and nothing else', () => {
  const storage = createMemoryStorage({ 'another.app.key': 'kept' });
  const { store } = createStore(storage);
  store.save(SCOPE, { 1: { value: 1 } });
  store.save({ ...SCOPE, userId: 9 }, { 1: { value: 1 } });

  store.clearAll();

  assert.deepEqual([...storage.items.keys()], ['another.app.key']);
});

test('keeps nothing and throws nothing when storage is unavailable', () => {
  const blocked = createPhaseDraftStore({
    getStorage: () => {
      throw new Error('SecurityError');
    }
  });
  assert.doesNotThrow(() => blocked.save(SCOPE, { 1: { value: 1 } }));
  assert.deepEqual(blocked.load(SCOPE), {});
  assert.doesNotThrow(() => blocked.prune());
  assert.doesNotThrow(() => blocked.clearAll());

  const missing = createPhaseDraftStore({ getStorage: () => undefined });
  assert.deepEqual(missing.load(SCOPE), {});

  const failing = createPhaseDraftStore({
    getStorage: () => ({
      get length() {
        throw new Error('denied');
      },
      key: () => {
        throw new Error('denied');
      },
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
      removeItem: () => {
        throw new Error('denied');
      }
    })
  });
  assert.doesNotThrow(() => failing.save(SCOPE, { 1: { value: 1 } }));
  assert.deepEqual(failing.load(SCOPE), {});
  assert.doesNotThrow(() => failing.prune());
  assert.doesNotThrow(() => failing.clearAll());
});

// A phase as full_state carries it (#1377): item instances in any order,
// one of a type that keeps no drafts, and the latest response's body.
function sdItem(itemInstanceId, order, definition) {
  return {
    itemInstanceId,
    itemType: 'semantic-differential',
    definitionSchema: 'semantic-differential/v1',
    order,
    definition: {
      q_text: `Item ${itemInstanceId}`,
      l_pole: 'L',
      r_pole: 'R',
      points: 5,
      just_required: false,
      justification_minimum_length_required: false,
      min_just_length: 0,
      ...definition
    }
  };
}

const PHASE = {
  id: 31,
  tasks: [
    sdItem(2, 2, { just_required: true, justification_minimum_length_required: true, min_just_length: 3 }),
    sdItem(1, 1),
    { itemInstanceId: 4, itemType: 'rankable-list', definitionSchema: 'rankable-list/v1', order: 4, definition: {} },
    sdItem(3, 3, { just_required: true })
  ],
  responses: [{ itemInstanceId: 1, iteration: 1, body: { value: 4 } }]
};

test('keeps only the drafts that differ from the stored answers', () => {
  assert.deepEqual(keepUnsavedDrafts(PHASE, {
    1: { value: 4 },
    2: { justification: '   ' },
    3: { value: 2 },
    4: { value: 1 },
    99: { value: 1 }
  }), { 3: { value: 2 } });
});

test('a phase that lists no items yet keeps its drafts as they are', () => {
  assert.deepEqual(keepUnsavedDrafts({ id: 31, tasks: [] }, { 3: { value: 2 } }), { 3: { value: 2 } });
});

test('reads stored answers from the response body, not from v1 names', () => {
  const legacy = { ...PHASE, responses: [{ itemInstanceId: 1, taskId: 1, selection: 4, body: { value: 2 } }] };
  assert.deepEqual(keepUnsavedDrafts(legacy, { 1: { value: 4 } }), { 1: { value: 4 } });
  assert.deepEqual(keepUnsavedDrafts(legacy, { 1: { value: 2 } }), {});
});

test('lists unsent answers in item order, with the body to send and what the server would refuse', () => {
  assert.deepEqual(unsentDrafts(PHASE, {
    1: { value: 5 },
    2: { value: 3, justification: ' dos palabras ' },
    3: { value: 2, justification: 'Porque es justo' },
    4: { value: 1 }
  }), [
    { itemInstanceId: 1, answer: { value: 5, justification: '' }, body: { value: 5 }, problem: null },
    { itemInstanceId: 2, answer: { value: 3, justification: 'dos palabras' }, body: null, problem: ANSWER_PROBLEMS.JUSTIFICATION_TOO_SHORT },
    { itemInstanceId: 3, answer: { value: 2, justification: 'Porque es justo' }, body: { value: 2, justification: 'Porque es justo' }, problem: null }
  ]);

  assert.deepEqual(unsentDrafts(PHASE, { 3: { justification: 'Sin valor' } }), [
    { itemInstanceId: 3, answer: { value: null, justification: 'Sin valor' }, body: null, problem: ANSWER_PROBLEMS.MISSING_VALUE }
  ]);
  assert.deepEqual(unsentDrafts(PHASE, undefined), []);
  assert.deepEqual(unsentDrafts(null, { 1: { value: 2 } }), []);
});

test('only item types with answer rules keep drafts', () => {
  assert.notEqual(draftAnswersOf({ itemType: 'semantic-differential' }), null);
  assert.equal(draftAnswersOf({ itemType: 'rankable-list' }), null);
  assert.equal(draftAnswersOf({ itemType: 'toString' }), null);
  assert.equal(draftAnswersOf(null), null);
});

test('keeps the settled outcomes of a phase, apart from the drafts', () => {
  const storage = createMemoryStorage();
  const drafts = createPhaseDraftStore({ getStorage: () => storage, now: () => 1_000_000 });
  const outcomeStore = createDraftOutcomeStore({ getStorage: () => storage, now: () => 1_000_000 });

  outcomeStore.save(SCOPE, {
    tasks: {
      3: { status: DRAFT_OUTCOMES.SENT, reason: null },
      4: { status: DRAFT_OUTCOMES.SENDING, reason: null },
      5: { status: DRAFT_OUTCOMES.KEPT, reason: 'missingJustification' }
    },
    final: true,
    dismissed: false
  });

  assert.deepEqual(outcomeStore.load(SCOPE), {
    tasks: {
      3: { status: DRAFT_OUTCOMES.SENT, reason: null },
      5: { status: DRAFT_OUTCOMES.KEPT, reason: 'missingJustification' }
    },
    final: true,
    dismissed: false
  });
  assert.ok(storage.items.has(`${DRAFT_OUTCOMES_KEY_PREFIX}:5:7:31`));
  assert.deepEqual(drafts.load(SCOPE), {}, 'the drafts store does not read outcomes');

  drafts.prune();
  assert.ok(storage.items.has(`${DRAFT_OUTCOMES_KEY_PREFIX}:5:7:31`), 'nor prunes them');

  outcomeStore.save(SCOPE, { tasks: { 4: { status: DRAFT_OUTCOMES.SENDING } }, final: true });
  assert.equal(outcomeStore.load(SCOPE), null, 'nothing settled removes the entry');
  assert.equal(storage.items.size, 0);
});

test('outcomes expire with the drafts\' time to live and go with clearAll', () => {
  const storage = createMemoryStorage();
  let current = 1_000_000;
  const outcomeStore = createDraftOutcomeStore({ getStorage: () => storage, now: () => current, ttlMs: HOUR });

  outcomeStore.save(SCOPE, { tasks: { 3: { status: DRAFT_OUTCOMES.SENT } }, final: true });
  current += 2 * HOUR;
  assert.equal(outcomeStore.load(SCOPE), null);

  outcomeStore.save(SCOPE, { tasks: { 3: { status: DRAFT_OUTCOMES.SENT } }, final: true });
  outcomeStore.clearAll();
  assert.equal(storage.items.size, 0);
});

test('says what became of a task\'s draft', () => {
  const sent = { status: DRAFT_OUTCOMES.SENT };
  const kept = { status: DRAFT_OUTCOMES.KEPT, reason: 'missingJustification' };
  const incomplete = { problem: ANSWER_PROBLEMS.MISSING_JUSTIFICATION };
  const complete = { problem: null };

  assert.deepEqual(draftNoteFor({ outcome: { status: DRAFT_OUTCOMES.SENDING }, unsent: complete, phaseOver: true }), {
    kind: 'sending',
    problem: null
  });
  assert.deepEqual(draftNoteFor({ outcome: sent, unsent: undefined, phaseOver: true }), { kind: 'sent', problem: null });
  assert.deepEqual(draftNoteFor({ outcome: sent, unsent: undefined, phaseOver: false }), { kind: 'sent', problem: null });
  assert.equal(draftNoteFor({ outcome: sent, unsent: complete, phaseOver: false }), null, 'edited again since');
  assert.deepEqual(draftNoteFor({ outcome: undefined, unsent: incomplete, phaseOver: true }), {
    kind: 'kept',
    problem: ANSWER_PROBLEMS.MISSING_JUSTIFICATION
  });
  assert.deepEqual(draftNoteFor({ outcome: kept, unsent: incomplete, phaseOver: false }), {
    kind: 'open',
    problem: ANSWER_PROBLEMS.MISSING_JUSTIFICATION
  });
  assert.equal(draftNoteFor({ outcome: undefined, unsent: incomplete, phaseOver: false }), null, 'still at work');
  assert.equal(draftNoteFor({ outcome: kept, unsent: undefined, phaseOver: false }), null, 'submitted since');
});

test('after a restart only the drafts of the phase\'s new instances are kept (epic #1414)', () => {
  const sd = (itemInstanceId, order) => ({
    itemInstanceId,
    itemType: 'semantic-differential',
    definitionSchema: 'semantic-differential/v1',
    order,
    definition: { q_text: 'Q', points: 5 }
  });
  const restarted = { id: 31, tasks: [sd(351, 1), sd(352, 2)], responses: [] };
  const drafts = { 311: { value: 2 }, 312: { justification: 'old' }, 352: { value: 4, justification: 'new' } };

  assert.deepEqual(draftsOfPhaseItems(restarted, drafts), { 352: { value: 4, justification: 'new' } });
  // Unlike keepUnsavedDrafts, a phase without items keeps none.
  assert.deepEqual(draftsOfPhaseItems({ id: 31, tasks: [] }, drafts), {});
  assert.deepEqual(draftsOfPhaseItems(restarted, undefined), {});
});
