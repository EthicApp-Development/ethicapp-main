// Integration tests for test accounts (V53, #1335), against a real
// PostgreSQL database with migrations V1-V53 applied: the column and its
// check, marking and unmarking from the console with its audit rows, the
// list filter, the scheduled student anonymization, which never selects a
// marked account, and forgetting a marked account from the console, which
// still works.
//
// Run with `npm run test:integration`, setting ETHICAPP_INTEGRATION_DATABASE_URL
// to a disposable database. The tests insert accounts, anonymization runs
// and audit events, and never remove them. The scheduled job runs as a dry
// run, which changes no account, since the database is shared with the other
// suites.

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import pg from 'pg';

import { createAccountForgettingService } from '../account-forgetting.service.js';
import { createTestAccountService } from '../test-account.service.js';
import { getUserById, listUsers } from '../user.service.js';
import {
  anonymizeStudentAccount,
  createAnonymizationRun,
  runStudentAnonymization
} from '../../helpers/student-anonymization-helper.js';

const DATABASE_URL = process.env.ETHICAPP_INTEGRATION_DATABASE_URL;
const SKIP_REASON = DATABASE_URL
  ? false
  : 'ETHICAPP_INTEGRATION_DATABASE_URL is not set; integration tests skipped.';

if (SKIP_REASON) {
  console.warn(SKIP_REASON);
}

const ADMIN_USER_ID = 1;
const PLACEHOLDER = '******';
const silentLogger = { info: () => {}, error: () => {} };

let pool = null;

function getPool() {
  pool ??= new pg.Pool({ connectionString: DATABASE_URL, max: 4 });
  return pool;
}

async function query(sql, params = []) {
  return (await getPool().query(sql, params)).rows;
}

test.after(async () => {
  await pool?.end();
});

async function insertUser({ role = 'A', isTestAccount = false, anonymized = false } = {}) {
  const mail = `it-1335-${randomUUID()}@example.com`;
  const [row] = await query(
    `
      INSERT INTO users (name, firstname, lastname, mail, role, active, email_confirmed,
                         password_bcrypt, is_test_account, anonymized_at)
      VALUES ('Test Trainee', 'Test', 'Trainee', $1, $2, true, true, 'bcrypt-hash', $3,
              CASE WHEN $4 THEN NOW() END)
      RETURNING id, mail
    `,
    [mail, role, isTestAccount, anonymized]
  );
  return row;
}

async function userRow(userId) {
  const [row] = await query(
    'SELECT mail, role, active, is_test_account, anonymized_at FROM users WHERE id = $1',
    [userId]
  );
  return row;
}

async function auditEventsFor(userId) {
  return query(
    `
      SELECT admin_user_id, action, target_user_id, outcome, reason_code, target_role
      FROM admin_audit_events
      WHERE target_user_id = $1
      ORDER BY id
    `,
    [userId]
  );
}

function testAccountService() {
  return createTestAccountService({ pool: getPool(), logger: silentLogger });
}

test('V53: accounts are not test accounts by default', { skip: SKIP_REASON }, async () => {
  const mail = `it-1335-${randomUUID()}@example.com`;
  const [row] = await query(
    "INSERT INTO users (name, mail, role) VALUES ('Default', $1, 'A') RETURNING is_test_account",
    [mail]
  );
  assert.equal(row.is_test_account, false);

  const [column] = await query(
    `
      SELECT is_nullable, column_default
      FROM information_schema.columns
      WHERE table_name = 'users' AND column_name = 'is_test_account'
    `
  );
  assert.deepEqual(column, { is_nullable: 'NO', column_default: 'false' });
});

test('V53: only students and teachers can be test accounts', { skip: SKIP_REASON }, async () => {
  const student = await insertUser({ role: 'A', isTestAccount: true });
  const teacher = await insertUser({ role: 'P', isTestAccount: true });
  assert.equal((await userRow(student.id)).is_test_account, true);
  assert.equal((await userRow(teacher.id)).is_test_account, true);

  // A marked account can move between student and teacher.
  await query("UPDATE users SET role = 'P' WHERE id = $1", [student.id]);
  assert.equal((await userRow(student.id)).role, 'P');

  for (const role of ['S', null]) {
    await assert.rejects(
      insertUser({ role, isTestAccount: true }),
      { code: '23514', constraint: 'users_test_account_role_check' },
      String(role)
    );
  }

  await assert.rejects(
    query("UPDATE users SET role = 'S' WHERE id = $1", [teacher.id]),
    { code: '23514', constraint: 'users_test_account_role_check' }
  );
  const admin = await insertUser({ role: 'S' });
  await assert.rejects(
    query('UPDATE users SET is_test_account = true WHERE id = $1', [admin.id]),
    { code: '23514', constraint: 'users_test_account_role_check' }
  );
});

test('#1335: an administrator marks and unmarks a student and a teacher, and each change is audited', {
  skip: SKIP_REASON
}, async () => {
  for (const role of ['A', 'P']) {
    const user = await insertUser({ role });

    assert.deepEqual(
      await testAccountService().setTestAccount({ adminUserId: ADMIN_USER_ID, userId: user.id, isTestAccount: true }),
      { id: user.id, isTestAccount: true }
    );
    assert.equal((await userRow(user.id)).is_test_account, true);
    assert.equal((await getUserById(user.id, { queryFn: (sql, params) => getPool().query(sql, params) })).isTestAccount, true);

    assert.deepEqual(
      await testAccountService().setTestAccount({ adminUserId: ADMIN_USER_ID, userId: user.id, isTestAccount: false }),
      { id: user.id, isTestAccount: false }
    );
    assert.equal((await userRow(user.id)).is_test_account, false);

    assert.deepEqual(await auditEventsFor(user.id), [
      {
        admin_user_id: ADMIN_USER_ID,
        action: 'account.test_mark',
        target_user_id: user.id,
        outcome: 'succeeded',
        reason_code: null,
        target_role: role
      },
      {
        admin_user_id: ADMIN_USER_ID,
        action: 'account.test_unmark',
        target_user_id: user.id,
        outcome: 'succeeded',
        reason_code: null,
        target_role: role
      }
    ]);
  }
});

test('#1335: administrator and anonymized accounts are refused, unchanged, and the refusal is audited', {
  skip: SKIP_REASON
}, async () => {
  for (const [state, code, targetRole] of [
    [{ role: 'S' }, 'TEST_ACCOUNT_ROLE_NOT_ALLOWED', 'S'],
    [{ role: 'A', anonymized: true }, 'ACCOUNT_ANONYMIZED', 'A']
  ]) {
    const user = await insertUser(state);

    await assert.rejects(
      testAccountService().setTestAccount({ adminUserId: ADMIN_USER_ID, userId: user.id, isTestAccount: true }),
      { code }
    );

    assert.equal((await userRow(user.id)).is_test_account, false);
    assert.deepEqual(await auditEventsFor(user.id), [{
      admin_user_id: ADMIN_USER_ID,
      action: 'account.test_mark',
      target_user_id: user.id,
      outcome: 'refused',
      reason_code: code,
      target_role: targetRole
    }]);
  }

  await assert.rejects(
    testAccountService().setTestAccount({ adminUserId: ADMIN_USER_ID, userId: 2147483647, isTestAccount: true }),
    { code: 'USER_NOT_FOUND' }
  );
});

test('#1335: the users list shows the mark and filters by it', { skip: SKIP_REASON }, async () => {
  const marker = randomUUID();
  const queryFn = (sql, params) => getPool().query(sql, params);
  const insertNamed = async (isTestAccount) => {
    const [row] = await query(
      `
        INSERT INTO users (name, firstname, lastname, mail, role, is_test_account)
        VALUES ('Listed', 'Listed', $1, $2, 'A', $3)
        RETURNING id
      `,
      [marker, `it-1335-${randomUUID()}@example.com`, isTestAccount]
    );
    return row.id;
  };
  const markedId = await insertNamed(true);
  const unmarkedId = await insertNamed(false);

  const all = await listUsers({ keywords: marker }, { queryFn });
  assert.deepEqual(
    all.items.map((item) => [item.id, item.isTestAccount]).sort((a, b) => a[0] - b[0]),
    [[markedId, true], [unmarkedId, false]]
  );

  const onlyTest = await listUsers({ keywords: marker, testAccount: 'true' }, { queryFn });
  assert.deepEqual(onlyTest.items.map((item) => item.id), [markedId]);
  assert.equal(onlyTest.total, 1);

  const withoutTest = await listUsers({ keywords: marker, testAccount: 'false' }, { queryFn });
  assert.deepEqual(withoutTest.items.map((item) => item.id), [unmarkedId]);
});

test('#1335: the scheduled anonymization never selects a marked student and counts it in its run summary', {
  skip: SKIP_REASON
}, async () => {
  const marked = await insertUser({ role: 'A', isTestAccount: true });
  const unmarked = await insertUser({ role: 'A' });
  const [{ expected }] = await query(
    `
      SELECT count(*)::int AS expected
      FROM users
      WHERE role = 'A' AND anonymized_at IS NULL AND is_test_account = true
    `
  );
  assert.ok(expected >= 1);

  const result = await runStudentAnonymization({
    pool: getPool(),
    options: { dryRun: true, placeholderText: PLACEHOLDER, processName: 'it-1335' },
    logger: silentLogger
  });

  assert.equal(result.skippedTestAccounts, expected);
  const [run] = await query(
    'SELECT status, dry_run, total_accounts, skipped_test_accounts FROM student_anonymization_runs WHERE id = $1',
    [result.runId]
  );
  assert.equal(run.status, 'completed');
  assert.equal(run.dry_run, true);
  assert.equal(run.skipped_test_accounts, expected);
  assert.equal(run.total_accounts, result.total);

  const events = await query(
    'SELECT user_id FROM student_anonymization_events WHERE run_id = $1 AND user_id = ANY($2)',
    [result.runId, [marked.id, unmarked.id]]
  );
  assert.deepEqual(events.map((event) => event.user_id), [unmarked.id]);

  // Not a single marked account among the run's candidates.
  const [{ markedCandidates }] = await query(
    `
      SELECT count(*)::int AS "markedCandidates"
      FROM student_anonymization_events AS e
      JOIN users AS u ON u.id = e.user_id
      WHERE e.run_id = $1 AND u.is_test_account = true
    `,
    [result.runId]
  );
  assert.equal(markedCandidates, 0);
  assert.equal((await userRow(marked.id)).anonymized_at, null);
});

test('#1335: the scheduled job\'s step skips a student marked after the selection, and leaves it unchanged', {
  skip: SKIP_REASON
}, async () => {
  const student = await insertUser({ role: 'A', isTestAccount: true });
  const runId = await createAnonymizationRun(getPool(), {
    dryRun: false,
    placeholderText: PLACEHOLDER,
    triggeredBy: null,
    processName: 'it-1335'
  }, 1);

  const result = await anonymizeStudentAccount(getPool(), runId, { id: student.id }, {
    placeholderText: PLACEHOLDER,
    skipTestAccounts: true
  });

  assert.deepEqual(result, { status: 'skipped', reason: 'test_account' });
  const row = await userRow(student.id);
  assert.equal(row.mail, student.mail);
  assert.equal(row.active, true);
  assert.equal(row.anonymized_at, null);
  const [event] = await query(
    'SELECT status, message FROM student_anonymization_events WHERE run_id = $1 AND user_id = $2',
    [runId, student.id]
  );
  assert.deepEqual(event, { status: 'skipped', message: 'Account is marked as a test account.' });
});

test('#1335: forgetting a marked student from the console still anonymizes it', { skip: SKIP_REASON }, async () => {
  const student = await insertUser({ role: 'A', isTestAccount: true });

  const result = await createAccountForgettingService({ pool: getPool(), env: {}, logger: silentLogger })
    .forgetStudent({ adminUserId: ADMIN_USER_ID, userId: student.id, expectedEmail: student.mail });

  assert.equal(result.status, 'anonymized');
  const row = await userRow(student.id);
  assert.equal(row.mail, `anon-student-${student.id}@anonymous.invalid`);
  assert.equal(row.active, false);
  assert.ok(row.anonymized_at);
});
