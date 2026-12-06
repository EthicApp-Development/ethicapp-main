import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import {
  DOCUMENTS_ACCEPTED_AT_SIGN_IN,
  DOCUMENTS_ACCEPTED_AT_SIGN_UP,
  acceptsEffectiveVersion,
  isEffectiveText,
  readShownText,
  readSignUpTexts
} from './text-acceptance-rules.js';

const HASH_A = 'a'.repeat(64);
const HASH_B = 'b'.repeat(64);

const shown = (overrides = {}) => ({
  document_key: 'privacy',
  locale: 'es_CL',
  version_id: 12,
  source: 'installation',
  ...overrides
});

describe('text acceptance rules (#1250)', () => {
  test('asks at sign-in for the privacy policy and the sign-up notice, and records the terms at sign-up only', () => {
    assert.deepEqual(DOCUMENTS_ACCEPTED_AT_SIGN_IN, ['privacy', 'sign-up-notice']);
    assert.deepEqual(DOCUMENTS_ACCEPTED_AT_SIGN_UP, ['privacy', 'terms', 'sign-up-notice']);
  });

  test('reads the text a client showed', () => {
    assert.deepEqual(readShownText(shown()), {
      documentKey: 'privacy', locale: 'es_CL', versionId: 12, source: 'installation', bundledSha256: null
    });
    assert.deepEqual(readShownText(shown({ version_id: null, source: 'bundled', bundled_sha256: HASH_A })), {
      documentKey: 'privacy', locale: 'es_CL', versionId: null, source: 'bundled', bundledSha256: HASH_A
    });
    // A return to the bundled text has its own row.
    assert.deepEqual(readShownText(shown({ version_id: 13, source: 'bundled', bundled_sha256: HASH_A })), {
      documentKey: 'privacy', locale: 'es_CL', versionId: 13, source: 'bundled', bundledSha256: HASH_A
    });
  });

  for (const [label, value] of [
    ['nothing', undefined],
    ['an array', []],
    ['an unknown document', shown({ document_key: 'cookies' })],
    ['an unknown locale', shown({ locale: 'es_ES' })],
    ['the fallback status of the frontend', shown({ source: 'fallback', version_id: null })],
    ['a version id as a string', shown({ version_id: '12' })],
    ['a version id of zero', shown({ version_id: 0 })],
    ['a missing version id', shown({ version_id: undefined })],
    ['an installation text without its version', shown({ version_id: null })],
    ['the bundled text without the hash of its file', shown({ version_id: null, source: 'bundled' })],
    ['the bundled text with a malformed hash', shown({ version_id: null, source: 'bundled', bundled_sha256: 'ABC' })],
    ['an installation text with a hash', shown({ bundled_sha256: HASH_A })]
  ]) {
    test(`refuses ${label}`, () => {
      assert.equal(readShownText(value), null);
    });
  }

  const signUpTexts = (locale = 'en_US') => [
    shown({ document_key: 'sign-up-notice', locale, version_id: 4 }),
    shown({ document_key: 'privacy', locale, version_id: null, source: 'bundled', bundled_sha256: HASH_A }),
    shown({ document_key: 'terms', locale, version_id: null, source: 'bundled', bundled_sha256: HASH_B })
  ];

  test('reads the three texts of a sign-up in a fixed order', () => {
    assert.deepEqual(
      readSignUpTexts(signUpTexts(), 'en_US').map((text) => text.documentKey),
      ['privacy', 'terms', 'sign-up-notice']
    );
  });

  test('refuses a sign-up whose texts are missing, repeated, malformed or in another locale', () => {
    assert.equal(readSignUpTexts(undefined, 'en_US'), null);
    assert.equal(readSignUpTexts(signUpTexts().slice(1), 'en_US'), null);
    assert.equal(readSignUpTexts([...signUpTexts().slice(1), signUpTexts()[1]], 'en_US'), null);
    assert.equal(readSignUpTexts([...signUpTexts().slice(1), { document_key: 'sign-up-notice' }], 'en_US'), null);
    assert.equal(readSignUpTexts(signUpTexts('es_CL'), 'en_US'), null);
    assert.equal(readSignUpTexts([...signUpTexts(), shown({ document_key: 'cookie-notice', locale: 'en_US' })], 'en_US'), null);
  });

  test('a shown text is the effective one only with the same row, source and bundled file', () => {
    const installation = (id) => ({ id, source: 'installation', bundledSha256: null });
    const bundledText = (id, bundledSha256) => ({ id, source: 'bundled', bundledSha256 });
    const shownInstallation = (versionId) => ({ versionId, source: 'installation', bundledSha256: null });
    const shownBundled = (versionId, bundledSha256) => ({ versionId, source: 'bundled', bundledSha256 });

    assert.equal(isEffectiveText(shownInstallation(12), installation(12)), true);
    assert.equal(isEffectiveText(shownBundled(null, HASH_A), bundledText(null, HASH_A)), true);
    assert.equal(isEffectiveText(shownInstallation(12), installation(13)), false);
    // The return to the bundled text after version 12.
    assert.equal(isEffectiveText(shownInstallation(12), bundledText(13, HASH_A)), false);
    assert.equal(isEffectiveText(shownBundled(null, HASH_A), bundledText(13, HASH_A)), false);
    assert.equal(isEffectiveText(shownInstallation(13), bundledText(13, HASH_A)), false);
    // A release changed the bundled file after the page loaded.
    assert.equal(isEffectiveText(shownBundled(null, HASH_A), bundledText(null, HASH_B)), false);
    assert.equal(isEffectiveText(shownBundled(13, HASH_A), bundledText(13, HASH_B)), false);
  });

  test('an acceptance is current only for the deciding row and, for the bundled text, the same file', () => {
    const installation = (id) => ({ id, source: 'installation', bundledSha256: null });
    const bundledText = (id, bundledSha256) => ({ id, source: 'bundled', bundledSha256 });

    assert.equal(acceptsEffectiveVersion({ textVersionId: 12, bundledSha256: null }, installation(12)), true);
    assert.equal(acceptsEffectiveVersion({ textVersionId: null, bundledSha256: HASH_A }, bundledText(null, HASH_A)), true);
    assert.equal(acceptsEffectiveVersion({ textVersionId: 12, bundledSha256: null }, installation(13)), false);
    // An acceptance of the bundled text before any publication is outdated
    // by the first publication, and by a later return to the bundled text.
    assert.equal(acceptsEffectiveVersion({ textVersionId: null, bundledSha256: HASH_A }, installation(1)), false);
    assert.equal(acceptsEffectiveVersion({ textVersionId: null, bundledSha256: HASH_A }, bundledText(2, HASH_A)), false);
    // A release that changes the bundled file asks again, before any
    // publication and after a return to the bundled text.
    assert.equal(acceptsEffectiveVersion({ textVersionId: null, bundledSha256: HASH_A }, bundledText(null, HASH_B)), false);
    assert.equal(acceptsEffectiveVersion({ textVersionId: 2, bundledSha256: HASH_A }, bundledText(2, HASH_B)), false);
    assert.equal(acceptsEffectiveVersion({ textVersionId: 2, bundledSha256: HASH_A }, bundledText(2, HASH_A)), true);
    // The installation's text in force is unaffected by the bundled file.
    assert.equal(acceptsEffectiveVersion({ textVersionId: 12, bundledSha256: null }, installation(12)), true);
  });
});
