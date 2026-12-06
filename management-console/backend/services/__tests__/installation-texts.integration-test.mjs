// Integration tests for publishing installation texts from the console
// (#1249) and for the text target of admin audit events (V49), against a
// real PostgreSQL database with migrations V1-V49 or later applied.
//
// Run with `npm run test:integration`, setting ETHICAPP_INTEGRATION_DATABASE_URL
// to a disposable database. institution_text_versions and admin_audit_events
// are append-only, so the publications these tests make stay: they work on
// the cookie notice in English from whatever version it has, and assume no
// one else publishes it while they run.

import assert from 'node:assert/strict';
import test from 'node:test';
import pg from 'pg';

import { createInstallationTextsStore } from '../installation-texts.service.js';

const DATABASE_URL = process.env.ETHICAPP_INTEGRATION_DATABASE_URL;
const SKIP_REASON = DATABASE_URL
  ? false
  : 'ETHICAPP_INTEGRATION_DATABASE_URL is not set; integration tests skipped.';

if (SKIP_REASON) {
  console.warn(SKIP_REASON);
}

const TARGET = Object.freeze({ documentKey: 'cookie-notice', locale: 'en_US' });
// Administrator ids with no users row: neither column has a foreign key.
const ADMIN_USER_ID = 2147480001;
const OTHER_ADMIN_USER_ID = 2147480002;
const CHECK_VIOLATION = '23514';
const silentLogger = { error: () => {} };

let pool = null;

function getPool() {
  pool ??= new pg.Pool({ connectionString: DATABASE_URL, max: 4 });
  return pool;
}

test.after(async () => {
  await pool?.end();
});

function store() {
  return createInstallationTextsStore({ pool: getPool(), logger: silentLogger });
}

async function currentVersion() {
  return (await store().getDocument(TARGET)).currentVersion;
}

async function auditRowsSince(id) {
  const result = await getPool().query(
    `
      SELECT *
      FROM admin_audit_events
      WHERE id > $1
        AND action LIKE 'institution_text.%'
      ORDER BY id
    `,
    [id]
  );
  return result.rows;
}

async function lastAuditId() {
  const result = await getPool().query('SELECT coalesce(max(id), 0) AS id FROM admin_audit_events');
  return Number(result.rows[0].id);
}

// Puts an installation text in place, so a test starts from a known state.
async function ensureInstallationText() {
  const document = await store().getDocument(TARGET);
  if (document.source === 'installation') {
    return document;
  }
  await store().publishVersion({
    ...TARGET,
    adminUserId: ADMIN_USER_ID,
    content: `Setup text ${Date.now()}`,
    changeReason: null,
    expectedVersion: document.currentVersion
  });
  return store().getDocument(TARGET);
}

test('V49: an audit event names a whole text target or none', { skip: SKIP_REASON }, async () => {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const insert = (values) => client.query(
      `
        INSERT INTO admin_audit_events
          (admin_user_id, action, outcome, target_document_key, target_locale, target_text_version)
        VALUES (1, 'institution_text.publish', 'succeeded', $1, $2, $3)
      `,
      values
    );

    await insert(['privacy', 'es_CL', 1]);
    await insert([null, null, null]);

    for (const values of [
      ['privacy', null, null],
      ['privacy', 'es_CL', null],
      [null, 'es_CL', 2],
      ['imprint', 'es_CL', 1],
      ['privacy', 'es_ES', 1],
      ['privacy', 'es_CL', 0]
    ]) {
      await client.query('SAVEPOINT attempt');
      await assert.rejects(insert(values), { code: CHECK_VIOLATION, constraint: 'admin_audit_events_text_target_check' }, JSON.stringify(values));
      await client.query('ROLLBACK TO SAVEPOINT attempt');
    }
  } finally {
    await client.query('ROLLBACK');
    client.release();
  }
});

test('publishing stores the next version and audits it without the text', { skip: SKIP_REASON }, async () => {
  const before = await currentVersion();
  const auditId = await lastAuditId();
  const content = `## Cookies\n\nInstallation text ${Date.now()}.`;

  const result = await store().publishVersion({
    ...TARGET,
    adminUserId: ADMIN_USER_ID,
    content,
    changeReason: 'Integration test',
    expectedVersion: before
  });

  assert.equal(result.version, before + 1);
  assert.equal(result.document.source, 'installation');
  assert.deepEqual(
    {
      version: result.document.versions[0].version,
      content: result.document.versions[0].content,
      changeReason: result.document.versions[0].changeReason,
      publishedBy: result.document.versions[0].publishedBy
    },
    { version: before + 1, content, changeReason: 'Integration test', publishedBy: { id: ADMIN_USER_ID, name: null } }
  );

  const audits = await auditRowsSince(auditId);
  assert.equal(audits.length, 1);
  assert.deepEqual(
    [audits[0].action, audits[0].outcome, audits[0].admin_user_id, audits[0].target_user_id,
      audits[0].target_document_key, audits[0].target_locale, audits[0].target_text_version],
    ['institution_text.publish', 'succeeded', ADMIN_USER_ID, null, 'cookie-notice', 'en_US', before + 1]
  );
  assert.ok(!JSON.stringify(audits[0]).includes('Installation text'));

  const listed = (await store().listDocuments()).find((entry) => entry.documentKey === 'cookie-notice' && entry.locale === 'en_US');
  assert.deepEqual([listed.source, listed.version], ['installation', before + 1]);
});

test('a publication based on an older version is refused and audited', { skip: SKIP_REASON }, async () => {
  const before = (await ensureInstallationText()).currentVersion;
  const auditId = await lastAuditId();

  await assert.rejects(
    store().publishVersion({ ...TARGET, adminUserId: ADMIN_USER_ID, content: 'Stale', changeReason: null, expectedVersion: before - 1 }),
    (error) => error.code === 'VERSION_CONFLICT' && error.details.currentVersion === before
  );

  assert.equal(await currentVersion(), before);
  const audits = await auditRowsSince(auditId);
  assert.deepEqual(audits.map((row) => [row.outcome, row.reason_code, row.target_text_version]), [['refused', 'VERSION_CONFLICT', before]]);
});

test('two administrators publishing at once: one version is stored, the other is a conflict', { skip: SKIP_REASON }, async () => {
  const before = (await ensureInstallationText()).currentVersion;
  const auditId = await lastAuditId();
  const publish = (adminUserId, content) => store().publishVersion({
    ...TARGET, adminUserId, content, changeReason: null, expectedVersion: before
  });

  const results = await Promise.allSettled([
    publish(ADMIN_USER_ID, `First ${Date.now()}`),
    publish(OTHER_ADMIN_USER_ID, `Second ${Date.now()}`)
  ]);

  const fulfilled = results.filter((result) => result.status === 'fulfilled');
  const rejected = results.filter((result) => result.status === 'rejected');
  assert.equal(fulfilled.length, 1);
  assert.equal(rejected.length, 1);
  assert.equal(rejected[0].reason.code, 'VERSION_CONFLICT');
  assert.equal(fulfilled[0].value.version, before + 1);
  assert.equal(await currentVersion(), before + 1);

  const audits = await auditRowsSince(auditId);
  assert.deepEqual(
    audits.map((row) => [row.outcome, row.reason_code, row.target_text_version]).sort(),
    [['refused', 'VERSION_CONFLICT', before + 1], ['succeeded', null, before + 1]].sort()
  );
});

test('publishing the current text again is refused', { skip: SKIP_REASON }, async () => {
  const document = await ensureInstallationText();

  await assert.rejects(
    store().publishVersion({
      ...TARGET,
      adminUserId: ADMIN_USER_ID,
      content: document.versions[0].content,
      changeReason: null,
      expectedVersion: document.currentVersion
    }),
    { code: 'UNCHANGED_CONTENT' }
  );
  assert.equal(await currentVersion(), document.currentVersion);
});

test('returning to the bundled text adds a row without content, once', { skip: SKIP_REASON }, async () => {
  const before = (await ensureInstallationText()).currentVersion;
  const auditId = await lastAuditId();

  const result = await store().resetToBundled({ ...TARGET, adminUserId: ADMIN_USER_ID, expectedVersion: before });

  assert.equal(result.version, before + 1);
  assert.equal(result.document.source, 'bundled');
  assert.deepEqual([result.document.versions[0].kind, result.document.versions[0].content], ['bundled', null]);
  // Earlier versions stay.
  assert.equal(result.document.versions.length, before + 1);

  await assert.rejects(
    store().resetToBundled({ ...TARGET, adminUserId: ADMIN_USER_ID, expectedVersion: before + 1 }),
    { code: 'ALREADY_BUNDLED' }
  );

  const audits = await auditRowsSince(auditId);
  assert.deepEqual(
    audits.map((row) => [row.action, row.outcome, row.reason_code, row.target_text_version]),
    [
      ['institution_text.reset', 'succeeded', null, before + 1],
      ['institution_text.reset', 'refused', 'ALREADY_BUNDLED', before + 2]
    ]
  );

  const listed = (await store().listDocuments()).find((entry) => entry.documentKey === 'cookie-notice' && entry.locale === 'en_US');
  assert.deepEqual([listed.source, listed.version], ['bundled', before + 1]);
});
