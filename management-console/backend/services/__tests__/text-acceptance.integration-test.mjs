// Integration tests for the record of accepted legal texts (V50, #1250) and
// the console's reads of it, against a real PostgreSQL database with
// migrations V1-V50 or later applied.
//
// Run with `npm run test:integration`, setting ETHICAPP_INTEGRATION_DATABASE_URL
// to a disposable database. Every test runs in a transaction that is rolled
// back, and none assumes the tables are empty.

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import pg from 'pg';

import {
  countAccountsAskedToAccept,
  getVersionAcceptanceFigures,
  listUserTextAcceptances
} from '../text-acceptance.service.js';

const DATABASE_URL = process.env.ETHICAPP_INTEGRATION_DATABASE_URL;
const SKIP_REASON = DATABASE_URL
  ? false
  : 'ETHICAPP_INTEGRATION_DATABASE_URL is not set; integration tests skipped.';

if (SKIP_REASON) {
  console.warn(SKIP_REASON);
}

const CHECK_VIOLATION = '23514';
const FOREIGN_KEY_VIOLATION = '23503';
const RESTRICT_VIOLATION = '23001';
const HASH = 'd'.repeat(64);
// What auth-backend would report as the shipped bundled file.
const shipping = (revision = 1) => ({ currentBundledIdentity: async () => ({ revision, sha256: HASH }) });

let pool = null;

function getPool() {
  pool ??= new pg.Pool({ connectionString: DATABASE_URL, max: 2 });
  return pool;
}

test.after(async () => {
  await pool?.end();
});

async function inRolledBackTransaction(work) {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    await work(client);
  } finally {
    await client.query('ROLLBACK');
    client.release();
  }
}

async function failure(client, sql, params = []) {
  await client.query('SAVEPOINT expected_failure');
  try {
    await client.query(sql, params);
  } catch (error) {
    await client.query('ROLLBACK TO SAVEPOINT expected_failure');
    return error;
  }
  await client.query('ROLLBACK TO SAVEPOINT expected_failure');
  return assert.fail(`Statement was accepted: ${sql}`);
}

async function insertUser(client, { locale = 'es_CL', active = true, confirmed = true } = {}) {
  const { rows: [row] } = await client.query(
    `
      INSERT INTO users (name, mail, role, active, email_confirmed, preferred_locale)
      VALUES ('Integration Account', $1, 'A', $2, $3, $4)
      RETURNING id
    `,
    [`it-1250-${randomUUID()}@example.com`, active, confirmed, locale]
  );
  return row.id;
}

// Publishes the next version of a document and locale (content null: a
// return to the bundled text, under bundled revision 1) and returns its id.
async function publish(client, documentKey, locale, content, { requiresAcceptance = true } = {}) {
  const { rows: [current] } = await client.query(
    `
      SELECT coalesce(max(version), 0) AS version
      FROM institution_text_versions
      WHERE institution_id = 1 AND document_key = $1 AND locale = $2
    `,
    [documentKey, locale]
  );
  const { rows: [row] } = await client.query(
    `
      INSERT INTO institution_text_versions
        (document_key, locale, version, content, published_by, requires_acceptance, bundled_revision)
      VALUES ($1, $2, $3, $4, 1, $5, $6)
      RETURNING id, version
    `,
    [documentKey, locale, Number(current.version) + 1, content, requiresAcceptance, content === null ? 1 : null]
  );
  return { id: Number(row.id), version: Number(row.version) };
}

const INSERT_ACCEPTANCE = `
  INSERT INTO user_text_acceptances
    (user_id, document_key, locale, text_version_id, bundled_sha256, context, accepted_at, bundled_revision)
  VALUES ($1, $2, $3, $4, $5, $6, coalesce($7, now()), $8)
  RETURNING id
`;

// An acceptance; of the bundled text (a hash) at revision 1 unless given.
function accept(client, userId, {
  documentKey = 'privacy',
  locale = 'es_CL',
  versionId = null,
  hash = HASH,
  revision = hash ? 1 : null,
  context = 'sign_up',
  at = null
} = {}) {
  return client.query(INSERT_ACCEPTANCE, [userId, documentKey, locale, versionId, hash, context, at, revision]);
}

test('V50: an acceptance names the exact text: a version row, or the bundled file by its hash', { skip: SKIP_REASON }, async () => {
  await inRolledBackTransaction(async (client) => {
    const userId = await insertUser(client);
    const own = await publish(client, 'privacy', 'es_CL', '# Mine');
    const back = await publish(client, 'privacy', 'es_CL', null);

    await accept(client, userId, { versionId: null, hash: HASH });
    await accept(client, userId, { versionId: own.id, hash: null, context: 'sign_in' });
    await accept(client, userId, { versionId: back.id, hash: HASH, context: 'sign_in' });

    const { rows } = await client.query(
      'SELECT text_version_id, bundled_sha256, context FROM user_text_acceptances WHERE user_id = $1 ORDER BY id',
      [userId]
    );
    assert.deepEqual(rows.map((row) => [row.text_version_id && Number(row.text_version_id), row.bundled_sha256, row.context]), [
      [null, HASH, 'sign_up'],
      [own.id, null, 'sign_in'],
      [back.id, HASH, 'sign_in']
    ]);
  });
});

test('V50: the checks refuse an acceptance that does not identify its text', { skip: SKIP_REASON }, async () => {
  await inRolledBackTransaction(async (client) => {
    const userId = await insertUser(client);
    const own = await publish(client, 'sign-up-notice', 'es_CL', 'Notice');
    const back = await publish(client, 'sign-up-notice', 'es_CL', null);
    const params = (overrides) => [userId, 'sign-up-notice', 'es_CL', null, HASH, 'sign_up', null, 1].map(
      (value, index) => (index in overrides ? overrides[index] : value)
    );

    for (const [label, overrides, code] of [
      ['no version and no bundled text', { 4: null, 7: null }, CHECK_VIOLATION],
      ['a bundled revision without the hash', { 4: null }, CHECK_VIOLATION],
      ['a hash without the bundled revision', { 7: null }, CHECK_VIOLATION],
      ['a bundled revision of zero', { 7: 0 }, CHECK_VIOLATION],
      ['a malformed hash', { 4: 'ABC' }, CHECK_VIOLATION],
      ['an upper-case hash', { 4: 'D'.repeat(64) }, CHECK_VIOLATION],
      ['an unknown document', { 1: 'cookies' }, CHECK_VIOLATION],
      ['an unknown locale', { 2: 'es_ES' }, CHECK_VIOLATION],
      ['an unknown context', { 5: 'console' }, CHECK_VIOLATION],
      ['the installation\'s text with a hash', { 3: own.id }, CHECK_VIOLATION],
      ['a return to the bundled text without its revision and hash', { 3: back.id, 4: null, 7: null }, CHECK_VIOLATION],
      ['a version of another document', { 1: 'privacy', 3: own.id, 4: null, 7: null }, CHECK_VIOLATION],
      ['a version of another locale', { 2: 'en_US', 3: own.id, 4: null, 7: null }, CHECK_VIOLATION],
      ['a version that does not exist', { 3: 999999999, 4: null, 7: null }, FOREIGN_KEY_VIOLATION],
      ['an account that does not exist', { 0: 999999999 }, FOREIGN_KEY_VIOLATION]
    ]) {
      const error = await failure(client, INSERT_ACCEPTANCE, params(overrides));
      assert.equal(error.code, code, label);
    }
  });
});

test('V50: an acceptance never changes, and goes with a deleted account', { skip: SKIP_REASON }, async () => {
  await inRolledBackTransaction(async (client) => {
    const userId = await insertUser(client, { active: false, confirmed: false });
    const { rows: [row] } = await accept(client, userId);

    const update = await failure(client, "UPDATE user_text_acceptances SET context = 'sign_in' WHERE id = $1", [row.id]);
    assert.equal(update.code, RESTRICT_VIOLATION);

    await client.query('DELETE FROM users WHERE id = $1', [userId]);
    const { rowCount } = await client.query('SELECT 1 FROM user_text_acceptances WHERE id = $1', [row.id]);
    assert.equal(rowCount, 0);
  });
});

test('V50: a version an account accepted stays: institution_text_versions is still append-only', { skip: SKIP_REASON }, async () => {
  await inRolledBackTransaction(async (client) => {
    const userId = await insertUser(client);
    const own = await publish(client, 'privacy', 'en_US', 'Mine');
    await accept(client, userId, { locale: 'en_US', versionId: own.id, hash: null });

    const error = await failure(client, 'DELETE FROM institution_text_versions WHERE id = $1', [own.id]);
    assert.equal(error.code, RESTRICT_VIOLATION);
  });
});

test('V50: requires_acceptance defaults to true, the bundled revision belongs to returns, and both are immutable', {
  skip: SKIP_REASON
}, async () => {
  await inRolledBackTransaction(async (client) => {
    const own = await publish(client, 'terms', 'en_US', 'Mine');
    const { rows: [row] } = await client.query(
      'SELECT requires_acceptance, bundled_revision FROM institution_text_versions WHERE id = $1',
      [own.id]
    );
    assert.deepEqual(row, { requires_acceptance: true, bundled_revision: null });

    const withRevision = await failure(
      client,
      `INSERT INTO institution_text_versions (document_key, locale, version, content, published_by, bundled_revision)
       VALUES ('terms', 'en_US', $1, 'Other', 1, 2)`,
      [own.version + 1]
    );
    assert.equal(withRevision.code, CHECK_VIOLATION);
    const update = await failure(client, 'UPDATE institution_text_versions SET requires_acceptance = false WHERE id = $1', [own.id]);
    assert.equal(update.code, RESTRICT_VIOLATION);
  });
});

test('#1250: the user page lists the latest acceptance of each document with the rule\'s status', { skip: SKIP_REASON }, async () => {
  await inRolledBackTransaction(async (client) => {
    const userId = await insertUser(client, { locale: 'es' });
    const v1 = await publish(client, 'privacy', 'es_CL', 'One');
    await accept(client, userId, { documentKey: 'terms', at: '2026-12-06T11:02:00Z' });
    await accept(client, userId, { documentKey: 'privacy', versionId: v1.id, hash: null, at: '2026-12-06T11:02:00Z' });
    const v2 = await publish(client, 'privacy', 'es_CL', 'Two');
    await accept(client, userId, { documentKey: 'privacy', versionId: v2.id, hash: null, context: 'sign_in', at: '2026-12-10T08:14:00Z' });

    // A minor publication after the accepted version: still up to date.
    const v3 = await publish(client, 'privacy', 'es_CL', 'Two, typo fixed', { requiresAcceptance: false });
    let result = await listUserTextAcceptances(client, userId, shipping());
    let privacy = result.acceptances.find((item) => item.documentKey === 'privacy');
    assert.equal(result.locale, 'es_CL');
    assert.deepEqual(privacy.accepted, {
      versionId: v2.id,
      version: v2.version,
      bundled: false,
      bundledRevision: null,
      bundledSha256: null,
      acceptedAt: '2026-12-10T08:14:00.000Z',
      context: 'sign_in'
    });
    assert.deepEqual(privacy.effective, { versionId: v3.id, version: v3.version, bundled: false, requiresAcceptance: false, bundledRevision: null });
    assert.equal(privacy.status, 'current');

    // A marked publication: pending.
    await publish(client, 'privacy', 'es_CL', 'Three');
    result = await listUserTextAcceptances(client, userId, shipping());
    privacy = result.acceptances.find((item) => item.documentKey === 'privacy');
    assert.equal(privacy.status, 'pending');

    const terms = result.acceptances.find((item) => item.documentKey === 'terms');
    assert.equal(terms.accepted.bundledSha256, HASH);
    assert.equal(terms.accepted.bundledRevision, 1);

    const notice = result.acceptances.find((item) => item.documentKey === 'sign-up-notice');
    assert.equal(notice.accepted, null);
    assert.equal(notice.status, 'pending');

    // The bundled terms behind a raised revision: earlier version (the terms
    // are not asked again). The terms may have rows from other suites,
    // rolled back; a marked return makes the case explicit.
    await publish(client, 'terms', 'es_CL', 'Mine');
    await publish(client, 'terms', 'es_CL', null);
    const returnRow = await client.query(
      "SELECT id FROM institution_text_versions WHERE document_key = 'terms' AND locale = 'es_CL' ORDER BY version DESC LIMIT 1"
    );
    await accept(client, userId, { documentKey: 'terms', versionId: Number(returnRow.rows[0].id), context: 'sign_in', at: '2026-12-17T08:00:00Z' });
    assert.equal((await listUserTextAcceptances(client, userId, shipping(1))).acceptances.find((item) => item.documentKey === 'terms').status, 'current');
    assert.equal((await listUserTextAcceptances(client, userId, shipping(2))).acceptances.find((item) => item.documentKey === 'terms').status, 'outdated');
  });
});

test('#1250: the figures count accounts by the locale they sign in with, and those up to date under the rule', { skip: SKIP_REASON }, async () => {
  await inRolledBackTransaction(async (client) => {
    const before = {
      es: await countAccountsAskedToAccept(client, { documentKey: 'privacy', locale: 'es_CL' }),
      en: await countAccountsAskedToAccept(client, { documentKey: 'privacy', locale: 'en_US' })
    };
    const spanish = [];
    for (const locale of ['es_CL', 'es', 'ES-ar', ' es_mx ']) {
      spanish.push(await insertUser(client, { locale }));
    }
    for (const locale of ['en_US', 'fr', 'esperanto', null]) {
      await insertUser(client, { locale });
    }
    // Cannot sign in: not counted.
    await insertUser(client, { locale: 'es_CL', active: false });
    await insertUser(client, { locale: 'es_CL', confirmed: false });

    assert.equal(await countAccountsAskedToAccept(client, { documentKey: 'privacy', locale: 'es_CL' }), before.es + 4);
    assert.equal(await countAccountsAskedToAccept(client, { documentKey: 'sign-up-notice', locale: 'en_US' }), before.en + 4);
    assert.equal(await countAccountsAskedToAccept(client, { documentKey: 'terms', locale: 'es_CL' }), null);

    const own = await publish(client, 'sign-up-notice', 'es_CL', 'Notice');
    const zero = await getVersionAcceptanceFigures(client, { documentKey: 'sign-up-notice', locale: 'es_CL' }, shipping());
    assert.equal(zero.upToDate, 0);
    await accept(client, spanish[0], { documentKey: 'sign-up-notice', versionId: own.id, hash: null });
    await accept(client, spanish[1], { documentKey: 'sign-up-notice', versionId: own.id, hash: null });
    // A second acceptance of the same version by the same account counts once.
    await accept(client, spanish[1], { documentKey: 'sign-up-notice', versionId: own.id, hash: null, context: 'sign_in' });

    // A minor return to the bundled text: those who accepted stay up to date.
    const back = await publish(client, 'sign-up-notice', 'es_CL', null, { requiresAcceptance: false });
    await accept(client, spanish[2], { documentKey: 'sign-up-notice', versionId: back.id, context: 'sign_in' });
    let figures = await getVersionAcceptanceFigures(client, { documentKey: 'sign-up-notice', locale: 'es_CL' }, shipping(1));
    assert.equal(figures.askedAtSignIn, true);
    assert.equal(figures.accountsAsked, zero.accountsAsked);
    assert.equal(figures.upToDate, 3);
    assert.deepEqual(figures.versions.slice(0, 2), [
      { versionId: back.id, version: back.version, bundled: true, requiresAcceptance: false, effective: true, acceptedBy: 1 },
      { versionId: own.id, version: own.version, bundled: false, requiresAcceptance: true, effective: false, acceptedBy: 2 }
    ]);

    // Bundled revision 2 ships during that bundled period: only an account
    // that accepts it is up to date.
    figures = await getVersionAcceptanceFigures(client, { documentKey: 'sign-up-notice', locale: 'es_CL' }, shipping(2));
    assert.equal(figures.upToDate, 0);
    await accept(client, spanish[3], { documentKey: 'sign-up-notice', versionId: back.id, revision: 2, context: 'sign_in' });
    await client.query('UPDATE users SET active = false WHERE id = $1', [spanish[0]]);
    figures = await getVersionAcceptanceFigures(client, { documentKey: 'sign-up-notice', locale: 'es_CL' }, shipping(2));
    assert.equal(figures.upToDate, 1);
    assert.equal(figures.accountsAsked, zero.accountsAsked - 1);
  });
});
