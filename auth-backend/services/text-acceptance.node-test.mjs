import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, test } from 'node:test';

import {
  BUNDLED_CONTENT_ROOT,
  TextChangedError,
  acceptShownText,
  createBundledTextHasher,
  findPendingTexts,
  wasCreatedByAdministrator
} from './text-acceptance.js';

const BUNDLED_HASH = 'a'.repeat(64);

// institution_text_versions and user_text_acceptances in memory, answering
// the statements of services/institution-texts.js and text-acceptance.js.
function fakeDatabase({ versions = [], acceptances = [] } = {}) {
  const state = { versions, acceptances, inserts: [] };

  async function query(sql, params) {
    if (sql.includes('FROM institution_text_versions') && sql.includes('ORDER BY version DESC')) {
      const [, documentKey, locale] = params;
      const rows = state.versions
        .filter((row) => row.document_key === documentKey && row.locale === locale)
        .sort((a, b) => b.version - a.version)
        .slice(0, 1)
        .map((row) => ({ ...row, id: String(row.id), published_at: row.published_at || new Date('2026-12-16T10:00:00Z') }));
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
            bundled_sha256: row.bundled_sha256 ?? null,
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

// An acceptance; one of the bundled text carries the hash of its file.
const acceptance = (documentKey, textVersionId, acceptedAt, bundledSha256 = BUNDLED_HASH) => ({
  user_id: 3,
  document_key: documentKey,
  locale: 'es_CL',
  text_version_id: textVersionId,
  bundled_sha256: bundledSha256,
  accepted_at: new Date(acceptedAt)
});

// The bundled files of the release under test all hash to BUNDLED_HASH,
// unless a test ships another.
const shipped = (hash = BUNDLED_HASH) => ({ hashBundledText: async () => hash });
const NEW_HASH = 'e'.repeat(64);

describe('findPendingTexts (#1250)', () => {
  test('an account without any acceptance accepts both documents, bundled ones included', async () => {
    const db = fakeDatabase();

    const pending = await findPendingTexts(db, { userId: 3, locale: 'es_CL' }, shipped());

    assert.deepEqual(pending.map((text) => [text.documentKey, text.source, text.id]), [
      ['privacy', 'bundled', null],
      ['sign-up-notice', 'bundled', null]
    ]);
    assert.deepEqual(pending.map((text) => text.previousAcceptance), [null, null]);
  });

  test('nothing is pending once the effective versions are accepted', async () => {
    const db = fakeDatabase({
      versions: [version(1, 'privacy', 1, 'Mine')],
      acceptances: [acceptance('privacy', 1, '2026-12-10', null), acceptance('sign-up-notice', null, '2026-12-06')]
    });

    assert.deepEqual(await findPendingTexts(db, { userId: 3, locale: 'es_CL' }, shipped()), []);
  });

  test('a release that changes the bundled file asks again for that document only (maintainer\'s decision)', async () => {
    const db = fakeDatabase({
      versions: [version(1, 'privacy', 1, 'Mine')],
      acceptances: [acceptance('privacy', 1, '2026-12-10', null), acceptance('sign-up-notice', null, '2026-12-06')]
    });

    const pending = await findPendingTexts(db, { userId: 3, locale: 'es_CL' }, shipped(NEW_HASH));

    // The installation's privacy policy in force is unaffected.
    assert.deepEqual(pending.map((text) => [text.documentKey, text.source, text.id, text.bundledSha256]), [
      ['sign-up-notice', 'bundled', null, NEW_HASH]
    ]);
    // The screen words it as an update of what the account accepted.
    assert.deepEqual(pending[0].previousAcceptance, { version: null, bundled: true, acceptedAt: '2026-12-06T00:00:00.000Z' });
  });

  test('a release that changes the bundled file asks again after a return to the bundled text too', async () => {
    const db = fakeDatabase({
      versions: [version(1, 'privacy', 1, 'Mine'), version(2, 'privacy', 2, null)],
      acceptances: [acceptance('privacy', 2, '2026-12-10'), acceptance('sign-up-notice', null, '2026-12-06')]
    });

    assert.deepEqual(await findPendingTexts(db, { userId: 3, locale: 'es_CL' }, shipped()), []);
    assert.deepEqual(
      (await findPendingTexts(db, { userId: 3, locale: 'es_CL' }, shipped(NEW_HASH))).map((text) => [text.documentKey, text.id]),
      [['privacy', 2], ['sign-up-notice', null]]
    );
  });

  test('a new version is pending, with the reason and the previous acceptance', async () => {
    const db = fakeDatabase({
      versions: [
        version(1, 'privacy', 1, 'One'),
        version(2, 'privacy', 2, 'Two'),
        version(3, 'privacy', 3, 'Three', { change_reason: 'Anonymization date updated' })
      ],
      acceptances: [
        acceptance('privacy', 1, '2026-12-05'),
        acceptance('privacy', 2, '2026-12-10'),
        acceptance('sign-up-notice', null, '2026-12-06')
      ]
    });

    const pending = await findPendingTexts(db, { userId: 3, locale: 'es_CL' }, shipped());

    assert.equal(pending.length, 1);
    assert.equal(pending[0].documentKey, 'privacy');
    assert.equal(pending[0].source, 'installation');
    assert.equal(pending[0].id, 3);
    assert.equal(pending[0].version, 3);
    assert.equal(pending[0].content, 'Three');
    assert.equal(pending[0].changeReason, 'Anonymization date updated');
    assert.deepEqual(pending[0].previousAcceptance, {
      version: 2,
      bundled: false,
      acceptedAt: '2026-12-10T00:00:00.000Z'
    });
  });

  test('a return to the bundled text is pending for an account that accepted the installation\'s text', async () => {
    const db = fakeDatabase({
      versions: [version(1, 'sign-up-notice', 1, 'Mine'), version(2, 'sign-up-notice', 2, null)],
      acceptances: [acceptance('privacy', null, '2026-12-05'), acceptance('sign-up-notice', 1, '2026-12-05')]
    });

    const pending = await findPendingTexts(db, { userId: 3, locale: 'es_CL' }, shipped());

    assert.deepEqual(pending.map((text) => [text.documentKey, text.source, text.id, text.content]), [
      ['sign-up-notice', 'bundled', 2, null]
    ]);
  });

  test('the bundled text accepted before any publication is outdated by the first publication', async () => {
    const db = fakeDatabase({
      versions: [version(1, 'privacy', 1, 'Mine')],
      acceptances: [acceptance('privacy', null, '2026-12-05'), acceptance('sign-up-notice', null, '2026-12-05')]
    });

    const pending = await findPendingTexts(db, { userId: 3, locale: 'es_CL' }, shipped());

    assert.deepEqual(pending.map((text) => text.documentKey), ['privacy']);
    assert.deepEqual(pending[0].previousAcceptance, { version: null, bundled: true, acceptedAt: '2026-12-05T00:00:00.000Z' });
  });

  test('an acceptance in another locale does not count', async () => {
    const db = fakeDatabase({
      acceptances: [
        { ...acceptance('privacy', null, '2026-12-05'), locale: 'en_US' },
        { ...acceptance('sign-up-notice', null, '2026-12-05'), locale: 'en_US' }
      ]
    });

    assert.equal((await findPendingTexts(db, { userId: 3, locale: 'es_CL' }, shipped())).length, 2);
  });
});

describe('acceptShownText (#1250)', () => {
  const hashBundledText = async () => BUNDLED_HASH;

  test('records the installation\'s text by its row, without a hash', async () => {
    const db = fakeDatabase({ versions: [version(7, 'privacy', 2, 'Mine')] });

    const result = await acceptShownText(
      db,
      { userId: 3, shown: { documentKey: 'privacy', locale: 'es_CL', versionId: 7, source: 'installation', bundledSha256: null }, context: 'sign_in' },
      { hashBundledText }
    );

    assert.deepEqual(db.state.inserts, [[3, 'privacy', 'es_CL', 7, null, 'sign_in']]);
    assert.deepEqual(result, { id: 1, acceptedAt: '2026-12-17T08:00:00.000Z' });
  });

  test('records the bundled text with the hash of its file, before any publication and after a return', async () => {
    const db = fakeDatabase({ versions: [version(7, 'privacy', 1, 'Mine'), version(8, 'privacy', 2, null)] });

    await acceptShownText(
      db,
      { userId: 3, shown: { documentKey: 'privacy', locale: 'es_CL', versionId: 8, source: 'bundled', bundledSha256: BUNDLED_HASH }, context: 'sign_in' },
      { hashBundledText }
    );
    await acceptShownText(
      db,
      { userId: 3, shown: { documentKey: 'terms', locale: 'es_CL', versionId: null, source: 'bundled', bundledSha256: BUNDLED_HASH }, context: 'sign_up' },
      { hashBundledText }
    );

    assert.deepEqual(db.state.inserts, [
      [3, 'privacy', 'es_CL', 8, BUNDLED_HASH, 'sign_in'],
      [3, 'terms', 'es_CL', null, BUNDLED_HASH, 'sign_up']
    ]);
  });

  for (const [label, shown] of [
    ['an older version', { versionId: 7, source: 'installation', bundledSha256: null }],
    ['the bundled text after a publication', { versionId: null, source: 'bundled', bundledSha256: BUNDLED_HASH }],
    ['the installation\'s text after a return to the bundled text', { versionId: 8, source: 'installation', bundledSha256: null }],
    ['the bundled file of an earlier release', { versionId: 8, source: 'bundled', bundledSha256: NEW_HASH }]
  ]) {
    test(`refuses ${label} and records nothing`, async () => {
      const versions = label.includes('return') || label.includes('release')
        ? [version(7, 'privacy', 1, 'Mine'), version(8, 'privacy', 2, null)]
        : [version(7, 'privacy', 1, 'Old'), version(8, 'privacy', 2, 'New')];
      const db = fakeDatabase({ versions });

      await assert.rejects(
        acceptShownText(
          db,
          { userId: 3, shown: { documentKey: 'privacy', locale: 'es_CL', ...shown }, context: 'sign_in' },
          { hashBundledText }
        ),
        TextChangedError
      );
      assert.deepEqual(db.state.inserts, []);
    });
  }

  test('records nothing when the bundled file cannot be read', async () => {
    const db = fakeDatabase();

    await assert.rejects(acceptShownText(
      db,
      { userId: 3, shown: { documentKey: 'privacy', locale: 'es_CL', versionId: null, source: 'bundled', bundledSha256: BUNDLED_HASH }, context: 'sign_up' },
      { hashBundledText: async () => { throw new Error('ENOENT'); } }
    ), /ENOENT/);
    assert.deepEqual(db.state.inserts, []);
  });
});

describe('bundled text hashes (#1250)', () => {
  test('hash each shipped file as it is, for every document and locale', async () => {
    const hash = createBundledTextHasher();
    const directories = {
      privacy: 'legal/privacy',
      terms: 'legal/terms',
      'cookie-notice': 'notices/cookie',
      'sign-up-notice': 'notices/sign-up'
    };

    for (const [documentKey, directory] of Object.entries(directories)) {
      for (const locale of ['es_CL', 'en_US']) {
        const bytes = await readFile(path.join(BUNDLED_CONTENT_ROOT, directory, `${locale}.md`));
        const expected = crypto.createHash('sha256').update(bytes).digest('hex');
        assert.equal(await hash(documentKey, locale), expected, `${documentKey}/${locale}`);
        assert.match(expected, /^[0-9a-f]{64}$/);
      }
    }
  });

  test('reads a file once, and again after a failed read', async () => {
    let reads = 0;
    let fail = true;
    const hash = createBundledTextHasher({
      contentRoot: '/content',
      read: async (file) => {
        reads += 1;
        assert.equal(file, path.join('/content', 'notices/sign-up', 'es_CL.md'));
        if (fail) {
          fail = false;
          throw new Error('EIO');
        }
        return Buffer.from('notice');
      }
    });

    await assert.rejects(hash('sign-up-notice', 'es_CL'), /EIO/);
    const first = await hash('sign-up-notice', 'es_CL');
    const second = await hash('sign-up-notice', 'es_CL');

    assert.equal(first, crypto.createHash('sha256').update('notice').digest('hex'));
    assert.equal(second, first);
    assert.equal(reads, 2);
  });

  test('rejects an unknown document', async () => {
    await assert.rejects(createBundledTextHasher()('cookies', 'es_CL'), /No bundled text/);
  });
});

describe('wasCreatedByAdministrator (#1250)', () => {
  test('reads the console\'s audit of a successful account creation', async () => {
    const db = fakeDatabase();
    assert.equal(await wasCreatedByAdministrator(db, 5), true);
    assert.equal(await wasCreatedByAdministrator(db, 6), false);
  });
});
