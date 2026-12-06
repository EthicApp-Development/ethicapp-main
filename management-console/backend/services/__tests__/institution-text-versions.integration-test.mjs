// Integration tests for the storage of installation texts (V48, #1247),
// against a real PostgreSQL database with migrations V1-V48 or later
// applied.
//
// Run with `npm run test:integration`, setting ETHICAPP_INTEGRATION_DATABASE_URL
// to a disposable database. Every test runs in a transaction that is rolled
// back, so the suite leaves no row behind, and it does not assume the table
// is empty: other suites may have published texts.

import assert from 'node:assert/strict';
import test from 'node:test';
import pg from 'pg';

const DATABASE_URL = process.env.ETHICAPP_INTEGRATION_DATABASE_URL;
const SKIP_REASON = DATABASE_URL
  ? false
  : 'ETHICAPP_INTEGRATION_DATABASE_URL is not set; integration tests skipped.';

if (SKIP_REASON) {
  console.warn(SKIP_REASON);
}

const ADMIN_USER_ID = 1;
const UNIQUE_VIOLATION = '23505';
const CHECK_VIOLATION = '23514';
const FOREIGN_KEY_VIOLATION = '23503';
const NOT_NULL_VIOLATION = '23502';
const RESTRICT_VIOLATION = '23001';
const FEATURE_NOT_SUPPORTED = '0A000';
const MAX_CONTENT_LENGTH = 20000;
const MAX_CHANGE_REASON_LENGTH = 200;

let pool = null;

function getPool() {
  pool ??= new pg.Pool({ connectionString: DATABASE_URL, max: 2 });
  return pool;
}

test.after(async () => {
  await pool?.end();
});

// Runs `work` inside a transaction that is always rolled back.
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

// Runs a statement that must fail, inside a savepoint so the transaction
// stays usable, and returns the error.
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

const INSERT_VERSION = `
  INSERT INTO institution_text_versions
    (document_key, locale, version, content, change_reason, published_by)
  VALUES ($1, $2, $3, $4, $5, $6)
  RETURNING id, institution_id, version, published_at
`;

function versionParams({
  documentKey = 'privacy',
  locale = 'es_CL',
  version,
  content = '# Privacy policy\n\nText of the installation.',
  changeReason = null,
  publishedBy = ADMIN_USER_ID
}) {
  return [documentKey, locale, version, content, changeReason, publishedBy];
}

async function currentVersion(client, documentKey = 'privacy', locale = 'es_CL') {
  const { rows } = await client.query(
    `
      SELECT version, content
      FROM institution_text_versions
      WHERE institution_id = 1 AND document_key = $1 AND locale = $2
      ORDER BY version DESC
      LIMIT 1
    `,
    [documentKey, locale]
  );
  return rows[0] ?? null;
}

// Publishes a text as the next version of the document and returns its number.
async function publishNext(client, overrides = {}) {
  const current = await currentVersion(client, overrides.documentKey, overrides.locale);
  const version = (current?.version ?? 0) + 1;
  const { rows } = await client.query(INSERT_VERSION, versionParams({ ...overrides, version }));
  return { ...rows[0], version };
}

test('a publication adds a row with the next version of its document and locale', { skip: SKIP_REASON }, async () => {
  await inRolledBackTransaction(async (client) => {
    const first = await publishNext(client, { changeReason: 'First text of the installation' });
    const second = await publishNext(client, { content: 'Second text.' });
    const otherLocale = await publishNext(client, { locale: 'en_US' });

    assert.equal(second.version, first.version + 1);
    assert.equal(first.institution_id, 1);
    assert.ok(first.published_at instanceof Date);
    assert.notEqual(otherLocale.id, second.id);
    assert.deepEqual(await currentVersion(client), { version: second.version, content: 'Second text.' });

    const { rows } = await client.query(
      'SELECT content, change_reason, published_by FROM institution_text_versions WHERE id = $1',
      [first.id]
    );
    assert.deepEqual(rows, [{
      content: '# Privacy policy\n\nText of the installation.',
      change_reason: 'First text of the installation',
      published_by: ADMIN_USER_ID
    }]);
  });
});

test('every document key and locale of the epic is accepted, and no other', { skip: SKIP_REASON }, async () => {
  await inRolledBackTransaction(async (client) => {
    for (const documentKey of ['privacy', 'terms', 'cookie-notice', 'sign-up-notice']) {
      for (const locale of ['es_CL', 'en_US']) {
        await publishNext(client, { documentKey, locale });
      }
    }

    const unknownDocument = await failure(
      client,
      INSERT_VERSION,
      versionParams({ documentKey: 'imprint', version: 1 })
    );
    assert.equal(unknownDocument.code, CHECK_VIOLATION);
    assert.equal(unknownDocument.constraint, 'institution_text_versions_document_key_check');

    const unknownLocale = await failure(client, INSERT_VERSION, versionParams({ locale: 'es_ES', version: 1 }));
    assert.equal(unknownLocale.code, CHECK_VIOLATION);
    assert.equal(unknownLocale.constraint, 'institution_text_versions_locale_check');
  });
});

test('a version number already taken or one that skips ahead is refused', { skip: SKIP_REASON }, async () => {
  await inRolledBackTransaction(async (client) => {
    const published = await publishNext(client);

    const taken = await failure(client, INSERT_VERSION, versionParams({ version: published.version }));
    assert.equal(taken.code, UNIQUE_VIOLATION);
    assert.equal(taken.constraint, 'institution_text_versions_version_key');

    const skipped = await failure(client, INSERT_VERSION, versionParams({ version: published.version + 2 }));
    assert.equal(skipped.code, CHECK_VIOLATION);
    assert.match(skipped.message, /skips ahead/);

    const zero = await failure(client, INSERT_VERSION, versionParams({ documentKey: 'terms', version: 0 }));
    assert.equal(zero.code, CHECK_VIOLATION);
    assert.equal(zero.constraint, 'institution_text_versions_version_check');
  });
});

test('the content holds at most 20,000 characters and is never blank', { skip: SKIP_REASON }, async () => {
  await inRolledBackTransaction(async (client) => {
    // Characters, not bytes: each "ñ" takes two bytes in UTF-8.
    await publishNext(client, { content: 'ñ'.repeat(MAX_CONTENT_LENGTH) });

    for (const content of ['a'.repeat(MAX_CONTENT_LENGTH + 1), '', ' \n\t ']) {
      const current = await currentVersion(client);
      const error = await failure(
        client,
        INSERT_VERSION,
        versionParams({ version: current.version + 1, content })
      );
      assert.equal(error.code, CHECK_VIOLATION);
      assert.equal(error.constraint, 'institution_text_versions_content_check');
    }
  });
});

test('the reason for the change is optional, short and never blank', { skip: SKIP_REASON }, async () => {
  await inRolledBackTransaction(async (client) => {
    await publishNext(client, { changeReason: null });
    await publishNext(client, { changeReason: 'r'.repeat(MAX_CHANGE_REASON_LENGTH) });

    for (const changeReason of ['r'.repeat(MAX_CHANGE_REASON_LENGTH + 1), '', '  ']) {
      const current = await currentVersion(client);
      const error = await failure(
        client,
        INSERT_VERSION,
        versionParams({ version: current.version + 1, changeReason })
      );
      assert.equal(error.code, CHECK_VIOLATION);
      assert.equal(error.constraint, 'institution_text_versions_change_reason_check');
    }
  });
});

test('returning to the bundled text adds a row without content and keeps the history', { skip: SKIP_REASON }, async () => {
  await inRolledBackTransaction(async (client) => {
    const published = await publishNext(client, { content: 'Own text.' });
    const returned = await publishNext(client, { content: null, changeReason: 'Back to the bundled text' });

    assert.equal(returned.version, published.version + 1);
    assert.deepEqual(await currentVersion(client), { version: returned.version, content: null });

    const { rows: [kept] } = await client.query(
      'SELECT content FROM institution_text_versions WHERE id = $1',
      [published.id]
    );
    assert.equal(kept.content, 'Own text.');

    // The bundled text already applies: a second return is refused.
    const repeated = await failure(
      client,
      INSERT_VERSION,
      versionParams({ version: returned.version + 1, content: null })
    );
    assert.equal(repeated.code, CHECK_VIOLATION);
    assert.match(repeated.message, /bundled text already applies/);

    // The installation can publish again afterwards.
    const again = await publishNext(client, { content: 'Own text, again.' });
    assert.equal(again.version, returned.version + 1);
    assert.deepEqual(await currentVersion(client), { version: again.version, content: 'Own text, again.' });
  });
});

test('a document without a published text cannot return to the bundled one', { skip: SKIP_REASON }, async () => {
  await inRolledBackTransaction(async (client) => {
    const current = await currentVersion(client, 'cookie-notice', 'en_US');
    if (current && current.content !== null) {
      await publishNext(client, { documentKey: 'cookie-notice', locale: 'en_US', content: null });
    }
    const latest = await currentVersion(client, 'cookie-notice', 'en_US');

    const error = await failure(
      client,
      INSERT_VERSION,
      versionParams({
        documentKey: 'cookie-notice',
        locale: 'en_US',
        version: (latest?.version ?? 0) + 1,
        content: null
      })
    );
    assert.equal(error.code, CHECK_VIOLATION);
    assert.match(error.message, /bundled text already applies/);
  });
});

test('published versions cannot be updated, deleted or truncated', { skip: SKIP_REASON }, async () => {
  await inRolledBackTransaction(async (client) => {
    const published = await publishNext(client);

    const statements = [
      ['UPDATE institution_text_versions SET content = $2 WHERE id = $1', [published.id, 'Edited.'], /UPDATE is not allowed/],
      ['UPDATE institution_text_versions SET published_by = NULL WHERE id = $1', [published.id], /UPDATE is not allowed/],
      ['DELETE FROM institution_text_versions WHERE id = $1', [published.id], /DELETE is not allowed/]
    ];

    for (const [sql, params, message] of statements) {
      const error = await failure(client, sql, params);
      assert.equal(error.code, RESTRICT_VIOLATION, sql);
      assert.match(error.message, message);
    }

    // Since V50, user_text_acceptances references the table, and PostgreSQL
    // refuses the TRUNCATE for that foreign key (feature_not_supported)
    // before the trigger of V48 would refuse it.
    const truncate = await failure(client, 'TRUNCATE institution_text_versions');
    assert.ok([RESTRICT_VIOLATION, FEATURE_NOT_SUPPORTED].includes(truncate.code), truncate.code);

    const { rows } = await client.query(
      'SELECT content FROM institution_text_versions WHERE id = $1',
      [published.id]
    );
    assert.equal(rows[0].content, '# Privacy policy\n\nText of the installation.');
  });
});

test('the publisher is an account id without a foreign key, and the institution is the installation\'s', { skip: SKIP_REASON }, async () => {
  await inRolledBackTransaction(async (client) => {
    // An id no account holds: the history must outlive the account it names.
    const { rows: [{ missing_id: missingId }] } = await client.query(
      'SELECT COALESCE(MAX(id), 0) + 1000000 AS missing_id FROM users'
    );
    const published = await publishNext(client, { publishedBy: missingId });
    const current = await currentVersion(client);
    assert.equal(current.version, published.version);

    const missingPublisher = await failure(
      client,
      INSERT_VERSION,
      versionParams({ version: current.version + 1, publishedBy: null })
    );
    assert.equal(missingPublisher.code, NOT_NULL_VIOLATION);

    const invalidPublisher = await failure(
      client,
      INSERT_VERSION,
      versionParams({ version: current.version + 1, publishedBy: 0 })
    );
    assert.equal(invalidPublisher.code, CHECK_VIOLATION);
    assert.equal(invalidPublisher.constraint, 'institution_text_versions_published_by_check');

    const otherInstitution = await failure(
      client,
      `
        INSERT INTO institution_text_versions
          (institution_id, document_key, locale, version, content, published_by)
        VALUES (2, 'privacy', 'es_CL', 1, 'Text.', $1)
      `,
      [ADMIN_USER_ID]
    );
    assert.equal(otherInstitution.code, FOREIGN_KEY_VIOLATION);
  });
});
