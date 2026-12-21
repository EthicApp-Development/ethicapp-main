// Integration tests for forgetting a student (V31, #876), against a real
// PostgreSQL database with migrations V1-V56 applied: the on-demand
// transaction, the per-account step of the scheduled job, the
// user_erasure_requests table, the indexes the anonymization uses, and the
// text of the generic item, response and chat model (V56, #1370).
//
// Run with `npm run test:integration`, setting ETHICAPP_INTEGRATION_DATABASE_URL
// to a disposable database. The tests insert accounts, responses, AI service
// rows, anonymization runs and audit events, and never remove them.

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import pg from 'pg';

import { ACCOUNT_FORGETTING_ERRORS, createAccountForgettingService } from '../account-forgetting.service.js';
import { updateUserById } from '../user.service.js';
import {
  anonymizeStudentAccount,
  createAnonymizationRun,
  finalizeAnonymizationRun
} from '../../helpers/student-anonymization-helper.js';
import { REDACT_CHAT_MESSAGES_SQL, REDACT_RESPONSE_BODIES_SQL } from '../../helpers/activity-text-redaction.js';
import { AUTHORED_MESSAGES_SQL, MATCHED_DECISIONS_SQL } from '../../helpers/mediation-decision-erasure.js';
import { PARTICIPATION_TAKEOUT_OWNERS_SQL } from '../../helpers/takeout-package-helper.js';
import { insertChatMessage, insertGenericActivity, insertResponse } from './fixtures/generic-model-fixtures.mjs';

const DATABASE_URL = process.env.ETHICAPP_INTEGRATION_DATABASE_URL;
const SKIP_REASON = DATABASE_URL
  ? false
  : 'ETHICAPP_INTEGRATION_DATABASE_URL is not set; integration tests skipped.';

if (SKIP_REASON) {
  console.warn(SKIP_REASON);
}

const ADMIN_USER_ID = 1;
const PLACEHOLDER = '******';
const silentLogger = { error: () => {} };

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

function service() {
  return createAccountForgettingService({ pool: getPool(), env: {}, logger: silentLogger });
}

async function insertUser({ role = 'A', anonymized = false } = {}) {
  const mail = `it-876-${randomUUID()}@example.com`;
  const [row] = await query(
    `
      INSERT INTO users (name, firstname, lastname, mail, role, active, email_confirmed,
                         password_bcrypt, anonymized_at)
      VALUES ('Ana Student', 'Ana', 'Student', $1, $2, true, true, 'bcrypt-hash',
              CASE WHEN $3 THEN NOW() END)
      RETURNING id, mail, session_version
    `,
    [mail, role, anonymized]
  );
  return row;
}

// Written responses and AI service work of `userId`, plus a classmate's
// chat message that must stay as it is.
async function insertStudentData(userId, classmateId) {
  await query('INSERT INTO chat (uid, content) VALUES ($1, $2), ($3, $4)', [
    userId, 'My chat message', classmateId, 'Classmate message'
  ]);
  await query('INSERT INTO differential_chat (uid, content) VALUES ($1, $2)', [userId, 'Differential chat']);
  await query('INSERT INTO differential_selection (uid, sel, comment) VALUES ($1, 3, $2)', [userId, 'Justification']);
  await query('INSERT INTO actor_selection (uid, description) VALUES ($1, $2)', [userId, 'Actor justification']);

  const [job] = await query(
    `
      INSERT INTO external_service_jobs (service_id, hook_name, status, user_id, outbound_payload)
      VALUES ('argumentation-tutor-system', 'student-response-submitted', 'completed', $1, $2::jsonb)
      RETURNING id
    `,
    [userId, JSON.stringify({ argument: 'Outbound argument' })]
  );
  await query(
    `
      INSERT INTO external_service_results
        (job_id, service_id, status, user_id, raw_payload, sanitized_payload, adapter_result)
      VALUES ($1, 'argumentation-tutor-system', 'completed', $2, $3::jsonb, $4::jsonb, $5::jsonb)
    `,
    [
      job.id,
      userId,
      JSON.stringify({ payload: { argumentPreview: 'Creo que deberían bajar el precio.', scores: { claim: 1 } } }),
      JSON.stringify({ summary: 'Sanitized text' }),
      JSON.stringify({ status: 'completed', payload: { claimTypeRationale: 'Quotes the student', claimTypeId: 2 } })
    ]
  );
}

async function erasureRequestsOf(userId) {
  return query(
    `
      SELECT service_id, status, attempts, last_error, completed_at, anonymization_run_id
      FROM user_erasure_requests
      WHERE user_id = $1
      ORDER BY service_id
    `,
    [userId]
  );
}

test('V31: forgetting a student anonymizes the account and its text and records the erasure requests', {
  skip: SKIP_REASON
}, async () => {
  const student = await insertUser();
  const classmate = await insertUser();
  await insertStudentData(student.id, classmate.id);

  const result = await service().forgetStudent({
    adminUserId: ADMIN_USER_ID,
    userId: student.id,
    expectedEmail: student.mail.toUpperCase()
  });

  assert.equal(result.status, 'anonymized');

  const [user] = await query(
    `
      SELECT name, mail, active, password_bcrypt, session_version, anonymized_at,
             anonymization_run_id
      FROM users WHERE id = $1
    `,
    [student.id]
  );
  assert.equal(user.name, `Anonymous Student ${student.id}`);
  assert.equal(user.mail, `anon-student-${student.id}@anonymous.invalid`);
  assert.equal(user.active, false);
  assert.equal(user.password_bcrypt, null);
  assert.equal(user.session_version, student.session_version + 1);
  assert.ok(user.anonymized_at);
  assert.equal(Number(user.anonymization_run_id), result.runId);

  const texts = await query(
    `
      SELECT 'chat' AS source, uid, content AS text FROM chat WHERE uid = ANY($1)
      UNION ALL SELECT 'differential_chat', uid, content FROM differential_chat WHERE uid = $2
      UNION ALL SELECT 'differential_selection', uid, comment FROM differential_selection WHERE uid = $2
      UNION ALL SELECT 'actor_selection', uid, description FROM actor_selection WHERE uid = $2
    `,
    [[student.id, classmate.id], student.id]
  );
  for (const row of texts) {
    assert.equal(row.text, row.uid === classmate.id ? 'Classmate message' : PLACEHOLDER, row.source);
  }
  assert.equal(texts.length, 5);

  const [stored] = await query(
    'SELECT raw_payload, sanitized_payload, adapter_result FROM external_service_results WHERE user_id = $1',
    [student.id]
  );
  assert.deepEqual(stored.raw_payload, { payload: { argumentPreview: PLACEHOLDER, scores: { claim: 1 } } });
  assert.deepEqual(stored.sanitized_payload, { summary: PLACEHOLDER });
  assert.deepEqual(stored.adapter_result, {
    status: PLACEHOLDER,
    payload: { claimTypeRationale: PLACEHOLDER, claimTypeId: 2 }
  });
  const [job] = await query('SELECT outbound_payload FROM external_service_jobs WHERE user_id = $1', [student.id]);
  assert.deepEqual(job.outbound_payload, { argument: PLACEHOLDER });

  const [run] = await query(
    `
      SELECT status, total_accounts, succeeded_accounts, triggered_by, process_name, finished_at
      FROM student_anonymization_runs WHERE id = $1
    `,
    [result.runId]
  );
  assert.deepEqual(
    { ...run, finished_at: Boolean(run.finished_at) },
    {
      status: 'completed',
      total_accounts: 1,
      succeeded_accounts: 1,
      triggered_by: `admin-user:${ADMIN_USER_ID}`,
      process_name: 'mng-console',
      finished_at: true
    }
  );
  const events = await query(
    'SELECT status FROM student_anonymization_events WHERE run_id = $1 AND user_id = $2',
    [result.runId, student.id]
  );
  assert.deepEqual(events, [{ status: 'succeeded' }]);

  const requests = await erasureRequestsOf(student.id);
  assert.deepEqual(requests.map((request) => [request.service_id, request.status, request.attempts]), [
    ['argumentation-tutor', 'pending', 0],
    ['polyadic-agent', 'pending', 0]
  ]);
  assert.ok(requests.every((request) => Number(request.anonymization_run_id) === result.runId));

  const audit = await query(
    'SELECT action, outcome, reason_code FROM admin_audit_events WHERE target_user_id = $1',
    [student.id]
  );
  assert.deepEqual(audit, [{ action: 'account.forget', outcome: 'succeeded', reason_code: null }]);
});

test('V50: forgetting a student keeps the texts it accepted, which hold no personal data', {
  skip: SKIP_REASON
}, async () => {
  const student = await insertUser();
  const hash = 'f'.repeat(64);
  for (const documentKey of ['privacy', 'terms', 'sign-up-notice']) {
    await query(
      `
        INSERT INTO user_text_acceptances (user_id, document_key, locale, bundled_revision, bundled_sha256, context)
        VALUES ($1, $2, 'es_CL', 1, $3, 'sign_up')
      `,
      [student.id, documentKey, hash]
    );
  }
  const before = await query(
    'SELECT id, document_key, locale, text_version_id, bundled_revision, bundled_sha256, accepted_at, context FROM user_text_acceptances WHERE user_id = $1 ORDER BY id',
    [student.id]
  );

  await service().forgetStudent({ adminUserId: ADMIN_USER_ID, userId: student.id, expectedEmail: student.mail });

  const after = await query(
    'SELECT id, document_key, locale, text_version_id, bundled_revision, bundled_sha256, accepted_at, context FROM user_text_acceptances WHERE user_id = $1 ORDER BY id',
    [student.id]
  );
  assert.equal(before.length, 3);
  assert.deepEqual(after, before);
});

test('V31: teachers, administrators and anonymized accounts are refused and left unchanged', {
  skip: SKIP_REASON
}, async () => {
  for (const [options, code] of [
    [{ role: 'P' }, ACCOUNT_FORGETTING_ERRORS.notAStudent],
    [{ role: 'S' }, ACCOUNT_FORGETTING_ERRORS.notAStudent],
    [{ anonymized: true }, ACCOUNT_FORGETTING_ERRORS.accountAnonymized]
  ]) {
    const account = await insertUser(options);

    await assert.rejects(
      service().forgetStudent({ adminUserId: ADMIN_USER_ID, userId: account.id, expectedEmail: account.mail }),
      { code }
    );

    const [user] = await query('SELECT mail, active FROM users WHERE id = $1', [account.id]);
    assert.deepEqual(user, { mail: account.mail, active: true });
    assert.deepEqual(await erasureRequestsOf(account.id), []);
    const audit = await query(
      'SELECT outcome, reason_code FROM admin_audit_events WHERE target_user_id = $1',
      [account.id]
    );
    assert.deepEqual(audit, [{ outcome: 'refused', reason_code: code }]);
  }
});

test('V31: the scheduled job\'s per-account step gives the same coverage and leaves the requests pending', {
  skip: SKIP_REASON
}, async () => {
  const student = await insertUser();
  const classmate = await insertUser();
  await insertStudentData(student.id, classmate.id);

  const client = await getPool().connect();
  let runId;
  try {
    runId = await createAnonymizationRun(client, {
      dryRun: false,
      placeholderText: PLACEHOLDER,
      triggeredBy: 'integration-test',
      processName: 'student-anonymization-job'
    }, 1);
  } finally {
    client.release();
  }

  const result = await anonymizeStudentAccount(getPool(), runId, { id: student.id }, { placeholderText: PLACEHOLDER });
  const finalizer = await getPool().connect();
  try {
    await finalizeAnonymizationRun(finalizer, runId, { total: 1, succeeded: 1, failed: 0 });
  } finally {
    finalizer.release();
  }

  assert.equal(result.status, 'succeeded');
  const [stored] = await query('SELECT raw_payload FROM external_service_results WHERE user_id = $1', [student.id]);
  assert.equal(stored.raw_payload.payload.argumentPreview, PLACEHOLDER);
  assert.deepEqual(
    (await erasureRequestsOf(student.id)).map((request) => [request.service_id, request.status]),
    [['argumentation-tutor', 'pending'], ['polyadic-agent', 'pending']]
  );
});

test('V31: two concurrent forgettings of the same student anonymize it once', {
  skip: SKIP_REASON
}, async () => {
  const student = await insertUser();

  const outcomes = await Promise.allSettled([1, 2].map(() => service().forgetStudent({
    adminUserId: ADMIN_USER_ID,
    userId: student.id,
    expectedEmail: student.mail
  })));

  assert.deepEqual(outcomes.map((outcome) => outcome.status).sort(), ['fulfilled', 'rejected']);
  const rejected = outcomes.find((outcome) => outcome.status === 'rejected');
  assert.equal(rejected.reason.code, ACCOUNT_FORGETTING_ERRORS.accountAnonymized);
  const runs = await query(
    'SELECT count(*)::int AS runs FROM student_anonymization_events WHERE user_id = $1',
    [student.id]
  );
  assert.equal(runs[0].runs, 1);
});

test('V31: user_erasure_requests keeps codes, statuses and service ids well formed', {
  skip: SKIP_REASON
}, async () => {
  const userId = (await insertUser()).id;
  const insert = (columns, values) => query(
    `INSERT INTO user_erasure_requests (user_id, service_id${columns}) VALUES ($1, $2${values})`,
    [userId, `svc-${randomUUID().slice(0, 8)}`]
  );

  await insert('', '');
  await assert.rejects(insert(', status', ", 'retrying'"), { code: '23514' });
  await assert.rejects(insert(', last_error', ", 'connect ECONNREFUSED 10.0.0.1'"), { code: '23514' });
  await assert.rejects(insert(', status', ", 'done'"), { code: '23514' }, 'done needs completed_at');
  await assert.rejects(insert(', completed_at', ', NOW()'), { code: '23514' }, 'only done has completed_at');
  await assert.rejects(insert(', attempts', ', -1'), { code: '23514' });
  await assert.rejects(
    query("INSERT INTO user_erasure_requests (user_id, service_id) VALUES ($1, 'Polyadic Agent')", [userId]),
    { code: '23514' }
  );
  await query("INSERT INTO user_erasure_requests (user_id, service_id) VALUES ($1, 'polyadic-agent')", [userId]);
  await assert.rejects(
    query("INSERT INTO user_erasure_requests (user_id, service_id) VALUES ($1, 'polyadic-agent')", [userId]),
    { code: '23505' }
  );
});

// With the planner's sequential scans switched off, each statement the
// per-account step filters by user must find an index on that user column.
// Without one, PostgreSQL would still scan the table.
test('V31: the anonymization statements use the user indexes (EXPLAIN)', {
  skip: SKIP_REASON
}, async () => {
  const statements = [
    ['UPDATE differential_selection SET comment = $1 WHERE uid = $2 AND comment IS NOT NULL', 'idx_differential_selection_uid'],
    ['UPDATE differential_chat SET content = $1 WHERE uid = $2 AND content IS NOT NULL', 'idx_differential_chat_uid'],
    ['UPDATE chat SET content = $1 WHERE uid = $2 AND content IS NOT NULL', 'idx_chat_uid'],
    ['UPDATE actor_selection SET description = $1 WHERE uid = $2 AND description IS NOT NULL', 'idx_actor_selection_uid'],
    [
      'SELECT id, raw_payload, sanitized_payload, adapter_result FROM external_service_results WHERE user_id = $2 AND $1::text IS NOT NULL FOR UPDATE',
      'idx_external_service_results_user_id'
    ],
    [
      'SELECT id, outbound_payload FROM external_service_jobs WHERE user_id = $2 AND outbound_payload IS NOT NULL AND $1::text IS NOT NULL FOR UPDATE',
      'idx_external_service_jobs_user_id'
    ]
  ];

  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    await client.query('SET LOCAL enable_seqscan = off');
    // A generic plan, as for any user id the step is called with.
    await client.query("SET LOCAL plan_cache_mode = 'force_generic_plan'");

    for (const [sql, indexName] of statements) {
      const name = `explain_${indexName}`;
      await client.query(`PREPARE ${name} (text, integer) AS ${sql}`);
      const plan = (await client.query(`EXPLAIN EXECUTE ${name}('${PLACEHOLDER}', 1)`))
        .rows.map((row) => row['QUERY PLAN']).join('\n');
      assert.match(plan, new RegExp(`Index (Only )?Scan using ${indexName}|Bitmap Index Scan on ${indexName}`), plan);
    }
  } finally {
    await client.query('ROLLBACK');
    client.release();
  }
});

// Responses and chat messages of the generic model (V56, #1370): the
// student's in every iteration, one of a response schema the console does
// not list (left as it is), and a classmate's that must stay as they are.
async function insertGenericStudentData(studentId, classmateId) {
  const teacher = await insertUser({ role: 'P' });
  const activity = await insertGenericActivity(query, teacher.id);
  const [groupId] = activity.groupIds;
  const [roomId] = activity.roomIds;
  const responses = {
    first: await insertResponse(query, {
      itemInstanceId: activity.itemInstanceId, userId: studentId, groupId,
      body: { value: 3, justification: 'My first justification' }
    }),
    revised: await insertResponse(query, {
      itemInstanceId: activity.itemInstanceId, userId: studentId, groupId, iteration: 2,
      body: { value: 5, justification: 'My revised justification' }
    }),
    withoutText: await insertResponse(query, {
      itemInstanceId: activity.itemInstanceId, userId: studentId, groupId, iteration: 3,
      body: { value: 6 }
    }),
    classmate: await insertResponse(query, {
      itemInstanceId: activity.itemInstanceId, userId: classmateId, groupId,
      body: { value: 2, justification: 'Classmate justification' }
    })
  };
  // A schema of a type the console does not list: its strings may not be
  // free text (a rankable list's element keys), so it is left as it is, and
  // the guard test of the list fails until the type's schema is listed.
  const [unknown] = await query(
    `
      INSERT INTO responses (item_instance_id, user_id, group_id, response_schema, body, item_revision, iteration)
      VALUES ($1, $2, $3, 'future-item-response/v1', $4::jsonb, 1, 4)
      RETURNING id
    `,
    [activity.itemInstanceId, studentId, groupId,
      JSON.stringify({ choice: 'b', note: 'Free text', score: 2, nested: { words: ['one', 3] } })]
  );
  responses.unknown = Number(unknown.id);
  const messages = {
    markdown: await insertChatMessage(query, {
      roomId, userId: studentId, content: '**I think** the record must be read first.', contentType: 'text/markdown'
    }),
    plain: await insertChatMessage(query, { roomId, userId: studentId, content: 'My plain message' }),
    classmate: await insertChatMessage(query, {
      roomId, userId: classmateId, content: 'Classmate message', contentType: 'text/markdown'
    })
  };
  return { activity, responses, messages };
}

async function bodiesOf(ids) {
  const rows = await query('SELECT id, body FROM responses WHERE id = ANY($1::integer[])', [Object.values(ids)]);
  const byId = new Map(rows.map((row) => [Number(row.id), row.body]));
  return Object.fromEntries(Object.entries(ids).map(([key, id]) => [key, byId.get(id)]));
}

async function messagesOf(ids) {
  const rows = await query(
    'SELECT id, content, content_type FROM chat_messages WHERE id = ANY($1::integer[])',
    [Object.values(ids)]
  );
  const byId = new Map(rows.map((row) => [Number(row.id), { content: row.content, contentType: row.content_type }]));
  return Object.fromEntries(Object.entries(ids).map(([key, id]) => [key, byId.get(id)]));
}

const REDACTED_GENERIC_BODIES = Object.freeze({
  first: { value: 3, justification: PLACEHOLDER },
  revised: { value: 5, justification: PLACEHOLDER },
  withoutText: { value: 6 },
  classmate: { value: 2, justification: 'Classmate justification' },
  unknown: { choice: 'b', note: 'Free text', score: 2, nested: { words: ['one', 3] } }
});

const REDACTED_GENERIC_MESSAGES = Object.freeze({
  markdown: { content: PLACEHOLDER, contentType: 'text/plain' },
  plain: { content: PLACEHOLDER, contentType: 'text/plain' },
  classmate: { content: 'Classmate message', contentType: 'text/markdown' }
});

test('V56: forgetting a student replaces their response justifications and chat messages in the generic tables', {
  skip: SKIP_REASON
}, async () => {
  const student = await insertUser();
  const classmate = await insertUser();
  const { responses, messages } = await insertGenericStudentData(student.id, classmate.id);
  // The legacy tables are still handled (#1380 drops them).
  await query('INSERT INTO differential_selection (uid, sel, comment) VALUES ($1, 3, $2)', [student.id, 'Legacy']);

  const result = await service().forgetStudent({
    adminUserId: ADMIN_USER_ID,
    userId: student.id,
    expectedEmail: student.mail
  });
  assert.equal(result.status, 'anonymized');

  // The value stays, so a semantic differential body still follows its
  // schema; a response without a justification is not written.
  assert.deepEqual(await bodiesOf(responses), REDACTED_GENERIC_BODIES);
  assert.deepEqual(await messagesOf(messages), REDACTED_GENERIC_MESSAGES);
  const [legacy] = await query('SELECT comment FROM differential_selection WHERE uid = $1', [student.id]);
  assert.equal(legacy.comment, PLACEHOLDER);

  const [event] = await query(
    'SELECT message FROM student_anonymization_events WHERE run_id = $1 AND user_id = $2',
    [result.runId, student.id]
  );
  assert.match(event.message, /differential_selection comments updated: 1\./);
  assert.match(event.message, /responses bodies redacted: 2\. chat_messages contents updated: 2\./);
});

test('V56: the scheduled job\'s per-account step replaces the same text in the generic tables', {
  skip: SKIP_REASON
}, async () => {
  const student = await insertUser();
  const classmate = await insertUser();
  const { responses, messages } = await insertGenericStudentData(student.id, classmate.id);

  const client = await getPool().connect();
  let runId;
  try {
    runId = await createAnonymizationRun(client, {
      dryRun: false,
      placeholderText: PLACEHOLDER,
      triggeredBy: 'integration-test',
      processName: 'student-anonymization-job'
    }, 1);
  } finally {
    client.release();
  }
  const result = await anonymizeStudentAccount(getPool(), runId, { id: student.id }, { placeholderText: PLACEHOLDER });

  assert.equal(result.status, 'succeeded');
  assert.equal(result.counts.responseBodies, 2);
  assert.equal(result.counts.chatMessageContents, 2);
  assert.deepEqual(await bodiesOf(responses), REDACTED_GENERIC_BODIES);
  assert.deepEqual(await messagesOf(messages), REDACTED_GENERIC_MESSAGES);
});

// The statements that read the generic model by user, with sequential scans
// switched off and a generic plan, must find the V56 indexes and read no
// table in full. An entry that lists several indexes needs one of them.
test('V56: the generic model statements of forgetting use the V56 indexes (EXPLAIN)', {
  skip: SKIP_REASON
}, async () => {
  const statements = [
    ['redact_responses', REDACT_RESPONSE_BODIES_SQL, '(text, integer, jsonb)', `('${PLACEHOLDER}', 1, '{}')`,
      ['idx_responses_user']],
    ['redact_messages', REDACT_CHAT_MESSAGES_SQL, '(text, integer)', `('${PLACEHOLDER}', 1)`,
      ['idx_chat_messages_user']],
    ['authored_messages', AUTHORED_MESSAGES_SQL, '(integer)', '(1)',
      ['idx_chat_messages_user', 'idx_differential_chat_uid', 'idx_chat_uid']],
    ['matched_decisions', MATCHED_DECISIONS_SQL, '(integer[], integer)', "('{1}', 1)",
      [
        'idx_external_service_mediation_decisions_group',
        // The rooms of the groups: from the rooms or from the decisions'
        // rooms, as the planner's statistics say.
        ['idx_chat_rooms_group', 'idx_external_service_mediation_decisions_chat_room'],
        'idx_chat_messages_user',
        'idx_external_service_mediation_decision_messages_message'
      ]],
    ['takeout_owners', PARTICIPATION_TAKEOUT_OWNERS_SQL, '(integer)', '(1)',
      ['idx_responses_user', 'idx_chat_messages_user']]
  ];

  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    await client.query('SET LOCAL enable_seqscan = off');
    await client.query("SET LOCAL plan_cache_mode = 'force_generic_plan'");

    for (const [name, sql, types, args, indexNames] of statements) {
      await client.query(`PREPARE explain_v56_${name} ${types} AS ${sql}`);
      const plan = (await client.query(`EXPLAIN EXECUTE explain_v56_${name}${args}`))
        .rows.map((row) => row['QUERY PLAN']).join('\n');
      assert.doesNotMatch(plan, /Seq Scan/, `${name}\n${plan}`);
      for (const expected of indexNames) {
        const alternatives = [expected].flat().join('|');
        assert.match(plan, new RegExp(`(Index (Only )?Scan using|Bitmap Index Scan on) (${alternatives})\\b`),
          `${name}: ${alternatives}\n${plan}`);
      }
    }
  } finally {
    await client.query('ROLLBACK');
    client.release();
  }
});

test('V31: editing an anonymized account is refused', { skip: SKIP_REASON }, async () => {
  const account = await insertUser({ anonymized: true });
  const email = `it-876-${randomUUID()}@example.com`;

  await assert.rejects(updateUserById(account.id, {
    firstname: 'Real',
    lastname: 'Name',
    sex: 'F',
    email,
    email_confirmation: email,
    role: 'A',
    active: true
  }, { queryFn: (sql, params) => getPool().query(sql, params) }), { message: 'ACCOUNT_ANONYMIZED' });

  const [user] = await query('SELECT firstname, active FROM users WHERE id = $1', [account.id]);
  assert.deepEqual(user, { firstname: 'Ana', active: true });
});

// A tutor callback for `userId`, as ethicapp stores it, through `run`.
const LATE_PAYLOAD = { payload: { argumentPreview: 'Late argument', scores: { claim: 1 }, empty: '' } };

function insertCallbackResult(run, userId) {
  return run(
    `
      INSERT INTO external_service_results (service_id, status, user_id, raw_payload)
      VALUES ('argumentation-tutor-system', 'pending', $1, $2::jsonb)
      RETURNING id
    `,
    [userId, JSON.stringify(LATE_PAYLOAD)]
  );
}

function forget(student) {
  return service().forgetStudent({ adminUserId: ADMIN_USER_ID, userId: student.id, expectedEmail: student.mail });
}

const REDACTED_LATE_PAYLOAD = { payload: { argumentPreview: PLACEHOLDER, scores: { claim: 1 }, empty: '' } };

// Waits until `pid` is blocked on a lock, so the test knows the statement it
// sent is waiting for the other transaction.
async function waitUntilBlocked(pid) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const [row] = await query('SELECT wait_event_type FROM pg_stat_activity WHERE pid = $1', [pid]);
    if (row?.wait_event_type === 'Lock') {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`backend ${pid} never waited for a lock`);
}

test('V31: a callback stored after the student was forgotten keeps no text', {
  skip: SKIP_REASON
}, async () => {
  const student = await insertUser();
  await forget(student);

  const [inserted] = await insertCallbackResult(query, student.id);
  const [afterInsert] = await query('SELECT raw_payload FROM external_service_results WHERE id = $1', [inserted.id]);
  assert.deepEqual(afterInsert.raw_payload, REDACTED_LATE_PAYLOAD);

  // The handler's later update of the same result.
  await query(
    `
      UPDATE external_service_results
      SET status = 'completed', adapter_result = $2::jsonb, raw_payload = $3::jsonb
      WHERE id = $1
    `,
    [inserted.id, JSON.stringify({ payload: { claimTypeRationale: 'Quotes the student', claimTypeId: 2 } }),
      JSON.stringify(LATE_PAYLOAD)]
  );
  const [afterUpdate] = await query(
    'SELECT raw_payload, adapter_result FROM external_service_results WHERE id = $1',
    [inserted.id]
  );
  assert.deepEqual(afterUpdate, {
    raw_payload: REDACTED_LATE_PAYLOAD,
    adapter_result: { payload: { claimTypeRationale: PLACEHOLDER, claimTypeId: 2 } }
  });

  // Another student's callbacks are stored as sent.
  const other = await insertUser();
  const [kept] = await insertCallbackResult(query, other.id);
  const [keptRow] = await query('SELECT raw_payload FROM external_service_results WHERE id = $1', [kept.id]);
  assert.deepEqual(keptRow.raw_payload, LATE_PAYLOAD);
});

test('V31: a callback inserted while the student is being forgotten waits and keeps no text', {
  skip: SKIP_REASON
}, async () => {
  const student = await insertUser();
  const forgetting = await getPool().connect();
  const callback = await getPool().connect();
  try {
    // The per-account step's protocol: lock the account, then set
    // anonymized_at, in one transaction.
    await forgetting.query('BEGIN');
    await forgetting.query('SELECT id FROM users WHERE id = $1 FOR UPDATE', [student.id]);
    const { rows: [{ pid }] } = await callback.query('SELECT pg_backend_pid() AS pid');
    const inserting = insertCallbackResult((sql, params) => callback.query(sql, params).then((r) => r.rows), student.id);
    await waitUntilBlocked(pid);
    await forgetting.query('UPDATE users SET anonymized_at = NOW() WHERE id = $1', [student.id]);
    await forgetting.query('COMMIT');

    const [inserted] = await inserting;
    const [row] = await query('SELECT raw_payload FROM external_service_results WHERE id = $1', [inserted.id]);
    assert.deepEqual(row.raw_payload, REDACTED_LATE_PAYLOAD);
  } finally {
    forgetting.release();
    callback.release();
  }
});

test('V31: forgetting waits for callbacks in progress and erases what they wrote', {
  skip: SKIP_REASON
}, async () => {
  const student = await insertUser();
  const [existing] = await insertCallbackResult(query, student.id);
  const callback = await getPool().connect();
  try {
    // One callback inserts a result and another updates an existing one,
    // both in a transaction still open when the forgetting starts.
    await callback.query('BEGIN');
    const [inserted] = await insertCallbackResult((sql, params) => callback.query(sql, params).then((r) => r.rows), student.id);
    await callback.query(
      'UPDATE external_service_results SET adapter_result = $2::jsonb WHERE id = $1',
      [existing.id, JSON.stringify({ payload: { claimTypeRationale: 'Quotes the student' } })]
    );

    const forgetting = forget(student);
    await new Promise((resolve) => setTimeout(resolve, 200));
    await callback.query('COMMIT');
    const result = await forgetting;
    assert.equal(result.status, 'anonymized');

    const stored = async (id) => (await query(
      'SELECT raw_payload, adapter_result FROM external_service_results WHERE id = $1',
      [id]
    ))[0];
    assert.deepEqual(await stored(existing.id), {
      raw_payload: REDACTED_LATE_PAYLOAD,
      adapter_result: { payload: { claimTypeRationale: PLACEHOLDER } }
    });
    assert.deepEqual(await stored(inserted.id), { raw_payload: REDACTED_LATE_PAYLOAD, adapter_result: null });
  } finally {
    callback.release();
  }
});

test('V31: an edit that started before the student was forgotten cannot undo it', {
  skip: SKIP_REASON
}, async () => {
  const student = await insertUser();
  const email = `it-876-${randomUUID()}@example.com`;
  // The edit reads the account before the forgetting, and writes after it.
  const queryFn = async (sql, params) => {
    if (/^\s*UPDATE users/.test(sql)) {
      await forget(student);
    }
    return getPool().query(sql, params);
  };

  await assert.rejects(updateUserById(student.id, {
    firstname: 'Real',
    lastname: 'Name',
    sex: 'F',
    email,
    email_confirmation: email,
    role: 'A',
    active: true
  }, { queryFn }), { message: 'ACCOUNT_ANONYMIZED' });

  const [user] = await query(
    'SELECT firstname, mail, sex, active, email_confirmed, anonymized_at FROM users WHERE id = $1',
    [student.id]
  );
  assert.equal(user.firstname, 'Anonymous');
  assert.equal(user.mail, `anon-student-${student.id}@anonymous.invalid`);
  assert.equal(user.sex, null);
  assert.equal(user.active, false);
  assert.equal(user.email_confirmed, false);
  assert.ok(user.anonymized_at);
});

test('V31: an edit blocked by a forgetting in progress is refused once it commits', {
  skip: SKIP_REASON
}, async () => {
  const student = await insertUser();
  const email = `it-876-${randomUUID()}@example.com`;
  const forgetting = await getPool().connect();
  const editor = await getPool().connect();
  try {
    const { rows: [{ pid }] } = await editor.query('SELECT pg_backend_pid() AS pid');
    await forgetting.query('BEGIN');
    await forgetting.query('SELECT id FROM users WHERE id = $1 FOR UPDATE', [student.id]);
    const editing = updateUserById(student.id, {
      firstname: 'Real',
      lastname: 'Name',
      sex: 'F',
      email,
      email_confirmation: email,
      role: 'A',
      active: true
    }, { queryFn: (sql, params) => editor.query(sql, params) });
    await waitUntilBlocked(pid);
    await forgetting.query('UPDATE users SET anonymized_at = NOW(), active = false WHERE id = $1', [student.id]);
    await forgetting.query('COMMIT');

    await assert.rejects(editing, { message: 'ACCOUNT_ANONYMIZED' });
    const [user] = await query('SELECT firstname, active FROM users WHERE id = $1', [student.id]);
    assert.deepEqual(user, { firstname: 'Ana', active: false });
  } finally {
    forgetting.release();
    editor.release();
  }
});
