import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  ACCOUNT_LOCALE_SQL,
  TEXT_ACCEPTANCE_ERRORS,
  accountLocale,
  countAccountsAskedToAccept,
  getVersionAcceptanceFigures,
  listUserTextAcceptances
} from '../text-acceptance.service.js';

const HASH = 'b'.repeat(64);

// Answers the statements of the service from fixed rows, keyed by a word of
// the statement, and records them.
function fakeDb(answers) {
  const calls = [];
  return {
    calls,
    async query(sql, params) {
      calls.push({ sql, params });
      for (const [needle, rows] of answers) {
        if (sql.includes(needle)) {
          const value = typeof rows === 'function' ? rows(params) : rows;
          return { rowCount: value.length, rows: value };
        }
      }
      throw new Error(`Unexpected statement: ${sql}`);
    }
  };
}

function acceptanceRow(overrides) {
  return {
    document_key: 'privacy',
    locale: 'es_CL',
    text_version_id: null,
    version: null,
    bundled: true,
    bundled_sha256: HASH,
    accepted_at: new Date('2026-12-06T11:02:00Z'),
    context: 'sign_up',
    ...overrides
  };
}

describe('accountLocale', () => {
  it('follows the canonical rule', () => {
    assert.equal(accountLocale('es_CL'), 'es_CL');
    assert.equal(accountLocale('es'), 'es_CL');
    assert.equal(accountLocale('ES-ar'), 'es_CL');
    assert.equal(accountLocale('en_US'), 'en_US');
    assert.equal(accountLocale('fr'), 'en_US');
    assert.equal(accountLocale(null), 'en_US');
    assert.equal(accountLocale('esperanto'), 'en_US');
  });
});

describe('listUserTextAcceptances (#1250)', () => {
  it('lists each document with its status, as on the user page', async () => {
    const db = fakeDb([
      ['FROM users', [{ preferred_locale: 'es_CL' }]],
      ['FROM user_text_acceptances', [
        acceptanceRow({ document_key: 'terms' }),
        acceptanceRow({
          document_key: 'privacy',
          text_version_id: '2',
          version: 2,
          bundled: false,
          bundled_sha256: null,
          accepted_at: new Date('2026-12-10T08:14:00Z'),
          context: 'sign_in'
        }),
        acceptanceRow({ document_key: 'sign-up-notice', text_version_id: '4', version: 1, bundled: false, bundled_sha256: null })
      ]],
      ['FROM institution_text_versions', [
        { document_key: 'privacy', locale: 'es_CL', id: '3', version: 3, bundled: false },
        { document_key: 'sign-up-notice', locale: 'es_CL', id: '4', version: 1, bundled: false }
      ]]
    ]);

    const result = await listUserTextAcceptances(db, 22);

    assert.equal(result.locale, 'es_CL');
    assert.deepEqual(result.acceptances.map((item) => [item.documentKey, item.status]), [
      ['privacy', 'pending'],
      ['sign-up-notice', 'current'],
      ['terms', 'current']
    ]);
    assert.deepEqual(result.acceptances[0], {
      documentKey: 'privacy',
      locale: 'es_CL',
      accepted: {
        versionId: 2,
        version: 2,
        bundled: false,
        bundledSha256: null,
        acceptedAt: '2026-12-10T08:14:00.000Z',
        context: 'sign_in'
      },
      effective: { versionId: 3, version: 3, bundled: false },
      status: 'pending'
    });
    assert.deepEqual(result.acceptances[2].accepted, {
      versionId: null,
      version: null,
      bundled: true,
      bundledSha256: HASH,
      acceptedAt: '2026-12-06T11:02:00.000Z',
      context: 'sign_up'
    });
    assert.deepEqual(result.acceptances[2].effective, { versionId: null, version: null, bundled: true });
    assert.deepEqual(db.calls[1].params, [22]);
  });

  it('lists the documents asked at sign-in as pending for an account that accepted nothing', async () => {
    const db = fakeDb([
      ['FROM users', [{ preferred_locale: 'en' }]],
      ['FROM user_text_acceptances', []],
      ['FROM institution_text_versions', [{ document_key: 'privacy', locale: 'en_US', id: '9', version: 2, bundled: true }]]
    ]);

    const result = await listUserTextAcceptances(db, 5);

    assert.deepEqual(result.acceptances, [
      { documentKey: 'privacy', locale: 'en_US', accepted: null, effective: { versionId: 9, version: 2, bundled: true }, status: 'pending' },
      { documentKey: 'sign-up-notice', locale: 'en_US', accepted: null, effective: { versionId: null, version: null, bundled: true }, status: 'pending' }
    ]);
  });

  it('does not ask again for a document of another locale or the terms', async () => {
    const db = fakeDb([
      ['FROM users', [{ preferred_locale: 'es_CL' }]],
      ['FROM user_text_acceptances', [
        acceptanceRow({ locale: 'en_US' }),
        acceptanceRow({ document_key: 'terms' }),
        acceptanceRow({ document_key: 'privacy' }),
        acceptanceRow({ document_key: 'sign-up-notice' })
      ]],
      ['FROM institution_text_versions', [
        { document_key: 'privacy', locale: 'en_US', id: '1', version: 1, bundled: false },
        { document_key: 'terms', locale: 'es_CL', id: '2', version: 1, bundled: false }
      ]]
    ]);

    const result = await listUserTextAcceptances(db, 5);

    assert.deepEqual(result.acceptances.map((item) => [item.documentKey, item.locale, item.status]), [
      ['privacy', 'es_CL', 'current'],
      ['privacy', 'en_US', 'outdated'],
      ['sign-up-notice', 'es_CL', 'current'],
      ['terms', 'es_CL', 'outdated']
    ]);
  });

  it('refuses an invalid id and an unknown account', async () => {
    await assert.rejects(listUserTextAcceptances(fakeDb([]), 0), { code: TEXT_ACCEPTANCE_ERRORS.invalidUserId });
    await assert.rejects(
      listUserTextAcceptances(fakeDb([['FROM users', []]]), 404),
      { code: TEXT_ACCEPTANCE_ERRORS.userNotFound }
    );
  });
});

describe('acceptance figures for the texts pages (#1250)', () => {
  it('counts the accounts a publication asks to accept, by locale', async () => {
    const db = fakeDb([['FROM users', [{ accounts: 58 }]]]);

    assert.equal(await countAccountsAskedToAccept(db, { documentKey: 'privacy', locale: 'es_CL' }), 58);
    assert.match(db.calls[0].sql, /active = true AND email_confirmed = true/);
    assert.ok(db.calls[0].sql.includes(ACCOUNT_LOCALE_SQL));
    assert.deepEqual(db.calls[0].params, ['es_CL']);
  });

  it('asks nobody for the terms of use or the cookie notice', async () => {
    const db = fakeDb([]);
    assert.equal(await countAccountsAskedToAccept(db, { documentKey: 'terms', locale: 'es_CL' }), null);
    assert.equal(await countAccountsAskedToAccept(db, { documentKey: 'cookie-notice', locale: 'en_US' }), null);
    assert.equal(db.calls.length, 0);
  });

  it('refuses an unknown document or locale', async () => {
    await assert.rejects(
      countAccountsAskedToAccept(fakeDb([]), { documentKey: 'cookies', locale: 'es_CL' }),
      { code: TEXT_ACCEPTANCE_ERRORS.invalidDocument }
    );
    await assert.rejects(
      getVersionAcceptanceFigures(fakeDb([]), { documentKey: 'privacy', locale: 'es_ES' }),
      { code: TEXT_ACCEPTANCE_ERRORS.invalidDocument }
    );
  });

  it('counts who accepted each version, newest first, and the bundled text before any version', async () => {
    const db = fakeDb([
      ['FROM institution_text_versions', [
        { id: '30', version: 3, bundled: false },
        { id: '20', version: 2, bundled: false },
        { id: '10', version: 1, bundled: false }
      ]],
      ['FROM user_text_acceptances', [
        { text_version_id: '30', accepted_by: 41, accepted_by_accounts_asked: 41 },
        { text_version_id: '20', accepted_by: 12, accepted_by_accounts_asked: 10 },
        { text_version_id: null, accepted_by: 3, accepted_by_accounts_asked: 2 }
      ]],
      ['count(*)::int AS accounts', [{ accounts: 58 }]]
    ]);

    const figures = await getVersionAcceptanceFigures(db, { documentKey: 'privacy', locale: 'es_CL' });

    assert.deepEqual(figures, {
      askedAtSignIn: true,
      accountsAsked: 58,
      versions: [
        { versionId: 30, version: 3, bundled: false, effective: true, acceptedBy: 41, acceptedByAccountsAsked: 41 },
        { versionId: 20, version: 2, bundled: false, effective: false, acceptedBy: 12, acceptedByAccountsAsked: 10 },
        { versionId: 10, version: 1, bundled: false, effective: false, acceptedBy: 0, acceptedByAccountsAsked: 0 }
      ],
      bundledWithoutVersion: { acceptedBy: 3, acceptedByAccountsAsked: 2 }
    });
    assert.deepEqual(db.calls[0].params, [1, 'privacy', 'es_CL']);
    assert.deepEqual(db.calls[1].params, ['privacy', 'es_CL']);
    assert.match(db.calls[1].sql, /u\.preferred_locale/);
  });

  it('gives the terms their counts without the accounts asked', async () => {
    const db = fakeDb([
      ['FROM institution_text_versions', []],
      ['FROM user_text_acceptances', [{ text_version_id: null, accepted_by: 7, accepted_by_accounts_asked: 7 }]]
    ]);

    const figures = await getVersionAcceptanceFigures(db, { documentKey: 'terms', locale: 'en_US' });

    assert.deepEqual(figures, {
      askedAtSignIn: false,
      accountsAsked: null,
      versions: [],
      bundledWithoutVersion: { acceptedBy: 7, acceptedByAccountsAsked: 7 }
    });
  });
});
