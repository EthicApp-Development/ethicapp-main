// The console's reads of the acceptance record. Who is up to date is V50's
// text_acceptance_is_current(), which the integration tests cover case by
// case; here the database answers it from a fixed set.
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
// What auth-backend reports as the shipped bundled file.
const shipping = (revision = 2) => ({ currentBundledIdentity: async () => ({ revision, sha256: HASH }) });
const unreachable = { currentBundledIdentity: async () => { throw new Error('AUTH_BACKEND_BUNDLED_TEXT_502'); } };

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
    bundled_revision: 1,
    bundled_sha256: HASH,
    accepted_at: new Date('2026-12-06T11:02:00Z'),
    context: 'sign_up',
    ...overrides
  };
}

// text_acceptance_is_current() answers true for the listed documents.
const currentFor = (documents) => (params) => [{ current: documents.includes(params[1]) }];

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
  it('lists each document with the database rule\'s status, as on the user page', async () => {
    const db = fakeDb([
      ['text_acceptance_is_current', currentFor(['sign-up-notice', 'terms'])],
      ['FROM users', [{ preferred_locale: 'es_CL' }]],
      ['FROM user_text_acceptances', [
        acceptanceRow({ document_key: 'terms' }),
        acceptanceRow({
          document_key: 'privacy',
          text_version_id: '2',
          version: 2,
          bundled: false,
          bundled_revision: null,
          bundled_sha256: null,
          accepted_at: new Date('2026-12-10T08:14:00Z'),
          context: 'sign_in'
        }),
        acceptanceRow({ document_key: 'sign-up-notice', text_version_id: '4', version: 1, bundled: false, bundled_revision: null, bundled_sha256: null })
      ]],
      ['FROM institution_text_versions', [
        { document_key: 'privacy', locale: 'es_CL', id: '3', version: 3, bundled: false, requires_acceptance: true },
        { document_key: 'sign-up-notice', locale: 'es_CL', id: '4', version: 1, bundled: false, requires_acceptance: true }
      ]]
    ]);

    const result = await listUserTextAcceptances(db, 22, shipping());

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
        bundledRevision: null,
        bundledSha256: null,
        acceptedAt: '2026-12-10T08:14:00.000Z',
        context: 'sign_in'
      },
      effective: { versionId: 3, version: 3, bundled: false, requiresAcceptance: true, bundledRevision: null },
      status: 'pending'
    });
    // The bundled terms: the shipped revision is passed to the rule.
    assert.deepEqual(result.acceptances[2].effective, { versionId: null, version: null, bundled: true, requiresAcceptance: true, bundledRevision: 2 });
    const termsCall = db.calls.find((call) => call.sql.includes('text_acceptance_is_current') && call.params[1] === 'terms');
    assert.deepEqual(termsCall.params, [22, 'terms', 'es_CL', 2]);
  });

  it('lists the documents asked at sign-in as pending for an account that accepted nothing', async () => {
    const db = fakeDb([
      ['FROM users', [{ preferred_locale: 'en' }]],
      ['FROM user_text_acceptances', []],
      ['FROM institution_text_versions', [
        { document_key: 'privacy', locale: 'en_US', id: '9', version: 2, bundled: true, requires_acceptance: false }
      ]]
    ]);

    const result = await listUserTextAcceptances(db, 5, shipping());

    assert.deepEqual(result.acceptances, [
      { documentKey: 'privacy', locale: 'en_US', accepted: null, effective: { versionId: 9, version: 2, bundled: true, requiresAcceptance: false, bundledRevision: 2 }, status: 'pending' },
      { documentKey: 'sign-up-notice', locale: 'en_US', accepted: null, effective: { versionId: null, version: null, bundled: true, requiresAcceptance: true, bundledRevision: 2 }, status: 'pending' }
    ]);
    assert.equal(db.calls.some((call) => call.sql.includes('text_acceptance_is_current')), false);
  });

  it('does not ask again for a document of another locale or the terms', async () => {
    const db = fakeDb([
      ['text_acceptance_is_current', currentFor(['privacy', 'sign-up-notice'])],
      ['FROM users', [{ preferred_locale: 'es_CL' }]],
      ['FROM user_text_acceptances', [
        acceptanceRow({ locale: 'en_US' }),
        acceptanceRow({ document_key: 'terms' }),
        acceptanceRow({ document_key: 'privacy' }),
        acceptanceRow({ document_key: 'sign-up-notice' })
      ]],
      ['FROM institution_text_versions', []]
    ]);

    const result = await listUserTextAcceptances(db, 5, shipping());

    // privacy en_US: the fake answers by document, so make en_US behind.
    assert.deepEqual(result.acceptances.map((item) => [item.documentKey, item.locale]), [
      ['privacy', 'es_CL'],
      ['privacy', 'en_US'],
      ['sign-up-notice', 'es_CL'],
      ['terms', 'es_CL']
    ]);
    assert.equal(result.acceptances.find((item) => item.documentKey === 'terms').status, 'outdated');
  });

  it('says the status is unknown while the bundled text applies and auth-backend cannot name its revision', async () => {
    const db = fakeDb([
      ['text_acceptance_is_current', currentFor(['privacy', 'sign-up-notice', 'terms'])],
      ['FROM users', [{ preferred_locale: 'es_CL' }]],
      ['FROM user_text_acceptances', [
        acceptanceRow({ document_key: 'privacy', text_version_id: '8', version: 1, bundled: false, bundled_revision: null, bundled_sha256: null }),
        acceptanceRow({ document_key: 'sign-up-notice' })
      ]],
      ['FROM institution_text_versions', [
        { document_key: 'privacy', locale: 'es_CL', id: '8', version: 1, bundled: false, requires_acceptance: true }
      ]]
    ]);

    const result = await listUserTextAcceptances(db, 5, unreachable);

    // The installation's text in force needs no revision.
    assert.deepEqual(result.acceptances.map((item) => [item.documentKey, item.status]), [
      ['privacy', 'current'],
      ['sign-up-notice', 'unknown']
    ]);
  });

  it('refuses an invalid id and an unknown account', async () => {
    await assert.rejects(listUserTextAcceptances(fakeDb([]), 0, shipping()), { code: TEXT_ACCEPTANCE_ERRORS.invalidUserId });
    await assert.rejects(
      listUserTextAcceptances(fakeDb([['FROM users', []]]), 404, shipping()),
      { code: TEXT_ACCEPTANCE_ERRORS.userNotFound }
    );
  });
});

describe('acceptance figures for the texts pages (#1250)', () => {
  it('counts the accounts a marked publication asks to accept, by locale', async () => {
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
      getVersionAcceptanceFigures(fakeDb([]), { documentKey: 'privacy', locale: 'es_ES' }, shipping()),
      { code: TEXT_ACCEPTANCE_ERRORS.invalidDocument }
    );
  });

  it('counts the accounts up to date, and who accepted each version', async () => {
    let asked = 0;
    const db = fakeDb([
      ['FROM institution_text_versions', [
        { id: '30', version: 3, bundled: false, requires_acceptance: false },
        { id: '20', version: 2, bundled: false, requires_acceptance: true },
        { id: '10', version: 1, bundled: false, requires_acceptance: true }
      ]],
      ['FROM user_text_acceptances', [
        { text_version_id: '30', accepted_by: 2 },
        { text_version_id: '20', accepted_by: 12 },
        { text_version_id: null, accepted_by: 3 }
      ]],
      ['up_to_date', [{ up_to_date: 41 }]],
      ['count(*)::int AS accounts', [{ accounts: 58 }]]
    ]);

    const figures = await getVersionAcceptanceFigures(db, { documentKey: 'privacy', locale: 'es_CL' }, {
      currentBundledIdentity: async () => {
        asked += 1;
        return { revision: 2, sha256: HASH };
      }
    });

    // The installation's text is in force: no bundled revision is needed.
    assert.equal(asked, 0);
    assert.deepEqual(figures, {
      askedAtSignIn: true,
      accountsAsked: 58,
      upToDate: 41,
      versions: [
        { versionId: 30, version: 3, bundled: false, requiresAcceptance: false, effective: true, acceptedBy: 2 },
        { versionId: 20, version: 2, bundled: false, requiresAcceptance: true, effective: false, acceptedBy: 12 },
        { versionId: 10, version: 1, bundled: false, requiresAcceptance: true, effective: false, acceptedBy: 0 }
      ],
      bundledWithoutVersion: { acceptedBy: 3 }
    });
    const upToDateCall = db.calls.find((call) => call.sql.includes('up_to_date'));
    assert.match(upToDateCall.sql, /text_acceptance_is_current\(id, \$1, \$2, \$3\)/);
    assert.deepEqual(upToDateCall.params, ['privacy', 'es_CL', 1]);
  });

  it('passes the shipped revision while the bundled text applies, and leaves the count out when it is unknown', async () => {
    const answers = () => [
      ['FROM institution_text_versions', [{ id: '40', version: 2, bundled: true, requires_acceptance: true }]],
      ['FROM user_text_acceptances', [{ text_version_id: '40', accepted_by: 9 }]],
      ['up_to_date', [{ up_to_date: 7 }]],
      ['count(*)::int AS accounts', [{ accounts: 58 }]]
    ];

    const db = fakeDb(answers());
    const figures = await getVersionAcceptanceFigures(db, { documentKey: 'sign-up-notice', locale: 'en_US' }, shipping(3));
    assert.equal(figures.upToDate, 7);
    assert.deepEqual(db.calls.find((call) => call.sql.includes('up_to_date')).params, ['sign-up-notice', 'en_US', 3]);

    const unknown = await getVersionAcceptanceFigures(fakeDb(answers()), { documentKey: 'sign-up-notice', locale: 'en_US' }, unreachable);
    assert.equal(unknown.upToDate, null);
    assert.equal(unknown.versions[0].acceptedBy, 9);
  });

  it('gives the terms their counts without accounts asked or up to date', async () => {
    const db = fakeDb([
      ['FROM institution_text_versions', []],
      ['FROM user_text_acceptances', [{ text_version_id: null, accepted_by: 7 }]]
    ]);

    const figures = await getVersionAcceptanceFigures(db, { documentKey: 'terms', locale: 'en_US' }, shipping());

    assert.deepEqual(figures, {
      askedAtSignIn: false,
      accountsAsked: null,
      upToDate: null,
      versions: [],
      bundledWithoutVersion: { acceptedBy: 7 }
    });
  });
});
