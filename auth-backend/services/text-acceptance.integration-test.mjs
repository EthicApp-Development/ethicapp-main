// Integration tests for the record of accepted legal texts (V50, #1250):
// the sign-in check and the acceptance against a real PostgreSQL database
// with migrations V1-V50 or later applied, and POST /register writing the
// acceptances in the transaction that creates the account.
//
// Run with `npm run test:integration`, setting ETHICAPP_INTEGRATION_DATABASE_URL
// to a disposable database. The service tests run in transactions that are
// rolled back; the sign-up test inserts an account that is not removed.

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import express from 'express';
import pg from 'pg';
import supertest from 'supertest';

import {
  TextChangedError,
  acceptShownText,
  createBundledTextHasher,
  findCurrentText,
  findPendingTexts
} from './text-acceptance.js';

const DATABASE_URL = process.env.ETHICAPP_INTEGRATION_DATABASE_URL;
const SKIP_REASON = DATABASE_URL
  ? false
  : 'ETHICAPP_INTEGRATION_DATABASE_URL is not set; integration tests skipped.';

if (SKIP_REASON) {
  console.warn(SKIP_REASON);
}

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

async function insertUser(client, locale = 'es_CL') {
  const { rows: [row] } = await client.query(
    `
      INSERT INTO users (name, mail, role, active, email_confirmed, preferred_locale)
      VALUES ('Integration Account', $1, 'P', true, true, $2)
      RETURNING id
    `,
    [`it-1250-${randomUUID()}@example.com`, locale]
  );
  return row.id;
}

async function publish(client, documentKey, locale, content) {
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
      INSERT INTO institution_text_versions (document_key, locale, version, content, published_by, change_reason)
      VALUES ($1, $2, $3, $4, 1, $5)
      RETURNING id
    `,
    [documentKey, locale, Number(current.version) + 1, content, content ? 'Integration change' : null]
  );
  return Number(row.id);
}

// The text a page showing the effective version would send.
async function shownEffective(client, documentKey, locale) {
  const effective = await findCurrentText(client, documentKey, locale);
  return { documentKey, locale, versionId: effective.id, source: effective.source, bundledSha256: effective.bundledSha256 };
}

const hashBundledText = createBundledTextHasher();

test('#1250: an account accepts the effective texts once, and again after each publication and return', {
  skip: SKIP_REASON
}, async () => {
  await inRolledBackTransaction(async (client) => {
    const userId = await insertUser(client);

    // Nothing accepted yet: both documents, whatever their effective text.
    let pending = await findPendingTexts(client, { userId, locale: 'es_CL' });
    assert.deepEqual(pending.map((text) => text.documentKey), ['privacy', 'sign-up-notice']);

    for (const text of pending) {
      await acceptShownText(client, {
        userId,
        shown: await shownEffective(client, text.documentKey, 'es_CL'),
        context: 'sign_in'
      });
    }
    assert.deepEqual(await findPendingTexts(client, { userId, locale: 'es_CL' }), []);

    // A publication asks again, with the reason and the previous acceptance.
    const published = await publish(client, 'privacy', 'es_CL', '# Política propia');
    pending = await findPendingTexts(client, { userId, locale: 'es_CL' });
    assert.deepEqual(pending.map((text) => [text.documentKey, text.id, text.source]), [['privacy', published, 'installation']]);
    assert.equal(pending[0].changeReason, 'Integration change');
    assert.ok(pending[0].previousAcceptance.acceptedAt);

    // An older text is refused and nothing is recorded.
    const stale = { documentKey: 'privacy', locale: 'es_CL', versionId: published - 1, source: 'bundled', bundledSha256: 'a'.repeat(64) };
    await assert.rejects(acceptShownText(client, { userId, shown: stale, context: 'sign_in' }), TextChangedError);

    await acceptShownText(client, { userId, shown: await shownEffective(client, 'privacy', 'es_CL'), context: 'sign_in' });
    assert.deepEqual(await findPendingTexts(client, { userId, locale: 'es_CL' }), []);

    // A return to the bundled text asks again; the bundled file is recorded
    // by its hash.
    const returned = await publish(client, 'privacy', 'es_CL', null);
    pending = await findPendingTexts(client, { userId, locale: 'es_CL' });
    assert.deepEqual(pending.map((text) => [text.id, text.source, text.content]), [[returned, 'bundled', null]]);
    assert.equal(pending[0].previousAcceptance.bundled, false);
    await acceptShownText(client, { userId, shown: await shownEffective(client, 'privacy', 'es_CL'), context: 'sign_in' });

    const { rows } = await client.query(
      `
        SELECT text_version_id, bundled_sha256
        FROM user_text_acceptances
        WHERE user_id = $1 AND document_key = 'privacy'
        ORDER BY id DESC
        LIMIT 2
      `,
      [userId]
    );
    assert.deepEqual(rows.map((row) => [Number(row.text_version_id), row.bundled_sha256]), [
      [returned, await hashBundledText('privacy', 'es_CL')],
      [published, null]
    ]);
    assert.deepEqual(await findPendingTexts(client, { userId, locale: 'es_CL' }), []);

    // A release that ships another bundled privacy file asks again for it,
    // and the bundled sign-up notice, unchanged in that release, stays
    // accepted unless it applies too.
    const otherRelease = {
      hashBundledText: async (documentKey, locale) => (documentKey === 'privacy'
        ? 'f'.repeat(64)
        : hashBundledText(documentKey, locale))
    };
    pending = await findPendingTexts(client, { userId, locale: 'es_CL' }, otherRelease);
    assert.deepEqual(pending.map((text) => [text.documentKey, text.bundledSha256]), [['privacy', 'f'.repeat(64)]]);

    // Another locale is a document of its own.
    assert.equal((await findPendingTexts(client, { userId, locale: 'en_US' })).length, 2);
  });
});

test('#1250: POST /register records the three texts with the new account, in its transaction', {
  skip: SKIP_REASON
}, async () => {
  // config/database.js reads the connection from the PG* variables.
  const url = new URL(DATABASE_URL);
  Object.assign(process.env, {
    PGHOST: url.hostname,
    PGPORT: url.port || '5432',
    PGUSER: decodeURIComponent(url.username),
    PGPASSWORD: decodeURIComponent(url.password),
    PGDATABASE: url.pathname.slice(1)
  });
  const { default: authRoutes } = await import('../routes/auth.routes.js');
  const { default: appDb } = await import('../config/database.js');
  const app = express();
  app.use(express.json());
  app.use('/', authRoutes);

  const email = `it-1250-${randomUUID()}@example.com`;
  const acceptedTexts = [];
  for (const documentKey of ['privacy', 'terms', 'sign-up-notice']) {
    const effective = await findCurrentText(getPool(), documentKey, 'en_US');
    acceptedTexts.push({
      document_key: documentKey,
      locale: 'en_US',
      version_id: effective.id,
      source: effective.source,
      bundled_sha256: effective.bundledSha256
    });
  }
  const payload = {
    firstname: 'Integration',
    lastname: 'Student',
    gender: 'O',
    email,
    password: 'Integration-Pass!42',
    password_confirmation: 'Integration-Pass!42',
    preferred_locale: 'en_US'
  };
  const consoleError = test.mock.method(console, 'error', () => {});

  try {
    // A text that is not the effective one: refused, and no account is left.
    const stale = acceptedTexts.map((text) => (text.document_key === 'terms'
      ? { ...text, version_id: 999999999, source: 'installation', bundled_sha256: null }
      : text));
    const refused = await supertest(app).post('/register').send({ ...payload, accepted_texts: stale });
    assert.equal(refused.status, 409);
    assert.equal(refused.body.code, 'texts_changed');
    const { rowCount: leftBehind } = await getPool().query('SELECT 1 FROM users WHERE lower(mail) = $1', [email]);
    assert.equal(leftBehind, 0);

    const created = await supertest(app).post('/register').send({ ...payload, accepted_texts: acceptedTexts });
    assert.equal(created.status, 201);

    const { rows } = await getPool().query(
      `
        SELECT document_key, locale, text_version_id, bundled_sha256, context
        FROM user_text_acceptances
        WHERE user_id = $1
        ORDER BY document_key
      `,
      [created.body.user_id]
    );
    assert.deepEqual(rows.map((row) => row.document_key), ['privacy', 'sign-up-notice', 'terms']);
    for (const row of rows) {
      const shown = acceptedTexts.find((text) => text.document_key === row.document_key);
      assert.equal(row.locale, 'en_US');
      assert.equal(row.context, 'sign_up');
      assert.equal(row.text_version_id === null ? null : Number(row.text_version_id), shown.version_id);
      assert.equal(
        row.bundled_sha256,
        shown.source === 'bundled' ? await hashBundledText(row.document_key, 'en_US') : null
      );
    }
  } finally {
    consoleError.mock.restore();
    await appDb.pool.end();
  }
});
