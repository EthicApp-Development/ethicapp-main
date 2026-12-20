import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { TEST_ACCOUNT_ERRORS, createTestAccountService } from '../test-account.service.js';

const STUDENT = Object.freeze({ id: 22, role: 'A', anonymized_at: null });

function summarize(text) {
  const normalized = text.replace(/\s+/g, ' ').trim();

  if (/^(BEGIN|COMMIT|ROLLBACK)$/.test(normalized)) {
    return normalized;
  }
  if (/^SELECT id, role, anonymized_at FROM users WHERE id = \$1 FOR UPDATE$/.test(normalized)) {
    return 'SELECT user FOR UPDATE';
  }
  if (/^UPDATE users SET is_test_account = \$1 WHERE id = \$2$/.test(normalized)) {
    return 'UPDATE users';
  }
  if (normalized.startsWith('INSERT INTO admin_audit_events')) {
    return 'INSERT audit';
  }
  return normalized;
}

// A pool whose dedicated client answers the account lookup with `user`
// (null for a missing account) and fails the statement named by `failOn`.
// Statements sent to the pool itself are recorded apart.
function createFakePool({ user = STUDENT, failOn = null } = {}) {
  const clientCalls = [];
  const poolCalls = [];
  let released = 0;

  function answer(text, params, calls) {
    const step = summarize(text);
    calls.push({ step, params });

    if (step === failOn) {
      throw Object.assign(new Error('deadlock detected'), { code: '40P01' });
    }
    if (step === 'SELECT user FOR UPDATE') {
      return user ? { rowCount: 1, rows: [user] } : { rowCount: 0, rows: [] };
    }
    if (step === 'INSERT audit') {
      return { rows: [{ id: '1', occurred_at: '2026-12-20T12:00:00.000Z' }] };
    }
    return { rowCount: 1, rows: [] };
  }

  return {
    clientCalls,
    poolCalls,
    get released() {
      return released;
    },
    async connect() {
      return {
        query: async (text, params) => answer(text, params, clientCalls),
        release: () => {
          released += 1;
        }
      };
    },
    async query(text, params) {
      return answer(text, params, poolCalls);
    }
  };
}

const silentLogger = { error: () => {} };

function service(pool) {
  return createTestAccountService({ pool, logger: silentLogger });
}

describe('test account service (#1335)', () => {
  for (const [label, user] of [
    ['a student', STUDENT],
    ['a teacher', { ...STUDENT, role: 'P' }]
  ]) {
    it(`marks ${label} and records the action with the role, in one transaction`, async () => {
      const pool = createFakePool({ user });

      const result = await service(pool).setTestAccount({ adminUserId: 7, userId: '22', isTestAccount: true });

      assert.deepEqual(result, { id: 22, isTestAccount: true });
      assert.deepEqual(pool.clientCalls.map((call) => call.step), [
        'BEGIN',
        'SELECT user FOR UPDATE',
        'UPDATE users',
        'INSERT audit',
        'COMMIT'
      ]);
      assert.deepEqual(pool.clientCalls[1].params, [22]);
      assert.deepEqual(pool.clientCalls[2].params, [true, 22]);
      assert.deepEqual(pool.clientCalls[3].params, [7, 'account.test_mark', 22, 'succeeded', null, user.role]);
      assert.equal(pool.poolCalls.length, 0);
      assert.equal(pool.released, 1);
    });
  }

  it('unmarks an account and records account.test_unmark', async () => {
    const pool = createFakePool();

    const result = await service(pool).setTestAccount({ adminUserId: 7, userId: 22, isTestAccount: false });

    assert.deepEqual(result, { id: 22, isTestAccount: false });
    assert.deepEqual(pool.clientCalls[2].params, [false, 22]);
    assert.deepEqual(pool.clientCalls[3].params, [7, 'account.test_unmark', 22, 'succeeded', null, 'A']);
  });

  for (const [label, user, code] of [
    ['an administrator account', { ...STUDENT, role: 'S' }, TEST_ACCOUNT_ERRORS.roleNotAllowed],
    ['an account without a role', { ...STUDENT, role: null }, TEST_ACCOUNT_ERRORS.roleNotAllowed],
    ['an anonymized account', { ...STUDENT, anonymized_at: '2026-07-01T03:00:00Z' }, TEST_ACCOUNT_ERRORS.accountAnonymized]
  ]) {
    it(`refuses ${label}, records the refusal and changes nothing`, async () => {
      const pool = createFakePool({ user });

      await assert.rejects(
        service(pool).setTestAccount({ adminUserId: 7, userId: 22, isTestAccount: true }),
        { code }
      );

      assert.deepEqual(pool.clientCalls.map((call) => call.step), [
        'BEGIN',
        'SELECT user FOR UPDATE',
        'INSERT audit',
        'COMMIT'
      ]);
      assert.deepEqual(
        pool.clientCalls[2].params,
        [7, 'account.test_mark', 22, 'refused', code, user.role]
      );
      assert.equal(pool.poolCalls.length, 0);
    });
  }

  it('answers USER_NOT_FOUND for a missing account without recording it', async () => {
    const pool = createFakePool({ user: null });

    await assert.rejects(
      service(pool).setTestAccount({ adminUserId: 7, userId: 404, isTestAccount: true }),
      { code: TEST_ACCOUNT_ERRORS.userNotFound }
    );

    assert.deepEqual(pool.clientCalls.map((call) => call.step), ['BEGIN', 'SELECT user FOR UPDATE', 'ROLLBACK']);
    assert.equal(pool.poolCalls.length, 0);
  });

  for (const [label, input, code] of [
    ['an invalid id', { userId: 'abc', isTestAccount: true }, TEST_ACCOUNT_ERRORS.invalidUserId],
    ['an id out of range', { userId: 2147483648, isTestAccount: true }, TEST_ACCOUNT_ERRORS.invalidUserId],
    ['a value that is not a boolean', { userId: 22, isTestAccount: 'true' }, TEST_ACCOUNT_ERRORS.invalidTestAccountValue]
  ]) {
    it(`rejects ${label} without touching the database`, async () => {
      const pool = createFakePool();

      await assert.rejects(service(pool).setTestAccount({ adminUserId: 7, ...input }), { code });

      assert.equal(pool.clientCalls.length, 0);
      assert.equal(pool.poolCalls.length, 0);
    });
  }

  it('rolls back on a failure and records it apart, best effort', async () => {
    const pool = createFakePool({ failOn: 'UPDATE users' });

    await assert.rejects(
      service(pool).setTestAccount({ adminUserId: 7, userId: 22, isTestAccount: true }),
      { code: '40P01' }
    );

    assert.deepEqual(pool.clientCalls.map((call) => call.step), [
      'BEGIN',
      'SELECT user FOR UPDATE',
      'UPDATE users',
      'ROLLBACK'
    ]);
    assert.deepEqual(pool.poolCalls.map((call) => call.step), ['INSERT audit']);
    assert.deepEqual(pool.poolCalls[0].params, [7, 'account.test_mark', 22, 'failed', 'UNEXPECTED_ERROR', 'A']);
    assert.equal(pool.released, 1);
  });
});
