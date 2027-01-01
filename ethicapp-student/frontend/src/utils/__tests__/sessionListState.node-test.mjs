import assert from 'node:assert/strict';
import test from 'node:test';
import {
  currentSessionListPage,
  nextSessionListPage,
  sessionListAnswer,
  sessionListPageKey,
  sessionListView
} from '../sessionListState.js';

const t = (key) => key;
const sessions = [{ id: 1 }, { id: 2 }];

test('a signed-out list shows nothing, neither loading nor failed', () => {
  const answer = sessionListAnswer({ refreshKey: 0, t }, { data: sessions });

  assert.deepEqual(sessionListView(answer, { isAuthenticated: false, refreshKey: 0, t }), {
    sessions: [],
    loading: false,
    error: ''
  });
});

test('a signed-in list loads until the answer to its request arrives', () => {
  assert.deepEqual(sessionListView(null, { isAuthenticated: true, refreshKey: 0, t }), {
    sessions: [],
    loading: true,
    error: ''
  });

  const answer = sessionListAnswer({ refreshKey: 0, t }, { data: sessions });
  assert.deepEqual(sessionListView(answer, { isAuthenticated: true, refreshKey: 0, t }), {
    sessions,
    loading: false,
    error: ''
  });
});

test('a reload, or another language, loads again and hides the previous answer', () => {
  const answer = sessionListAnswer({ refreshKey: 0, t }, { data: sessions });

  assert.equal(sessionListView(answer, { isAuthenticated: true, refreshKey: 1, t }).loading, true);
  assert.deepEqual(sessionListView(answer, { isAuthenticated: true, refreshKey: 1, t }).sessions, []);
  assert.equal(sessionListView(answer, { isAuthenticated: true, refreshKey: 0, t: (key) => `es:${key}` }).loading, true);
});

test('a failed read shows its message and no sessions; data that is not a list shows none', () => {
  const failed = sessionListAnswer({ refreshKey: 2, t }, { error: 'Could not load' });
  assert.deepEqual(sessionListView(failed, { isAuthenticated: true, refreshKey: 2, t }), {
    sessions: [],
    loading: false,
    error: 'Could not load'
  });

  const odd = sessionListAnswer({ refreshKey: 2, t }, { data: { rows: sessions } });
  assert.deepEqual(sessionListView(odd, { isAuthenticated: true, refreshKey: 2, t }).sessions, []);
});

test('the page chosen holds until the list reloads or is shown another way', () => {
  const key = sessionListPageKey({ refreshKey: 0, isAuthenticated: true, enablePagination: true, pageSize: 10 });
  let pageState = { key, page: 1 };

  pageState = nextSessionListPage(pageState, key, 3);
  assert.equal(currentSessionListPage(pageState, key), 3);
  pageState = nextSessionListPage(pageState, key, (page) => page - 1);
  assert.equal(currentSessionListPage(pageState, key), 2);

  const reloaded = sessionListPageKey({ refreshKey: 1, isAuthenticated: true, enablePagination: true, pageSize: 10 });
  assert.notEqual(reloaded, key);
  assert.equal(currentSessionListPage(pageState, reloaded), 1);
  assert.equal(currentSessionListPage(nextSessionListPage(pageState, reloaded, (page) => page + 1), reloaded), 2,
    'a step from a stale page starts from the first page');

  const shown = { refreshKey: 0, isAuthenticated: true, enablePagination: true, pageSize: 10 };
  assert.notEqual(sessionListPageKey({ ...shown, pageSize: 20 }), key);
  assert.notEqual(sessionListPageKey({ ...shown, isAuthenticated: false }), key);
  assert.notEqual(sessionListPageKey({ refreshKey: 0, isAuthenticated: true, limit: 2 }), key);
});
