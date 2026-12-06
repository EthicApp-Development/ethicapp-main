import assert from 'node:assert/strict';
import { afterEach, describe, it, mock } from 'node:test';

import { fetchBundledTextHashFromAuthBackend } from '../authBackend.service.js';

const HASH = 'd'.repeat(64);

function answer(status, body) {
  return mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' }
  }));
}

describe('fetchBundledTextHashFromAuthBackend (#1250)', () => {
  afterEach(() => {
    mock.restoreAll();
  });

  it('reads the bundled file hash from auth-backend\'s texts endpoint', async () => {
    const fetchMock = answer(200, { documentKey: 'sign-up-notice', locale: 'es_CL', source: 'bundled', bundledSha256: HASH });

    assert.equal(await fetchBundledTextHashFromAuthBackend('sign-up-notice', 'es_CL'), HASH);
    assert.match(String(fetchMock.mock.calls[0].arguments[0]), /\/api\/auth\/texts\/sign-up-notice\/es_CL$/);
  });

  it('answers null while the installation\'s text applies', async () => {
    answer(200, { source: 'installation', bundledSha256: null });
    assert.equal(await fetchBundledTextHashFromAuthBackend('privacy', 'en_US'), null);
  });

  it('rejects an error answer or a bundled text without a hash, never guessing', async () => {
    answer(502, { error: 'Bad gateway' });
    await assert.rejects(fetchBundledTextHashFromAuthBackend('privacy', 'en_US'), /AUTH_BACKEND_TEXT_502/);
    mock.restoreAll();
    answer(200, { source: 'bundled', bundledSha256: 'short' });
    await assert.rejects(fetchBundledTextHashFromAuthBackend('privacy', 'en_US'), /WITHOUT_HASH/);
  });
});
