import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { resolveEffectiveText } from './effectiveText.js';

const HASH = 'a'.repeat(64);
const BUNDLED = '## Bundled\n\nBy **{{institutionName}}**, see the [Terms](/terms).';

function bundledLoader() {
  const calls = [];
  const loadBundled = async (documentKey, locale) => {
    calls.push([documentKey, locale]);
    return BUNDLED;
  };
  return { calls, loadBundled };
}

function response(overrides = {}) {
  return {
    documentKey: 'privacy',
    locale: 'es_CL',
    source: 'bundled',
    content: null,
    id: null,
    version: null,
    publishedAt: null,
    bundledRevision: 1,
    bundledSha256: HASH,
    ...overrides
  };
}

async function resolve(fetchText, { documentKey = 'privacy', locale = 'es_CL' } = {}) {
  const { calls, loadBundled } = bundledLoader();
  const text = await resolveEffectiveText({ documentKey, locale, fetchText, loadBundled });
  return { text, bundledCalls: calls };
}

describe('resolveEffectiveText', () => {
  test('shows the installation text, as written, with its version identity', async () => {
    const fetched = [];
    const { text, bundledCalls } = await resolve(async (documentKey, locale) => {
      fetched.push([documentKey, locale]);
      return response({
        source: 'installation',
        content: 'Texto de {{institutionName}}.',
        id: 17,
        version: 3,
        publishedAt: '2026-12-05T10:30:00.000Z'
      });
    });

    assert.deepEqual(fetched, [['privacy', 'es_CL']]);
    assert.deepEqual(text, {
      status: 'installation',
      markdown: 'Texto de {{institutionName}}.',
      bundled: false,
      id: 17,
      version: 3,
      publishedAt: '2026-12-05T10:30:00.000Z',
      bundledRevision: null,
      bundledSha256: null
    });
    assert.deepEqual(bundledCalls, []);
  });

  test('shows the bundled file when the installation has no text', async () => {
    const { text, bundledCalls } = await resolve(async () => response());

    assert.deepEqual(text, {
      status: 'bundled',
      markdown: BUNDLED,
      bundled: true,
      id: null,
      version: null,
      publishedAt: null,
      bundledRevision: 1,
      bundledSha256: HASH
    });
    assert.deepEqual(bundledCalls, [['privacy', 'es_CL']]);
  });

  test('shows the bundled file after a return to it, and keeps the identity of that row', async () => {
    const { text } = await resolve(async () => response({ id: 18, version: 4, publishedAt: '2026-12-06T08:00:00.000Z' }));

    assert.deepEqual(text, {
      status: 'bundled',
      markdown: BUNDLED,
      bundled: true,
      id: 18,
      version: 4,
      publishedAt: '2026-12-06T08:00:00.000Z',
      bundledRevision: 1,
      bundledSha256: HASH
    });
  });

  for (const [name, fetchText] of [
    ['the request fails', async () => { throw new Error('Network Error'); }],
    ['the request times out', async () => { throw Object.assign(new Error('timeout'), { code: 'ECONNABORTED' }); }],
    ['the answer is empty', async () => ''],
    ['the answer is HTML from a proxy', async () => '<html><body>Bad gateway</body></html>'],
    ['the answer is for another document', async () => response({ documentKey: 'terms', source: 'installation', content: 'x', id: 1, version: 1 })],
    ['the answer is for another locale', async () => response({ locale: 'en_US', source: 'installation', content: 'x', id: 1, version: 1 })],
    ['the answer has an unknown source', async () => response({ source: 'other', content: 'x', id: 1, version: 1 })],
    ['the installation text is not a string', async () => response({ source: 'installation', content: { html: '<b>x</b>' }, id: 1, version: 1 })],
    ['the installation text is blank', async () => response({ source: 'installation', content: '  \n', id: 1, version: 1 })],
    ['the installation text has no identity', async () => response({ source: 'installation', content: 'x' })],
    ['the identity is malformed', async () => response({ source: 'installation', content: 'x', id: '17', version: 3 })],
    ['the identity is incomplete', async () => response({ id: 18, version: null })],
    ['a bundled answer carries content', async () => response({ content: 'x' })]
  ]) {
    test(`shows the bundled file, without a version, when ${name}`, async () => {
      const { text, bundledCalls } = await resolve(fetchText);

      assert.deepEqual(text, {
        status: 'fallback',
        markdown: BUNDLED,
        bundled: true,
        id: null,
        version: null,
        publishedAt: null,
        bundledRevision: null,
        bundledSha256: null
      });
      assert.deepEqual(bundledCalls, [['privacy', 'es_CL']]);
    });
  }

  test('asks for and loads the document and locale it is given', async () => {
    const fetched = [];
    const { bundledCalls } = await resolve(async (documentKey, locale) => {
      fetched.push([documentKey, locale]);
      return response({ documentKey, locale });
    }, { documentKey: 'sign-up-notice', locale: 'en_US' });

    assert.deepEqual(fetched, [['sign-up-notice', 'en_US']]);
    assert.deepEqual(bundledCalls, [['sign-up-notice', 'en_US']]);
  });

  test('keeps the bundled status but no hash when the answer names a malformed one (#1250)', async () => {
    const { text } = await resolve(async () => response({ bundledSha256: 'not-a-hash' }));
    assert.equal(text.status, 'bundled');
    assert.equal(text.bundledSha256, null);
    assert.equal(text.bundledRevision, null);
    const withoutRevision = await resolve(async () => response({ bundledRevision: null }));
    assert.equal(withoutRevision.text.bundledSha256, null);
  });
});
