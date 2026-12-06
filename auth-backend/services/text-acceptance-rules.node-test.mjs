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
      documentKey: 'privacy', locale: 'es_CL', versionId: 12, source: 'installation'
    });
    assert.deepEqual(readShownText(shown({ version_id: null, source: 'bundled' })), {
      documentKey: 'privacy', locale: 'es_CL', versionId: null, source: 'bundled'
    });
    // A return to the bundled text has its own row.
    assert.deepEqual(readShownText(shown({ version_id: 13, source: 'bundled' })), {
      documentKey: 'privacy', locale: 'es_CL', versionId: 13, source: 'bundled'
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
    ['an installation text without its version', shown({ version_id: null })]
  ]) {
    test(`refuses ${label}`, () => {
      assert.equal(readShownText(value), null);
    });
  }

  const signUpTexts = (locale = 'en_US') => [
    shown({ document_key: 'sign-up-notice', locale, version_id: 4 }),
    shown({ document_key: 'privacy', locale, version_id: null, source: 'bundled' }),
    shown({ document_key: 'terms', locale, version_id: null, source: 'bundled' })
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

  test('a shown text is the effective one only with the same row and source', () => {
    assert.equal(isEffectiveText({ versionId: 12, source: 'installation' }, { id: 12, source: 'installation' }), true);
    assert.equal(isEffectiveText({ versionId: null, source: 'bundled' }, { id: null, source: 'bundled' }), true);
    assert.equal(isEffectiveText({ versionId: 12, source: 'installation' }, { id: 13, source: 'installation' }), false);
    // The return to the bundled text after version 12.
    assert.equal(isEffectiveText({ versionId: 12, source: 'installation' }, { id: 13, source: 'bundled' }), false);
    assert.equal(isEffectiveText({ versionId: null, source: 'bundled' }, { id: 13, source: 'bundled' }), false);
    assert.equal(isEffectiveText({ versionId: 13, source: 'installation' }, { id: 13, source: 'bundled' }), false);
  });

  test('an acceptance is current only for the deciding row', () => {
    assert.equal(acceptsEffectiveVersion({ textVersionId: 12 }, { id: 12 }), true);
    assert.equal(acceptsEffectiveVersion({ textVersionId: null }, { id: null }), true);
    assert.equal(acceptsEffectiveVersion({ textVersionId: 12 }, { id: 13 }), false);
    // An acceptance of the bundled text before any publication is outdated
    // by the first publication, and by a later return to the bundled text.
    assert.equal(acceptsEffectiveVersion({ textVersionId: null }, { id: 1 }), false);
    assert.equal(acceptsEffectiveVersion({ textVersionId: null }, { id: 2 }), false);
  });
});
