import assert from 'node:assert/strict';
import { afterEach, describe, it, mock } from 'node:test';

import { fetchBundledTextIdentityFromAuthBackend } from '../authBackend.service.js';

const HASH = 'd'.repeat(64);

function answer(status, body) {
  return mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' }
  }));
}

describe('fetchBundledTextIdentityFromAuthBackend (#1250)', () => {
  afterEach(() => {
    mock.restoreAll();
  });

  it('reads the shipped bundled revision and hash from auth-backend', async () => {
    const fetchMock = answer(200, { documentKey: 'sign-up-notice', locale: 'es_CL', revision: 3, sha256: HASH });

    assert.deepEqual(await fetchBundledTextIdentityFromAuthBackend('sign-up-notice', 'es_CL'), { revision: 3, sha256: HASH });
    assert.match(String(fetchMock.mock.calls[0].arguments[0]), /\/api\/auth\/texts\/sign-up-notice\/es_CL\/bundled$/);
  });

  it('rejects an error answer or a malformed one, never guessing', async () => {
    answer(502, { error: 'Bad gateway' });
    await assert.rejects(fetchBundledTextIdentityFromAuthBackend('privacy', 'en_US'), /AUTH_BACKEND_BUNDLED_TEXT_502/);
    mock.restoreAll();
    answer(200, { revision: 0, sha256: HASH });
    await assert.rejects(fetchBundledTextIdentityFromAuthBackend('privacy', 'en_US'), /MALFORMED/);
    mock.restoreAll();
    answer(200, { revision: 1, sha256: 'short' });
    await assert.rejects(fetchBundledTextIdentityFromAuthBackend('privacy', 'en_US'), /MALFORMED/);
  });
});
