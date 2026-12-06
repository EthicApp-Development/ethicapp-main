import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import {
  acceptanceText,
  acceptanceVariant,
  shownText,
  signUpAcceptedTexts,
  signUpTextsStatus
} from './textAcceptance.js';

const installation = { status: 'installation', id: 31, version: 3, markdown: 'Mine', bundled: false };
const bundled = { status: 'bundled', id: null, version: null, markdown: 'Bundled', bundled: true };
const returned = { status: 'bundled', id: 32, version: 4, markdown: 'Bundled', bundled: true };
const fallback = { status: 'fallback', id: null, version: null, markdown: 'Bundled', bundled: true };
const loading = { status: 'loading', id: null, version: null, markdown: '', bundled: false };

describe('shownText (#1250)', () => {
  test('names the row that decided the text, and its source', () => {
    assert.deepEqual(shownText('privacy', 'es_CL', installation), {
      document_key: 'privacy', locale: 'es_CL', version_id: 31, source: 'installation'
    });
    assert.deepEqual(shownText('privacy', 'es_CL', bundled), {
      document_key: 'privacy', locale: 'es_CL', version_id: null, source: 'bundled'
    });
    assert.deepEqual(shownText('privacy', 'es_CL', returned), {
      document_key: 'privacy', locale: 'es_CL', version_id: 32, source: 'bundled'
    });
  });

  test('never claims a version it does not know', () => {
    assert.equal(shownText('privacy', 'es_CL', fallback), null);
    assert.equal(shownText('privacy', 'es_CL', loading), null);
    assert.equal(shownText('privacy', 'es_CL', undefined), null);
  });
});

describe('sign-up texts (#1250)', () => {
  test('the form can be sent once every text is known', () => {
    assert.equal(signUpTextsStatus([installation, bundled, returned]), 'ready');
    assert.equal(signUpTextsStatus([installation, loading, bundled]), 'loading');
    assert.equal(signUpTextsStatus([installation, fallback, loading]), 'unavailable');
  });

  test('sends the three texts in the account\'s locale', () => {
    assert.deepEqual(signUpAcceptedTexts('en_US', {
      privacy: installation,
      terms: bundled,
      'sign-up-notice': returned
    }), [
      { document_key: 'privacy', locale: 'en_US', version_id: 31, source: 'installation' },
      { document_key: 'terms', locale: 'en_US', version_id: null, source: 'bundled' },
      { document_key: 'sign-up-notice', locale: 'en_US', version_id: 32, source: 'bundled' }
    ]);
  });

  test('sends nothing while any text is unknown', () => {
    assert.equal(signUpAcceptedTexts('en_US', { privacy: installation, terms: fallback, 'sign-up-notice': bundled }), null);
    assert.equal(signUpAcceptedTexts('en_US', { privacy: installation, terms: bundled }), null);
  });
});

describe('the acceptance screen (#1250)', () => {
  test('words a new version, a first sign-in and a first acceptance differently', () => {
    const accepted = { previousAcceptance: { version: 2, bundled: false, acceptedAt: '2026-12-10T08:14:00Z' } };
    const none = { previousAcceptance: null };

    assert.equal(acceptanceVariant(accepted, { firstSignIn: true, createdByAdministrator: true }), 'updated');
    assert.equal(acceptanceVariant(none, { firstSignIn: true, createdByAdministrator: true }), 'firstSignIn');
    assert.equal(acceptanceVariant(none, { firstSignIn: true, createdByAdministrator: false }), 'required');
    assert.equal(acceptanceVariant(none, { firstSignIn: false, createdByAdministrator: false }), 'required');
  });

  test('shows the installation\'s text as sent, and the bundled file once loaded', () => {
    const installationDocument = { source: 'installation', content: 'Mine', id: 31, version: 3, publishedAt: '2026-12-16T10:42:00Z' };
    const bundledDocument = { source: 'bundled', content: null, id: 32, version: 4, publishedAt: '2026-12-17T10:42:00Z' };

    assert.deepEqual(acceptanceText(installationDocument, null), {
      status: 'installation', markdown: 'Mine', bundled: false, id: 31, version: 3, publishedAt: '2026-12-16T10:42:00Z'
    });
    assert.equal(acceptanceText(bundledDocument, null).status, 'loading');
    assert.deepEqual(acceptanceText(bundledDocument, '# Bundled'), {
      status: 'bundled', markdown: '# Bundled', bundled: true, id: 32, version: 4, publishedAt: '2026-12-17T10:42:00Z'
    });
  });
});
