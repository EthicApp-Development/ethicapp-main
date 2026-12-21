import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  ACCOUNT_FORGETTING_ERRORS,
  FORGETTING_PROCESS_NAME,
  createAccountForgettingService
} from '../account-forgetting.service.js';

const STORED_EMAIL = 'Pat@Example.com';

const STUDENT = Object.freeze({
  id: 22,
  mail: STORED_EMAIL,
  role: 'A',
  anonymized_at: null
});

const silentLogger = { error() {}, info() {} };

function summarize(text) {
  const sql = text.replace(/\s+/g, ' ').trim();
  const steps = [
    [/^(BEGIN|COMMIT|ROLLBACK)$/, sql],
    [/^SELECT id, mail, role, active, anonymized_at FROM users .* FOR UPDATE$/, 'SELECT target FOR UPDATE'],
    [/^INSERT INTO student_anonymization_runs/, 'INSERT run'],
    [/^INSERT INTO student_anonymization_events/, 'INSERT event'],
    [/^SELECT id, mail, profile_image_path, profile_image_topbar_path, is_test_account FROM users WHERE id = \$1 AND role = \$2/, 'SELECT student FOR UPDATE'],
    [/^SELECT tmid AS group_id, content FROM differential_chat/, 'SELECT authored messages'],
    [/^UPDATE differential_selection/, 'UPDATE differential_selection'],
    [/^UPDATE differential_chat/, 'UPDATE differential_chat'],
    [/^UPDATE chat SET/, 'UPDATE chat'],
    [/^UPDATE actor_selection/, 'UPDATE actor_selection'],
    [/^WITH redacted AS .* UPDATE responses AS response SET body/, 'UPDATE responses'],
    [/^UPDATE chat_messages SET/, 'UPDATE chat_messages'],
    [/^SELECT id, raw_payload/, 'SELECT external results'],
    [/^SELECT id, outbound_payload/, 'SELECT external jobs'],
    [/^UPDATE sesusers/, 'UPDATE sesusers'],
    [/^DELETE FROM pass_reset/, 'DELETE pass_reset'],
    [/^DELETE FROM user_passkeys/, 'DELETE passkeys'],
    [/^UPDATE users SET name/, 'UPDATE users'],
    [/^LOCK TABLE takeout_requests IN SHARE ROW EXCLUSIVE MODE$/, 'LOCK takeouts'],
    [/^DELETE FROM takeout_requests WHERE user_id = \$1/, 'DELETE takeouts'],
    [/^WITH account_sessions AS/, 'SELECT takeout owners'],
    [/^WITH target AS .* UPDATE takeout_requests/, 'EXPIRE takeouts'],
    [/^INSERT INTO upload_deletion_requests/, 'INSERT upload deletions'],
    [/^INSERT INTO user_erasure_requests/, 'INSERT erasure requests'],
    [/^UPDATE student_anonymization_events SET status = 'succeeded'/, 'UPDATE event succeeded'],
    [/^UPDATE student_anonymization_runs/, 'UPDATE run'],
    [/^INSERT INTO admin_audit_events/, 'INSERT audit']
  ];
  const match = steps.find(([pattern]) => pattern.test(sql));
  return match ? match[1] : sql;
}

const PACKAGE = '0b5a1c9e-1111-4a2b-8c3d-000000000001';

function createFakePool({ user = STUDENT, failOn = null, takeoutOwners = [] } = {}) {
  const clientCalls = [];
  const poolCalls = [];
  let released = 0;

  function answer(text, params, calls) {
    const step = summarize(text);
    calls.push({ step, params });

    if (step === failOn) {
      throw Object.assign(new Error('deadlock detected'), { code: '40P01' });
    }
    if (step === 'SELECT target FOR UPDATE') {
      return user ? { rowCount: 1, rows: [user] } : { rowCount: 0, rows: [] };
    }
    if (step === 'SELECT student FOR UPDATE') {
      return { rowCount: 1, rows: [{ id: user.id, mail: user.mail }] };
    }
    if (step === 'INSERT run') {
      return { rowCount: 1, rows: [{ id: '91' }] };
    }
    if (step === 'SELECT external results' || step === 'SELECT external jobs') {
      return { rowCount: 0, rows: [] };
    }
    if (step === 'INSERT audit') {
      return { rows: [{ id: '1', occurred_at: '2026-10-29T12:00:00.000Z' }] };
    }
    if (step === 'SELECT takeout owners') {
      return { rows: takeoutOwners.map((id) => ({ owner_id: id })) };
    }
    if (step === 'EXPIRE takeouts') {
      return { rows: params[0].map((id) => ({ id: `r${id}`, user_id: id, file_path: `takeouts/${id}/${PACKAGE}.zip` })) };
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

function steps(calls) {
  return calls.map((call) => call.step);
}

function auditParams(calls) {
  return calls.filter((call) => call.step === 'INSERT audit').map((call) => call.params);
}

describe('forgetStudent', () => {
  it('expires the packages of the teachers whose activities hold the student, inside the transaction (#1304)', async () => {
    const pool = createFakePool({ takeoutOwners: [31, 12] });
    const service = createAccountForgettingService({ pool, env: {}, logger: silentLogger });

    await service.forgetStudent({ adminUserId: 7, userId: 22, expectedEmail: STORED_EMAIL });

    const order = steps(pool.clientCalls);
    assert.deepEqual(order.slice(order.indexOf('UPDATE users') + 1, order.indexOf('INSERT erasure requests')), [
      'LOCK takeouts',
      'DELETE takeouts',
      'SELECT takeout owners',
      'EXPIRE takeouts',
      'INSERT upload deletions'
    ]);
    assert.deepEqual(pool.clientCalls.find((entry) => entry.step === 'EXPIRE takeouts').params, [[12, 31]]);
    assert.deepEqual(pool.clientCalls.find((entry) => entry.step === 'INSERT upload deletions').params, [
      22,
      [`takeouts/12/${PACKAGE}.zip`, `takeouts/31/${PACKAGE}.zip`],
      [false, false],
      [0, 0],
      91
    ]);
    assert.equal(order.at(-1), 'COMMIT');
  });

  it('anonymizes the student, records the run, the erasure requests and the audit row in one transaction', async () => {
    const pool = createFakePool();
    const service = createAccountForgettingService({ pool, env: {}, logger: silentLogger });

    const result = await service.forgetStudent({ adminUserId: 7, userId: '22', expectedEmail: ' pat@example.COM ' });

    assert.deepEqual(result, {
      id: 22,
      status: 'anonymized',
      runId: 91,
      erasureRequests: [
        { serviceId: 'argumentation-tutor', status: 'pending', attempts: 0 },
        { serviceId: 'polyadic-agent', status: 'pending', attempts: 0 }
      ]
    });
    assert.deepEqual(steps(pool.clientCalls), [
      'BEGIN',
      'SELECT target FOR UPDATE',
      'INSERT run',
      'INSERT event',
      'SELECT student FOR UPDATE',
      'SELECT authored messages',
      'UPDATE differential_selection',
      'UPDATE differential_chat',
      'UPDATE chat',
      'UPDATE actor_selection',
      // The generic model's responses and chat messages (#1370).
      'UPDATE responses',
      'UPDATE chat_messages',
      'SELECT external results',
      'SELECT external jobs',
      'UPDATE sesusers',
      'DELETE pass_reset',
      'DELETE passkeys',
      'UPDATE users',
      'LOCK takeouts',
      'DELETE takeouts',
      'SELECT takeout owners',
      'INSERT erasure requests',
      'UPDATE event succeeded',
      'UPDATE run',
      'INSERT audit',
      'COMMIT'
    ]);

    const run = pool.clientCalls.find((call) => call.step === 'INSERT run');
    assert.deepEqual(run.params, [false, '******', 'A', 1, 'admin-user:7', FORGETTING_PROCESS_NAME]);
    const finalized = pool.clientCalls.find((call) => call.step === 'UPDATE run');
    // A forgetting skips no test account: it is an explicit request (#1335).
    assert.deepEqual(finalized.params, ['completed', 1, 0, 0, 91]);
    assert.deepEqual(auditParams(pool.clientCalls), [[7, 'account.forget', 22, 'succeeded', null, 'A']]);
    assert.equal(pool.released, 1);
    assert.deepEqual(pool.poolCalls, []);
  });

  it('uses the placeholder configured for the scheduled job', async () => {
    const pool = createFakePool();
    const service = createAccountForgettingService({
      pool,
      env: { STUDENT_ANONYMIZATION_PLACEHOLDER_TEXT: '[erased]' },
      logger: silentLogger
    });

    await service.forgetStudent({ adminUserId: 7, userId: 22, expectedEmail: STORED_EMAIL });

    const chat = pool.clientCalls.find((call) => call.step === 'UPDATE chat');
    assert.deepEqual(chat.params, ['[erased]', 22]);
    const messages = pool.clientCalls.find((call) => call.step === 'UPDATE chat_messages');
    assert.deepEqual(messages.params, ['[erased]', 22]);
    const responses = pool.clientCalls.find((call) => call.step === 'UPDATE responses');
    assert.deepEqual(responses.params.slice(0, 2), ['[erased]', 22]);
  });

  for (const [label, user, expectedEmail, code] of [
    ['an anonymized account', { ...STUDENT, anonymized_at: '2026-01-01T00:00:00Z' }, STORED_EMAIL,
      ACCOUNT_FORGETTING_ERRORS.accountAnonymized],
    ['a teacher', { ...STUDENT, role: 'P' }, STORED_EMAIL, ACCOUNT_FORGETTING_ERRORS.notAStudent],
    ['an administrator', { ...STUDENT, role: 'S' }, STORED_EMAIL, ACCOUNT_FORGETTING_ERRORS.notAStudent],
    ['an account whose email changed', STUDENT, 'other@example.com', ACCOUNT_FORGETTING_ERRORS.accountChanged],
    ['a request without the expected email', STUDENT, null, ACCOUNT_FORGETTING_ERRORS.accountChanged]
  ]) {
    it(`refuses ${label}, changes nothing and records the refusal`, async () => {
      const pool = createFakePool({ user });
      const service = createAccountForgettingService({ pool, env: {}, logger: silentLogger });

      await assert.rejects(
        service.forgetStudent({ adminUserId: 7, userId: 22, expectedEmail }),
        { code }
      );

      assert.deepEqual(steps(pool.clientCalls), ['BEGIN', 'SELECT target FOR UPDATE', 'INSERT audit', 'COMMIT']);
      assert.deepEqual(auditParams(pool.clientCalls), [[7, 'account.forget', 22, 'refused', code, 'A']]);
    });
  }

  it('reports a missing account without recording anything', async () => {
    const pool = createFakePool({ user: null });
    const service = createAccountForgettingService({ pool, env: {}, logger: silentLogger });

    await assert.rejects(
      service.forgetStudent({ adminUserId: 7, userId: 22, expectedEmail: STORED_EMAIL }),
      { code: ACCOUNT_FORGETTING_ERRORS.userNotFound }
    );

    assert.deepEqual(steps(pool.clientCalls), ['BEGIN', 'SELECT target FOR UPDATE', 'ROLLBACK']);
    assert.deepEqual(pool.poolCalls, []);
  });

  it('rejects an invalid id before touching the database', async () => {
    const pool = createFakePool();
    const service = createAccountForgettingService({ pool, env: {}, logger: silentLogger });

    await assert.rejects(
      service.forgetStudent({ adminUserId: 7, userId: 'abc', expectedEmail: STORED_EMAIL }),
      { code: ACCOUNT_FORGETTING_ERRORS.invalidUserId }
    );
    assert.deepEqual(pool.clientCalls, []);
  });

  it('rolls everything back on a failure and records it apart, best effort', async () => {
    const pool = createFakePool({ failOn: 'INSERT erasure requests' });
    const service = createAccountForgettingService({ pool, env: {}, logger: silentLogger });

    await assert.rejects(
      service.forgetStudent({ adminUserId: 7, userId: 22, expectedEmail: STORED_EMAIL }),
      { code: '40P01' }
    );

    assert.equal(steps(pool.clientCalls).at(-1), 'ROLLBACK');
    assert.equal(steps(pool.clientCalls).includes('COMMIT'), false);
    assert.deepEqual(auditParams(pool.poolCalls), [[7, 'account.forget', 22, 'failed', 'UNEXPECTED_ERROR', 'A']]);
    assert.equal(pool.released, 1);
  });
});
