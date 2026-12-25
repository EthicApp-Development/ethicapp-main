// Integration tests for the takeout packages that forgetting an account
// deletes or invalidates (V52, #1304), against a real PostgreSQL database
// with migrations V1-V62 applied: a forgotten teacher's own requests
// deleted and their files queued; the packages of other teachers that may
// hold the forgotten account (their activities, their cases and designs that carried
// an erased author email, copies included, also as a case author's email
// stored in a design) expired and their files queued; a recipient's and an
// unrelated teacher's packages kept; the same from the scheduled job's
// per-account step; participation found through the responses and chat
// messages of the generic model (V56, #1370); a build in progress, or a
// request recorded, while the forgetting runs; and a forgotten teacher's
// takeout imports deleted and the packages they still name queued (V62,
// ethicapp #1461).
//
// Run with `npm run test:integration`, setting ETHICAPP_INTEGRATION_DATABASE_URL
// to a disposable database. ethicapp's processor is not run: its markDone and
// its request statement are reproduced as SQL. The tests insert accounts,
// materials, requests, runs and audit events, and never remove them.

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import pg from 'pg';

import { createAccountForgettingService } from '../account-forgetting.service.js';
import {
  anonymizeAccountInTransaction,
  anonymizeStudentAccount,
  createAnonymizationRun,
  parseStudentAnonymizationOptions
} from '../../helpers/student-anonymization-helper.js';
import { insertChatMessage, insertGenericActivity, insertResponse } from './fixtures/generic-model-fixtures.mjs';

const DATABASE_URL = process.env.ETHICAPP_INTEGRATION_DATABASE_URL;
const SKIP_REASON = DATABASE_URL
  ? false
  : 'ETHICAPP_INTEGRATION_DATABASE_URL is not set; integration tests skipped.';

if (SKIP_REASON) {
  console.warn(SKIP_REASON);
}

const ADMIN_USER_ID = 1;
const FINISHED = 3;
const silentLogger = { error: () => {}, info: () => {} };

// ethicapp's TakeoutRequestsStore.markDone (services/takeout/
// takeout-requests.store.js): a build records its package only while its
// request is in progress.
const MARK_DONE_SQL = `
  UPDATE takeout_requests
  SET status = 'ready',
      attempts = attempts + 1,
      error_code = NULL,
      file_path = $2,
      size_bytes = 10,
      ready_at = now(),
      expires_at = now() + interval '7 days'
  WHERE id = $1
    AND status IN ('requested', 'processing')
  RETURNING id
`;

let pool = null;

function getPool() {
  pool ??= new pg.Pool({ connectionString: DATABASE_URL, max: 6 });
  return pool;
}

async function query(sql, params = []) {
  return (await getPool().query(sql, params)).rows;
}

async function one(sql, params = []) {
  return (await query(sql, params))[0];
}

test.after(async () => {
  await pool?.end();
});

function service() {
  return createAccountForgettingService({ pool: getPool(), env: {}, logger: silentLogger });
}

function finishActivitiesOf(teacherId) {
  return async () => {
    const finished = await query(
      'UPDATE sessions SET status = $2, current_stage = NULL WHERE creator = $1 AND status IS DISTINCT FROM $2 RETURNING id',
      [teacherId, FINISHED]
    );
    return { ok: true, error: null, finished: finished.map((row) => row.id), skipped: [], failed: [] };
  };
}

async function insertUser({ role = 'P' } = {}) {
  const mail = `it-1304-${randomUUID()}@example.com`;
  const row = await one(
    `
      INSERT INTO users (name, firstname, lastname, mail, role, active, email_confirmed, password_bcrypt)
      VALUES ('Tess Teacher', 'Tess', 'Teacher', $1, $2, true, true, 'bcrypt-hash')
      RETURNING id, mail
    `,
    [mail, role]
  );
  return { id: Number(row.id), mail: row.mail };
}

// A finished session of the teacher with one phase.
async function insertSession(teacherId) {
  const session = await one(
    "INSERT INTO sessions (name, creator, status, type) VALUES ('Activity', $1, $2, 'T') RETURNING id",
    [teacherId, FINISHED]
  );
  const stage = await one(
    "INSERT INTO stages (number, type, sesid) VALUES (1, 'team', $1) RETURNING id",
    [session.id]
  );
  return { sessionId: Number(session.id), stageId: Number(stage.id) };
}

async function insertCase(creatorId, { authorEmail = null } = {}) {
  const row = await one(
    `
      INSERT INTO ethical_cases (title, author_firstname, author_lastname, author_email, pdf_path, creator)
      VALUES ($1, 'Tess', 'Teacher', $2, 'pending', $3)
      RETURNING id
    `,
    [`Case ${randomUUID()}`, authorEmail, creatorId]
  );
  return Number(row.id);
}

async function insertDesign(creatorId, { email = null, originalDesignId = null, caseAuthorEmail = null } = {}) {
  const design = { metainfo: { title: `Design ${randomUUID()}`, author: 'Tess Teacher' } };
  if (email) {
    design.metainfo.email = email;
  }
  // The associated case the editor saved from the designs list, with its
  // author's email, before ethicapp stopped storing it (epic #1296).
  if (caseAuthorEmail) {
    design.associatedCase = { id: 1, authorFirstname: 'Tess', authorLastname: 'Teacher', authorEmail: caseAuthorEmail };
  }
  const row = await one(
    `
      INSERT INTO designs (creator, design, visibility, original_design_id)
      VALUES ($1, $2::jsonb, 'private', $3)
      RETURNING id
    `,
    [creatorId, JSON.stringify(design), originalDesignId]
  );
  return Number(row.id);
}

// A takeout request in `status`. A ready or expired one has a package file.
async function insertTakeout(userId, status) {
  const id = randomUUID();
  const withFile = status === 'ready' || status === 'expired';
  const filePath = withFile ? `takeouts/${userId}/${id}.zip` : null;
  await query(
    `
      INSERT INTO takeout_requests (id, user_id, status, file_path, size_bytes, ready_at, expires_at, error_code)
      VALUES ($1, $2, $3::varchar, $4,
              CASE WHEN $4::text IS NULL THEN NULL ELSE 10 END,
              CASE WHEN $4::text IS NULL THEN NULL ELSE now() END,
              CASE WHEN $4::text IS NULL THEN NULL ELSE now() + interval '7 days' END,
              CASE WHEN $3::varchar = 'failed' THEN 'PACKAGE_BUILD_FAILED' END)
    `,
    [id, userId, status, filePath]
  );
  return { id, filePath: filePath ?? `takeouts/${userId}/${id}.zip` };
}

async function takeoutOf(requestId) {
  return one('SELECT status, file_path FROM takeout_requests WHERE id = $1', [requestId]);
}

async function uploadDeletionsOf(userId) {
  const rows = await query(
    `
      SELECT path, recursive, status, anonymization_run_id
      FROM upload_deletion_requests
      WHERE user_id = $1
        AND path LIKE 'takeouts/%'
      ORDER BY path
    `,
    [userId]
  );
  return rows.map((row) => ({ ...row, anonymization_run_id: Number(row.anonymization_run_id) }));
}

function expectedDeletions(paths, runId) {
  return [...paths].sort().map((path) => ({
    path,
    recursive: false,
    status: 'pending',
    anonymization_run_id: runId
  }));
}

// Waits until `pid` is blocked on a lock.
async function waitUntilBlocked(pid) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const row = await one('SELECT wait_event_type FROM pg_stat_activity WHERE pid = $1', [pid]);
    if (row?.wait_event_type === 'Lock') {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`backend ${pid} never waited for a lock`);
}

test('V52: forgetting a teacher deletes their packages and expires the other packages that may hold them', {
  skip: SKIP_REASON
}, async () => {
  const teacher = await insertUser();
  const recipient = await insertUser();

  // The teacher's own requests: one ready, one expired whose file is still
  // there, one failed and one being built.
  const ownReady = await insertTakeout(teacher.id, 'ready');
  const ownExpired = await insertTakeout(teacher.id, 'expired');
  await insertTakeout(teacher.id, 'failed');
  const ownBuilding = await insertTakeout(teacher.id, 'processing');

  // The teacher's own activity, which the teacher joined, as ethicapp does
  // when it creates one; it goes to the recipient, whose package is kept.
  const ownSession = await insertSession(teacher.id);
  await query('INSERT INTO sesusers (sesid, uid) VALUES ($1, $2)', [ownSession.sessionId, teacher.id]);
  const recipientReady = await insertTakeout(recipient.id, 'ready');
  // A design of the teacher with the teacher's email, transferred to the
  // recipient and erased there: the recipient's package does not hold it.
  await insertDesign(teacher.id, { email: teacher.mail });
  await query(
    `
      INSERT INTO activity (design, session, design_snapshot, design_schema_version)
      VALUES ($1, $2, '{"schemaVersion": "ethicapp-design/v2"}'::jsonb, 'ethicapp-design/v2')
    `,
    [await insertDesign(teacher.id, { email: teacher.mail }), ownSession.sessionId]
  );

  // A colleague whose activity the teacher took part in.
  const host = await insertUser();
  const hostSession = await insertSession(host.id);
  await query('INSERT INTO sesusers (sesid, uid) VALUES ($1, $2)', [hostSession.sessionId, teacher.id]);
  const hostReady = await insertTakeout(host.id, 'ready');

  // A colleague with a copy of the teacher's design that keeps the email.
  const designCopier = await insertUser();
  const sourceDesign = await insertDesign(teacher.id, { email: teacher.mail });
  await insertDesign(designCopier.id, { email: teacher.mail.toUpperCase(), originalDesignId: sourceDesign });
  const designCopierReady = await insertTakeout(designCopier.id, 'ready');

  // A colleague with a design that stored the teacher as its case's author.
  const caseAuthorDesigner = await insertUser();
  await insertDesign(caseAuthorDesigner.id, { caseAuthorEmail: teacher.mail.toUpperCase() });
  const caseAuthorDesignerReady = await insertTakeout(caseAuthorDesigner.id, 'ready');

  // A colleague with a case that names the teacher as author.
  const caseCopier = await insertUser();
  await insertCase(caseCopier.id, { authorEmail: teacher.mail });
  const caseCopierExpired = await insertTakeout(caseCopier.id, 'expired');

  // A colleague with a case whose author entry has the teacher's email.
  const coAuthorHost = await insertUser();
  const coAuthoredCase = await insertCase(coAuthorHost.id, { authorEmail: coAuthorHost.mail });
  const author = await one(
    "INSERT INTO ethical_case_author (author_firstname, author_lastname, author_email) VALUES ('Tess', 'Teacher', $1) RETURNING id",
    [teacher.mail]
  );
  await query('INSERT INTO ethical_cases_authors (case_id, author_id, author_order) VALUES ($1, $2, 2)', [
    coAuthoredCase, author.id
  ]);
  const coAuthorHostBuilding = await insertTakeout(coAuthorHost.id, 'requested');

  // Nothing of the teacher.
  const unrelated = await insertUser();
  const unrelatedReady = await insertTakeout(unrelated.id, 'ready');

  const result = await service().forgetTeacher({
    adminUserId: ADMIN_USER_ID,
    userId: teacher.id,
    expectedEmail: teacher.mail,
    recipientId: recipient.id,
    expectedRecipientEmail: recipient.mail,
    finishActivities: finishActivitiesOf(teacher.id)
  });

  assert.equal(result.status, 'anonymized');
  assert.equal(result.materials.transferred.activities, 1);

  // The teacher's requests are gone; the build in progress records nothing.
  assert.deepEqual(await query('SELECT id FROM takeout_requests WHERE user_id = $1', [teacher.id]), []);
  assert.deepEqual(await query(MARK_DONE_SQL, [ownBuilding.id, ownBuilding.filePath]), []);

  // The packages that may hold the teacher are expired, without a file path.
  for (const request of [hostReady, designCopierReady, caseAuthorDesignerReady, caseCopierExpired, coAuthorHostBuilding]) {
    assert.deepEqual(await takeoutOf(request.id), { status: 'expired', file_path: null }, request.filePath);
  }
  // The recipient's and the unrelated teacher's are still served.
  for (const request of [recipientReady, unrelatedReady]) {
    assert.deepEqual(await takeoutOf(request.id), { status: 'ready', file_path: request.filePath });
  }

  // Every file is queued for ethicapp, in the forgetting's run.
  assert.deepEqual(await uploadDeletionsOf(teacher.id), expectedDeletions([
    ownReady.filePath,
    ownExpired.filePath,
    hostReady.filePath,
    designCopierReady.filePath,
    caseAuthorDesignerReady.filePath,
    caseCopierExpired.filePath
  ], result.runId));
  assert.ok(result.uploadDeletions >= 6);

  const event = await one(
    'SELECT message FROM student_anonymization_events WHERE run_id = $1 AND user_id = $2',
    [result.runId, teacher.id]
  );
  assert.match(event.message, /takeout requests deleted: 4\./);
  assert.match(event.message, /other teachers' takeout requests invalidated: 5\./);
  assert.match(event.message, /takeout file deletions recorded: 6\./);
});

test('V52: forgetting a student expires the packages of the teachers whose activities hold the student', {
  skip: SKIP_REASON
}, async () => {
  const student = await insertUser({ role: 'A' });

  // Joined one teacher's activity.
  const joinedTeacher = await insertUser();
  const joined = await insertSession(joinedTeacher.id);
  await query('INSERT INTO sesusers (sesid, uid) VALUES ($1, $2)', [joined.sessionId, student.id]);
  const joinedReady = await insertTakeout(joinedTeacher.id, 'ready');

  // Wrote a chat message in another's, whose package is being asked for.
  const chatTeacher = await insertUser();
  const chatted = await insertGenericActivity(query, chatTeacher.id);
  await insertChatMessage(query, { roomId: chatted.roomIds[0], userId: student.id, content: 'A message' });
  const chatRequested = await insertTakeout(chatTeacher.id, 'requested');

  // Was placed in a group of a third one's.
  const groupTeacher = await insertUser();
  const grouped = await insertSession(groupTeacher.id);
  const team = await one('INSERT INTO teams (sesid, stageid) VALUES ($1, $2) RETURNING id', [
    grouped.sessionId, grouped.stageId
  ]);
  await query('INSERT INTO teamusers (tmid, uid) VALUES ($1, $2)', [team.id, student.id]);
  const groupExpired = await insertTakeout(groupTeacher.id, 'expired');

  // Has an AI service result in a fourth one's.
  const aiTeacher = await insertUser();
  const aiSession = await insertSession(aiTeacher.id);
  await query(
    `
      INSERT INTO external_service_results (service_id, status, user_id, session_id, raw_payload)
      VALUES ('argumentation-tutor-system', 'completed', $1, $2, '{}'::jsonb)
    `,
    [student.id, aiSession.sessionId]
  );
  const aiReady = await insertTakeout(aiTeacher.id, 'ready');

  // A teacher the student never met.
  const otherTeacher = await insertUser();
  await insertSession(otherTeacher.id);
  const otherReady = await insertTakeout(otherTeacher.id, 'ready');

  const result = await service().forgetStudent({
    adminUserId: ADMIN_USER_ID,
    userId: student.id,
    expectedEmail: student.mail
  });

  for (const request of [joinedReady, chatRequested, groupExpired, aiReady]) {
    assert.deepEqual(await takeoutOf(request.id), { status: 'expired', file_path: null }, request.filePath);
  }
  assert.deepEqual(await takeoutOf(otherReady.id), { status: 'ready', file_path: otherReady.filePath });
  assert.deepEqual(await uploadDeletionsOf(student.id), expectedDeletions([
    joinedReady.filePath,
    groupExpired.filePath,
    aiReady.filePath
  ], result.runId));

  // The teacher can ask for a new package at once.
  const fresh = await one('INSERT INTO takeout_requests (user_id) VALUES ($1) RETURNING status', [chatTeacher.id]);
  assert.equal(fresh.status, 'requested');
});

test('V52: the scheduled job\'s per-account step expires the same packages', { skip: SKIP_REASON }, async () => {
  const student = await insertUser({ role: 'A' });
  const teacher = await insertUser();
  const session = await insertSession(teacher.id);
  await query('INSERT INTO sesusers (sesid, uid) VALUES ($1, $2)', [session.sessionId, student.id]);
  const ready = await insertTakeout(teacher.id, 'ready');

  const options = { ...parseStudentAnonymizationOptions([], {}), dryRun: false };
  const client = await getPool().connect();
  let runId;
  try {
    runId = await createAnonymizationRun(client, options, 1);
  } finally {
    client.release();
  }
  const step = await anonymizeStudentAccount(getPool(), runId, { id: student.id }, options);

  assert.equal(step.status, 'succeeded');
  assert.equal(step.counts.takeoutRequestsInvalidated, 1);
  assert.deepEqual(await takeoutOf(ready.id), { status: 'expired', file_path: null });
  assert.deepEqual(await uploadDeletionsOf(student.id), expectedDeletions([ready.filePath], runId));
});

// A teacher whose activity of the generic model holds a response of the
// student, and one whose activity holds a chat message of the student, with
// a ready package each; the student joined neither session nor group.
async function genericParticipation(studentId) {
  const responseTeacher = await insertUser();
  const responded = await insertGenericActivity(query, responseTeacher.id);
  await insertResponse(query, {
    itemInstanceId: responded.itemInstanceId,
    userId: studentId,
    body: { value: 4, justification: 'A justification' }
  });
  const messageTeacher = await insertUser();
  const chatted = await insertGenericActivity(query, messageTeacher.id);
  await insertChatMessage(query, { roomId: chatted.roomIds[0], userId: studentId, content: 'A message' });
  return {
    responseReady: await insertTakeout(responseTeacher.id, 'ready'),
    messageReady: await insertTakeout(messageTeacher.id, 'ready')
  };
}

test('V56: forgetting a student expires the packages of the activities holding their responses or messages', {
  skip: SKIP_REASON
}, async () => {
  const student = await insertUser({ role: 'A' });
  const { responseReady, messageReady } = await genericParticipation(student.id);
  const otherTeacher = await insertUser();
  await insertGenericActivity(query, otherTeacher.id);
  const otherReady = await insertTakeout(otherTeacher.id, 'ready');

  const result = await service().forgetStudent({
    adminUserId: ADMIN_USER_ID,
    userId: student.id,
    expectedEmail: student.mail
  });

  for (const request of [responseReady, messageReady]) {
    assert.deepEqual(await takeoutOf(request.id), { status: 'expired', file_path: null }, request.filePath);
  }
  assert.deepEqual(await takeoutOf(otherReady.id), { status: 'ready', file_path: otherReady.filePath });
  assert.deepEqual(await uploadDeletionsOf(student.id), expectedDeletions([
    responseReady.filePath,
    messageReady.filePath
  ], result.runId));
});

test('V56: the scheduled job\'s per-account step finds the same participation', { skip: SKIP_REASON }, async () => {
  const student = await insertUser({ role: 'A' });
  const { responseReady, messageReady } = await genericParticipation(student.id);

  const options = { ...parseStudentAnonymizationOptions([], {}), dryRun: false };
  const client = await getPool().connect();
  let runId;
  try {
    runId = await createAnonymizationRun(client, options, 1);
  } finally {
    client.release();
  }
  const step = await anonymizeStudentAccount(getPool(), runId, { id: student.id }, options);

  assert.equal(step.status, 'succeeded');
  assert.equal(step.counts.takeoutRequestsInvalidated, 2);
  for (const request of [responseReady, messageReady]) {
    assert.deepEqual(await takeoutOf(request.id), { status: 'expired', file_path: null }, request.filePath);
  }
});

test('V52: a build that completes, or a request recorded, while the forgetting runs waits and serves nothing of it', {
  skip: SKIP_REASON
}, async () => {
  const student = await insertUser({ role: 'A' });
  const buildingTeacher = await insertUser();
  const askingTeacher = await insertUser();
  for (const teacher of [buildingTeacher, askingTeacher]) {
    const session = await insertSession(teacher.id);
    await query('INSERT INTO sesusers (sesid, uid) VALUES ($1, $2)', [session.sessionId, student.id]);
  }
  const building = await insertTakeout(buildingTeacher.id, 'processing');

  const forgetting = await getPool().connect();
  const processor = await getPool().connect();
  const controller = await getPool().connect();
  try {
    const options = { ...parseStudentAnonymizationOptions([], {}), dryRun: false };
    await forgetting.query('BEGIN');
    const runId = await createAnonymizationRun(forgetting, options, 1);
    const step = await anonymizeAccountInTransaction(forgetting, runId, { id: student.id }, options);
    assert.equal(step.status, 'succeeded');

    // The processor finishes the build, and the other teacher asks for a
    // package, before the forgetting commits: both wait for it.
    const { rows: [{ pid: processorPid }] } = await processor.query('SELECT pg_backend_pid() AS pid');
    const markDone = processor.query(MARK_DONE_SQL, [building.id, building.filePath]);
    await waitUntilBlocked(processorPid);
    const { rows: [{ pid: controllerPid }] } = await controller.query('SELECT pg_backend_pid() AS pid');
    const asking = controller.query(
      'INSERT INTO takeout_requests (user_id) VALUES ($1) RETURNING id',
      [askingTeacher.id]
    );
    await waitUntilBlocked(controllerPid);

    await forgetting.query('COMMIT');

    // The build records nothing (ethicapp's processor then deletes its
    // file), and the new request is built from what the forgetting left.
    assert.equal((await markDone).rows.length, 0);
    assert.deepEqual(await takeoutOf(building.id), { status: 'expired', file_path: null });
    const asked = (await asking).rows[0];
    assert.deepEqual(await takeoutOf(asked.id), { status: 'requested', file_path: null });
  } finally {
    forgetting.release();
    processor.release();
    controller.release();
  }
});

// A takeout import of the teacher (V62, ethicapp #1461) in `status`. One in
// progress, or finished with its package not deleted yet, names its file.
async function insertImport(userId, status, { withFile = status === 'uploaded' || status === 'processing' } = {}) {
  const id = randomUUID();
  const filePath = withFile ? `takeout-imports/${userId}/${id}.zip` : null;
  const finished = status === 'completed' || status === 'failed';
  await query(
    `
      INSERT INTO takeout_imports (id, user_id, status, file_path, size_bytes, error_code, finished_at)
      VALUES ($1, $2, $3::varchar, $4, 10,
              CASE WHEN $3::varchar = 'failed' THEN 'IMPORT_FAILED' END,
              CASE WHEN $5::boolean THEN now() END)
    `,
    [id, userId, status, filePath, finished]
  );
  return { id, filePath };
}

test('V62: forgetting a teacher deletes their takeout imports and queues the packages still on disk', {
  skip: SKIP_REASON
}, async () => {
  const teacher = await insertUser();
  const processing = await insertImport(teacher.id, 'processing');
  const completedWithFile = await insertImport(teacher.id, 'completed', { withFile: true });
  await insertImport(teacher.id, 'completed');
  await insertImport(teacher.id, 'failed');
  // Another teacher's import is not the forgotten teacher's to delete.
  const other = await insertUser();
  const otherUploaded = await insertImport(other.id, 'uploaded');

  const result = await service().forgetTeacher({
    adminUserId: ADMIN_USER_ID,
    userId: teacher.id,
    expectedEmail: teacher.mail,
    finishActivities: finishActivitiesOf(teacher.id)
  });

  assert.equal(result.status, 'anonymized');
  assert.deepEqual(await query('SELECT id FROM takeout_imports WHERE user_id = $1', [teacher.id]), []);
  assert.deepEqual(
    await query('SELECT status, file_path FROM takeout_imports WHERE id = $1', [otherUploaded.id]),
    [{ status: 'uploaded', file_path: otherUploaded.filePath }]
  );
  // A progress write of the import being processed finds nothing to update.
  assert.deepEqual(
    await query("UPDATE takeout_imports SET stage = 'cases' WHERE id = $1 AND status = 'processing' RETURNING id", [
      processing.id
    ]),
    []
  );

  const deletions = await query(
    `
      SELECT path, recursive, status, anonymization_run_id
      FROM upload_deletion_requests
      WHERE user_id = $1
        AND path LIKE 'takeout-imports/%'
      ORDER BY path
    `,
    [teacher.id]
  );
  assert.deepEqual(
    deletions.map((row) => ({ ...row, anonymization_run_id: Number(row.anonymization_run_id) })),
    expectedDeletions([processing.filePath, completedWithFile.filePath], result.runId)
  );

  const event = await one(
    'SELECT message FROM student_anonymization_events WHERE run_id = $1 AND user_id = $2',
    [result.runId, teacher.id]
  );
  assert.match(event.message, /takeout imports deleted: 4\./);
  assert.match(event.message, /takeout file deletions recorded: 2\./);
});
