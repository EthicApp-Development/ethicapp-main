// The service around the acceptance record. Who is up to date is decided
// by V50's text_acceptance_is_current(), which the integration tests cover
// case by case; here the database answers it from a fixed set.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, test } from 'node:test';

import {
  ACCEPTANCE_REVISIONS_FILE,
  BUNDLED_CONTENT_ROOT,
  TextChangedError,
  acceptShownText,
  createBundledTextIdentity,
  findPendingTexts,
  wasCreatedByAdministrator
} from './text-acceptance.js';

const BUNDLED = Object.freeze({ revision: 2, sha256: 'a'.repeat(64) });
const shipped = (identity = BUNDLED) => ({ bundledTextIdentity: async () => identity });

// institution_text_versions and user_text_acceptances in memory, answering
// the statements of services/institution-texts.js and text-acceptance.js.
// upToDate lists the documents text_acceptance_is_current() answers true.
function fakeDatabase({ versions = [], acceptances = [], upToDate = [] } = {}) {
  const state = { versions, acceptances, inserts: [], currentCalls: [] };

  async function query(sql, params) {
    if (sql.includes('text_acceptance_is_current')) {
      state.currentCalls.push(params);
      return { rowCount: 1, rows: [{ current: upToDate.includes(params[1]) }] };
    }

    if (sql.includes('FROM institution_text_versions') && sql.includes('ORDER BY version DESC')) {
      const [, documentKey, locale] = params;
      const rows = state.versions
        .filter((row) => row.document_key === documentKey && row.locale === locale)
        .sort((a, b) => b.version - a.version)
        .slice(0, 1)
        .map((row) => ({ ...row, id: String(row.id), published_at: new Date('2026-12-16T10:00:00Z') }));
      return { rowCount: rows.length, rows };
    }

    if (sql.includes('SELECT change_reason')) {
      const row = state.versions.find((version) => version.id === params[0]);
      return { rowCount: row ? 1 : 0, rows: row ? [{ change_reason: row.change_reason ?? null }] : [] };
    }

    if (sql.includes('FROM user_text_acceptances')) {
      const [userId, locale, documentKeys] = params;
      const rows = state.acceptances
        .filter((row) => row.user_id === userId && row.locale === locale && documentKeys.includes(row.document_key))
        .sort((a, b) => b.accepted_at - a.accepted_at)
        .map((row) => {
          const version = state.versions.find((candidate) => candidate.id === row.text_version_id);
          return {
            document_key: row.document_key,
            text_version_id: row.text_version_id === null ? null : String(row.text_version_id),
            version: version ? version.version : null,
            bundled: row.text_version_id === null || version.content === null,
            bundled_sha256: null,
            accepted_at: row.accepted_at
          };
        });
      return { rowCount: rows.length, rows };
    }

    if (sql.includes('INSERT INTO user_text_acceptances')) {
      state.inserts.push(params);
      return { rowCount: 1, rows: [{ id: String(state.inserts.length), accepted_at: new Date('2026-12-17T08:00:00Z') }] };
    }

    if (sql.includes('FROM admin_audit_events')) {
      return { rowCount: params[0] === 5 ? 1 : 0, rows: params[0] === 5 ? [{ '?column?': 1 }] : [] };
    }

    throw new Error(`Unexpected statement: ${sql}`);
  }

  return { query, state };
}

const version = (id, documentKey, number, content, extra = {}) => ({
  id, document_key: documentKey, locale: 'es_CL', version: number, content, ...extra
});

describe('findPendingTexts (#1250)', () => {
  test('asks the database rule, with the shipped bundled revision, for each document', async () => {
    const db = fakeDatabase({ upToDate: ['privacy', 'sign-up-notice'] });

    assert.deepEqual(await findPendingTexts(db, { userId: 3, locale: 'es_CL' }, shipped()), []);
    assert.deepEqual(db.state.currentCalls, [
      [3, 'privacy', 'es_CL', 2],
      [3, 'sign-up-notice', 'es_CL', 2]
    ]);
  });

  test('a pending bundled text carries its revision and hash, for the page to send back', async () => {
    const db = fakeDatabase({ upToDate: ['privacy'] });

    const pending = await findPendingTexts(db, { userId: 3, locale: 'es_CL' }, shipped());

    assert.deepEqual(pending.map((text) => [text.documentKey, text.source, text.id, text.bundledRevision, text.bundledSha256]), [
      ['sign-up-notice', 'bundled', null, 2, 'a'.repeat(64)]
    ]);
    assert.equal(pending[0].previousAcceptance, null);
  });

  test('a pending installation text carries the reason and the previous acceptance', async () => {
    const db = fakeDatabase({
      versions: [version(2, 'privacy', 2, 'Two'), version(3, 'privacy', 3, 'Three', { change_reason: 'Anonymization date updated' })],
      acceptances: [{ user_id: 3, document_key: 'privacy', locale: 'es_CL', text_version_id: 2, accepted_at: new Date('2026-12-10') }],
      upToDate: ['sign-up-notice']
    });

    const [pending] = await findPendingTexts(db, { userId: 3, locale: 'es_CL' }, shipped());

    assert.equal(pending.id, 3);
    assert.equal(pending.source, 'installation');
    assert.equal(pending.bundledRevision, null);
    assert.equal(pending.changeReason, 'Anonymization date updated');
    assert.deepEqual(pending.previousAcceptance, { version: 2, bundled: false, acceptedAt: '2026-12-10T00:00:00.000Z' });
  });
});

describe('acceptShownText (#1250)', () => {
  const installationShown = { documentKey: 'privacy', locale: 'es_CL', versionId: 7, source: 'installation', bundledRevision: null, bundledSha256: null };

  test('records the installation\'s text by its row, without bundled columns', async () => {
    const db = fakeDatabase({ versions: [version(7, 'privacy', 2, 'Mine')] });

    const result = await acceptShownText(db, { userId: 3, shown: installationShown, context: 'sign_in' }, shipped());

    assert.deepEqual(db.state.inserts, [[3, 'privacy', 'es_CL', 7, null, null, 'sign_in']]);
    assert.deepEqual(result, { id: 1, acceptedAt: '2026-12-17T08:00:00.000Z' });
  });

  test('records the bundled text with its revision and hash, before any publication and after a return', async () => {
    const db = fakeDatabase({ versions: [version(7, 'privacy', 1, 'Mine'), version(8, 'privacy', 2, null)] });
    const bundledShown = (documentKey, versionId) => ({
      documentKey, locale: 'es_CL', versionId, source: 'bundled', bundledRevision: 2, bundledSha256: 'a'.repeat(64)
    });

    await acceptShownText(db, { userId: 3, shown: bundledShown('privacy', 8), context: 'sign_in' }, shipped());
    await acceptShownText(db, { userId: 3, shown: bundledShown('terms', null), context: 'sign_up' }, shipped());

    assert.deepEqual(db.state.inserts, [
      [3, 'privacy', 'es_CL', 8, 2, 'a'.repeat(64), 'sign_in'],
      [3, 'terms', 'es_CL', null, 2, 'a'.repeat(64), 'sign_up']
    ]);
  });

  for (const [label, versions, shown] of [
    ['an older version', [version(7, 'privacy', 1, 'Old'), version(8, 'privacy', 2, 'New')], installationShown],
    ['the installation\'s text after a return to the bundled text', [version(7, 'privacy', 1, 'Mine'), version(8, 'privacy', 2, null)],
      { ...installationShown, versionId: 8 }],
    ['the bundled file of an earlier release (another hash)', [version(8, 'privacy', 2, null)],
      { documentKey: 'privacy', locale: 'es_CL', versionId: 8, source: 'bundled', bundledRevision: 2, bundledSha256: 'b'.repeat(64) }],
    ['the bundled file of an earlier revision', [version(8, 'privacy', 2, null)],
      { documentKey: 'privacy', locale: 'es_CL', versionId: 8, source: 'bundled', bundledRevision: 1, bundledSha256: 'a'.repeat(64) }]
  ]) {
    test(`refuses ${label} and records nothing`, async () => {
      const db = fakeDatabase({ versions });

      await assert.rejects(acceptShownText(db, { userId: 3, shown, context: 'sign_in' }, shipped()), TextChangedError);
      assert.deepEqual(db.state.inserts, []);
    });
  }

  test('records nothing when the bundled file cannot be read', async () => {
    const db = fakeDatabase();

    await assert.rejects(acceptShownText(
      db,
      { userId: 3, shown: { documentKey: 'privacy', locale: 'es_CL', versionId: null, source: 'bundled', bundledRevision: 1, bundledSha256: 'a'.repeat(64) }, context: 'sign_up' },
      { bundledTextIdentity: async () => { throw new Error('ENOENT'); } }
    ), /ENOENT/);
    assert.deepEqual(db.state.inserts, []);
  });
});

describe('bundled text identities (#1250)', () => {
  test('give each shipped file its manifest revision and the hash of its bytes', async () => {
    const identity = createBundledTextIdentity();
    const manifest = JSON.parse(await readFile(path.join(BUNDLED_CONTENT_ROOT, ACCEPTANCE_REVISIONS_FILE), 'utf8'));
    const directories = {
      privacy: 'legal/privacy',
      terms: 'legal/terms',
      'cookie-notice': 'notices/cookie',
      'sign-up-notice': 'notices/sign-up'
    };

    for (const [documentKey, directory] of Object.entries(directories)) {
      for (const locale of ['es_CL', 'en_US']) {
        const bytes = await readFile(path.join(BUNDLED_CONTENT_ROOT, directory, `${locale}.md`));
        assert.deepEqual(await identity(documentKey, locale), {
          revision: manifest[documentKey][locale].revision,
          sha256: crypto.createHash('sha256').update(bytes).digest('hex')
        }, `${documentKey}/${locale}`);
      }
    }
  });

  test('read a file once, and again after a failed read', async () => {
    let reads = 0;
    let fail = true;
    const identity = createBundledTextIdentity({
      contentRoot: '/content',
      read: async (file) => {
        if (file.endsWith(ACCEPTANCE_REVISIONS_FILE)) {
          return Buffer.from(JSON.stringify({ 'sign-up-notice': { es_CL: { revision: 3, sha256: 'x' } } }));
        }
        reads += 1;
        assert.equal(file, path.join('/content', 'notices/sign-up', 'es_CL.md'));
        if (fail) {
          fail = false;
          throw new Error('EIO');
        }
        return Buffer.from('notice');
      }
    });

    await assert.rejects(identity('sign-up-notice', 'es_CL'), /EIO/);
    const first = await identity('sign-up-notice', 'es_CL');
    const second = await identity('sign-up-notice', 'es_CL');

    assert.deepEqual(first, { revision: 3, sha256: crypto.createHash('sha256').update('notice').digest('hex') });
    assert.deepEqual(second, first);
    assert.equal(reads, 2);
  });

  test('reject an unknown document, and a document without a revision', async () => {
    await assert.rejects(createBundledTextIdentity()('cookies', 'es_CL'), /No bundled text/);
    const withoutRevision = createBundledTextIdentity({
      contentRoot: '/content',
      read: async (file) => Buffer.from(file.endsWith('.json') ? '{}' : 'text')
    });
    await assert.rejects(withoutRevision('privacy', 'es_CL'), /No acceptance revision/);
  });
});

describe('wasCreatedByAdministrator (#1250)', () => {
  test('reads the console\'s audit of a successful account creation', async () => {
    const db = fakeDatabase();
    assert.equal(await wasCreatedByAdministrator(db, 5), true);
    assert.equal(await wasCreatedByAdministrator(db, 6), false);
  });
});
