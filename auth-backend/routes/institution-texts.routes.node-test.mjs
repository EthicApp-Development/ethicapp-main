import { after, describe, test, mock, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { readFileSync } from 'node:fs';
import express from 'express';

import { closeTestServer, requestTo, startTestServer } from '../test-support/http-test-server.mjs';

// The hash of a bundled file, which the endpoint names while the bundled
// text applies (#1250).
function bundledHash(directory, locale) {
  const file = new URL(`../frontend/src/content/${directory}/${locale}.md`, import.meta.url);
  return crypto.createHash('sha256').update(readFileSync(file)).digest('hex');
}

const dbMock = { query: mock.fn() };

mock.module('../config/database.js', { defaultExport: dbMock });

const { default: institutionTextsRoutes } = await import('./institution-texts.routes.js');

const app = express();
app.use('/', institutionTextsRoutes);
// eslint-disable-next-line no-unused-vars -- Express needs the four parameters of an error handler.
app.use((err, req, res, next) => {
  res.status(500).json({ error: err.message });
});

// One server for the file (#1456), closed even when a test fails or times out.
const server = await startTestServer(app);
after(() => closeTestServer(server));

const PUBLISHED_AT = new Date('2026-12-05T10:30:00.000Z');

function mockRows(rows) {
  dbMock.query.mock.mockImplementation(() => Promise.resolve({ rowCount: rows.length, rows }));
}

describe('GET /texts/:documentKey/:locale', () => {
  beforeEach(() => {
    dbMock.query.mock.resetCalls();
    dbMock.query.mock.restore();
  });

  test('says the bundled text applies when the document and locale have no row', async () => {
    mockRows([]);

    const res = await requestTo(server).get('/texts/privacy/es_CL');

    assert.equal(res.status, 200);
    assert.deepEqual(res.body, {
      documentKey: 'privacy',
      locale: 'es_CL',
      source: 'bundled',
      content: null,
      id: null,
      version: null,
      publishedAt: null,
      bundledRevision: 1,
      bundledSha256: bundledHash('legal/privacy', 'es_CL')
    });
  });

  test('returns the current version of the installation text with its identity', async () => {
    mockRows([{ id: '17', version: 3, content: '## Aviso\n\nTexto.', published_at: PUBLISHED_AT }]);

    const res = await requestTo(server).get('/texts/sign-up-notice/en_US');

    assert.equal(res.status, 200);
    assert.deepEqual(res.body, {
      documentKey: 'sign-up-notice',
      locale: 'en_US',
      source: 'installation',
      content: '## Aviso\n\nTexto.',
      id: 17,
      version: 3,
      publishedAt: '2026-12-05T10:30:00.000Z',
      bundledRevision: null,
      bundledSha256: null
    });
  });

  test('says the bundled text applies after a return to it, and names that row', async () => {
    mockRows([{ id: '18', version: 4, content: null, published_at: PUBLISHED_AT }]);

    const res = await requestTo(server).get('/texts/terms/es_CL');

    assert.equal(res.status, 200);
    assert.deepEqual(res.body, {
      documentKey: 'terms',
      locale: 'es_CL',
      source: 'bundled',
      content: null,
      id: 18,
      version: 4,
      publishedAt: '2026-12-05T10:30:00.000Z',
      bundledRevision: 1,
      bundledSha256: bundledHash('legal/terms', 'es_CL')
    });
  });

  test('reads the highest version of institution 1 for the document and locale, and nothing about the publisher', async () => {
    mockRows([]);

    await requestTo(server).get('/texts/cookie-notice/en_US');

    assert.equal(dbMock.query.mock.calls.length, 1);
    const [sql, params] = dbMock.query.mock.calls[0].arguments;
    assert.match(sql, /FROM institution_text_versions/);
    assert.match(sql, /ORDER BY version DESC\s+LIMIT 1/);
    assert.doesNotMatch(sql, /published_by|change_reason/);
    assert.deepEqual(params, [1, 'cookie-notice', 'en_US']);
  });

  test('is cacheable only with revalidation, and answers 304 when the text has not changed', async () => {
    mockRows([{ id: '17', version: 3, content: 'Texto.', published_at: PUBLISHED_AT }]);

    const first = await requestTo(server).get('/texts/privacy/es_CL');
    assert.equal(first.status, 200);
    assert.equal(first.headers['cache-control'], 'no-cache');
    assert.ok(first.headers.etag);

    const unchanged = await requestTo(server)
      .get('/texts/privacy/es_CL')
      .set('If-None-Match', first.headers.etag);
    assert.equal(unchanged.status, 304);

    mockRows([{ id: '19', version: 4, content: 'Texto nuevo.', published_at: PUBLISHED_AT }]);
    const changed = await requestTo(server)
      .get('/texts/privacy/es_CL')
      .set('If-None-Match', first.headers.etag);
    assert.equal(changed.status, 200);
    assert.notEqual(changed.headers.etag, first.headers.etag);
    assert.equal(changed.body.version, 4);
  });

  for (const path of [
    '/texts/imprint/es_CL',
    '/texts/privacy/es_ES',
    '/texts/privacy/es',
    '/texts/PRIVACY/es_CL',
    '/texts/privacy/ES_CL',
    '/texts/__proto__/es_CL',
    '/texts/privacy'
  ]) {
    test(`answers 404 without reading the database for ${path}`, async () => {
      mockRows([]);

      const res = await requestTo(server).get(path).set('Accept-Language', 'es-CL');

      assert.equal(res.status, 404);
      assert.equal(dbMock.query.mock.calls.length, 0);
    });
  }

  test('localizes the 404 message', async () => {
    const res = await requestTo(server).get('/texts/imprint/es_CL').set('Accept-Language', 'es-CL');

    assert.equal(res.body.error, 'No existe ese documento o idioma');
  });

  test('passes a database failure on, so the frontend shows the bundled text', async () => {
    dbMock.query.mock.mockImplementation(() => Promise.reject(new Error('relation does not exist')));

    const res = await requestTo(server).get('/texts/privacy/es_CL');

    assert.equal(res.status, 500);
  });

  test('names the bundled file this release ships, whatever text applies (#1250)', async () => {
    const manifest = JSON.parse(readFileSync(new URL('../frontend/src/content/acceptance-revisions.json', import.meta.url), 'utf8'));

    const res = await requestTo(server).get('/texts/sign-up-notice/en_US/bundled');

    assert.equal(res.status, 200);
    assert.deepEqual(res.body, {
      documentKey: 'sign-up-notice',
      locale: 'en_US',
      revision: manifest['sign-up-notice'].en_US.revision,
      sha256: bundledHash('notices/sign-up', 'en_US')
    });
    assert.equal(dbMock.query.mock.calls.length, 0);
    assert.equal((await requestTo(server).get('/texts/cookies/en_US/bundled')).status, 404);
  });
});
