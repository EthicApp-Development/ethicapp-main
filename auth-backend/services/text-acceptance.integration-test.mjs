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
  createBundledTextIdentity,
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

// Publishes the next version of a document and locale: content null is a
// return to the bundled text, which records the bundled revision then
// shipping (bundledRevision). requiresAcceptance false is a minor change.
async function publish(client, documentKey, locale, content, { requiresAcceptance = true, bundledRevision = null } = {}) {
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
        (document_key, locale, version, content, published_by, change_reason, requires_acceptance, bundled_revision)
      VALUES ($1, $2, $3, $4, 1, $5, $6, $7)
      RETURNING id
    `,
    [
      documentKey,
      locale,
      Number(current.version) + 1,
      content,
      content ? 'Integration change' : null,
      requiresAcceptance,
      content === null ? bundledRevision : null
    ]
  );
  return Number(row.id);
}

// The bundled files of a release: the real hashes, with the given
// revisions (1 by default).
const realIdentity = createBundledTextIdentity();
function release(revisions = {}) {
  return {
    bundledTextIdentity: async (documentKey, locale) => ({
      ...(await realIdentity(documentKey, locale)),
      revision: revisions[documentKey] ?? 1
    })
  };
}

// The text a page showing the effective text would send.
async function shownEffective(client, documentKey, locale, options = release()) {
  const effective = await findCurrentText(client, documentKey, locale, options);
  return {
    documentKey,
    locale,
    versionId: effective.id,
    source: effective.source,
    bundledRevision: effective.bundledRevision,
    bundledSha256: effective.bundledSha256
  };
}

async function acceptEffective(client, userId, documentKey, options = release()) {
  await acceptShownText(client, {
    userId,
    shown: await shownEffective(client, documentKey, 'es_CL', options),
    context: 'sign_in'
  }, options);
}

// Whether the account must accept the privacy policy (es_CL) at its next
// sign-in, under a release.
async function asked(client, userId, options = release()) {
  const pending = await findPendingTexts(client, { userId, locale: 'es_CL' }, options);
  return pending.some((text) => text.documentKey === 'privacy');
}

// Each test starts from an account that accepted both documents as they
// are, and leaves no row behind. The table may hold other suites'
// publications, which are rolled back too, so each case publishes on top.
async function caseWith(work) {
  await inRolledBackTransaction(async (client) => {
    const userId = await insertUser(client);
    await work(client, userId);
  });
}

test('V50 rule: an account without any acceptance is asked for both documents', { skip: SKIP_REASON }, async () => {
  await caseWith(async (client, userId) => {
    const pending = await findPendingTexts(client, { userId, locale: 'es_CL' }, release());
    assert.deepEqual(pending.map((text) => text.documentKey), ['privacy', 'sign-up-notice']);
  });
});

test('V50 rule: a minor publication after an accepted one asks nobody; a marked one asks again', { skip: SKIP_REASON }, async () => {
  await caseWith(async (client, userId) => {
    await publish(client, 'privacy', 'es_CL', '# One');
    assert.equal(await asked(client, userId), true);
    await acceptEffective(client, userId, 'privacy');
    await acceptEffective(client, userId, 'sign-up-notice');
    assert.equal(await asked(client, userId), false);

    await publish(client, 'privacy', 'es_CL', '# One, typo fixed', { requiresAcceptance: false });
    assert.equal(await asked(client, userId), false);

    const marked = await publish(client, 'privacy', 'es_CL', '# Two');
    const pending = await findPendingTexts(client, { userId, locale: 'es_CL' }, release());
    // What the account is asked to accept is the effective text.
    assert.deepEqual(pending.map((text) => [text.documentKey, text.id]), [['privacy', marked]]);
    await acceptEffective(client, userId, 'privacy');
    assert.equal(await asked(client, userId), false);
  });
});

test('V50 rule: a minor change followed by a marked one asks for the latest text', { skip: SKIP_REASON }, async () => {
  await caseWith(async (client, userId) => {
    await publish(client, 'privacy', 'es_CL', '# One');
    await acceptEffective(client, userId, 'privacy');
    await publish(client, 'privacy', 'es_CL', '# One b', { requiresAcceptance: false });
    await publish(client, 'privacy', 'es_CL', '# Two');
    assert.equal(await asked(client, userId), true);
  });
});

test('V50 rule: a return to the bundled text marked minor asks nobody; a marked return asks again', { skip: SKIP_REASON }, async () => {
  await caseWith(async (client, userId) => {
    await publish(client, 'privacy', 'es_CL', '# One');
    await acceptEffective(client, userId, 'privacy');
    await publish(client, 'privacy', 'es_CL', null, { requiresAcceptance: false, bundledRevision: 1 });
    assert.equal(await asked(client, userId), false);

    await publish(client, 'privacy', 'es_CL', '# Two', { requiresAcceptance: false });
    await publish(client, 'privacy', 'es_CL', null, { bundledRevision: 1 });
    assert.equal(await asked(client, userId), true);
    await acceptEffective(client, userId, 'privacy');
    assert.equal(await asked(client, userId), false);
  });
});

test('V50 rule: while the bundled text applies, a raised revision asks again and an edited file alone does not', {
  skip: SKIP_REASON
}, async () => {
  await caseWith(async (client, userId) => {
    // Before any publication of this document in this transaction, the
    // bundled text may or may not apply (other suites roll back theirs), so
    // a return to it makes the case explicit.
    await publish(client, 'privacy', 'es_CL', '# Mine', { requiresAcceptance: false });
    await publish(client, 'privacy', 'es_CL', null, { bundledRevision: 1 });
    await acceptEffective(client, userId, 'privacy', release({ privacy: 1 }));
    assert.equal(await asked(client, userId, release({ privacy: 1 })), false);

    // The file edited, same revision: the hash differs and nobody is asked.
    const typoFixed = {
      bundledTextIdentity: async (documentKey, locale) => ({ revision: 1, sha256: '0'.repeat(64) })
    };
    assert.equal(await asked(client, userId, typoFixed), false);

    // Revision 2 shipped: asked, with revision 2 recorded on acceptance.
    assert.equal(await asked(client, userId, release({ privacy: 2 })), true);
    await acceptEffective(client, userId, 'privacy', release({ privacy: 2 }));
    assert.equal(await asked(client, userId, release({ privacy: 2 })), false);
    const { rows: [row] } = await client.query(
      'SELECT bundled_revision FROM user_text_acceptances WHERE user_id = $1 AND document_key = $2 ORDER BY id DESC LIMIT 1',
      [userId, 'privacy']
    );
    assert.equal(row.bundled_revision, 2);
  });
});

test('V50 rule: a revision raised while an installation text is in force asks nobody; the later return decides', {
  skip: SKIP_REASON
}, async () => {
  await caseWith(async (client, userId) => {
    await publish(client, 'privacy', 'es_CL', '# Mine');
    await acceptEffective(client, userId, 'privacy');
    // Revision 2 ships while the installation's text is in force.
    assert.equal(await asked(client, userId, release({ privacy: 2 })), false);

    // A minor return published under revision 2: nobody asked.
    await publish(client, 'privacy', 'es_CL', null, { requiresAcceptance: false, bundledRevision: 2 });
    assert.equal(await asked(client, userId, release({ privacy: 2 })), false);
    // Revision 3 ships during that bundled period: asked.
    assert.equal(await asked(client, userId, release({ privacy: 3 })), true);
  });

  await caseWith(async (client, userId) => {
    await publish(client, 'privacy', 'es_CL', '# Mine');
    await acceptEffective(client, userId, 'privacy');
    // A marked return asks, whatever the revision.
    await publish(client, 'privacy', 'es_CL', null, { bundledRevision: 2 });
    assert.equal(await asked(client, userId, release({ privacy: 2 })), true);
  });
});

test('V50 rule: an acceptance in another locale does not count', { skip: SKIP_REASON }, async () => {
  await caseWith(async (client, userId) => {
    await publish(client, 'privacy', 'es_CL', '# Mine');
    await acceptEffective(client, userId, 'privacy');
    assert.equal(await asked(client, userId), false);
    const pending = await findPendingTexts(client, { userId, locale: 'en_US' }, release());
    assert.equal(pending.length, 2);
  });
});

test('V50 rule: an older text is refused and nothing is recorded', { skip: SKIP_REASON }, async () => {
  await caseWith(async (client, userId) => {
    const first = await publish(client, 'privacy', 'es_CL', '# One');
    await publish(client, 'privacy', 'es_CL', '# Two');
    const stale = { documentKey: 'privacy', locale: 'es_CL', versionId: first, source: 'installation', bundledRevision: null, bundledSha256: null };
    await assert.rejects(acceptShownText(client, { userId, shown: stale, context: 'sign_in' }, release()), TextChangedError);
    const { rowCount } = await client.query('SELECT 1 FROM user_text_acceptances WHERE user_id = $1', [userId]);
    assert.equal(rowCount, 0);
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
      bundled_revision: effective.bundledRevision,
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
      ? { ...text, version_id: 999999999, source: 'installation', bundled_revision: null, bundled_sha256: null }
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
        SELECT document_key, locale, text_version_id, bundled_revision, bundled_sha256, context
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
      const identity = await realIdentity(row.document_key, 'en_US');
      assert.equal(row.bundled_sha256, shown.source === 'bundled' ? identity.sha256 : null);
      assert.equal(row.bundled_revision, shown.source === 'bundled' ? identity.revision : null);
    }
  } finally {
    consoleError.mock.restore();
    await appDb.pool.end();
  }
});
