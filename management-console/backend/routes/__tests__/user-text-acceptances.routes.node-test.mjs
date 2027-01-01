import assert from 'node:assert/strict';
import express from 'express';
import { describe, it } from 'node:test';

import { createUserTextAcceptancesRouter } from '../user-text-acceptances.routes.js';
import { TEXT_ACCEPTANCE_ERRORS, TextAcceptanceError } from '../../services/text-acceptance.service.js';

// GET path on a server listening on a free port, answering { status, body }.
async function get(app, path) {
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${path}`);
    return { status: response.status, body: await response.json() };
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

function createApp(listUserTextAcceptancesService, session = { uid: 7, role: 'S' }) {
  const app = express();
  app.use((req, res, next) => {
    req.session = session;
    next();
  });
  app.use(createUserTextAcceptancesRouter({
    requireManagementRoleMiddleware: (req, res, next) => (
      req.session.role === 'S' ? next() : res.status(403).json({ error: 'Forbidden' })
    ),
    listUserTextAcceptancesService
  }));
  // eslint-disable-next-line no-unused-vars -- Express needs the four parameters of an error handler.
  app.use((err, req, res, next) => res.status(500).json({ error: 'Internal server error' }));
  return app;
}

describe('GET /mng/api/users/:id/text-acceptances (#1250)', () => {
  it('answers the account\'s acceptances', async () => {
    const calls = [];
    const body = { locale: 'es_CL', acceptances: [] };
    const res = await get(createApp(async (userId) => {
      calls.push(userId);
      return body;
    }), '/mng/api/users/22/text-acceptances');

    assert.equal(res.status, 200);
    assert.deepEqual(res.body, body);
    assert.deepEqual(calls, [22]);
  });

  it('refuses another role', async () => {
    const res = await get(createApp(async () => ({}), { uid: 7, role: 'P' }), '/mng/api/users/22/text-acceptances');
    assert.equal(res.status, 403);
  });

  for (const [code, status] of [[TEXT_ACCEPTANCE_ERRORS.invalidUserId, 400], [TEXT_ACCEPTANCE_ERRORS.userNotFound, 404]]) {
    it(`answers ${status} for ${code}`, async () => {
      const res = await get(createApp(async () => {
        throw new TextAcceptanceError(code);
      }), '/mng/api/users/abc/text-acceptances');
      assert.equal(res.status, status);
      assert.deepEqual(res.body, { error: code });
    });
  }

  it('answers 500 for a database error', async () => {
    const res = await get(createApp(async () => {
      throw new Error('connection lost');
    }), '/mng/api/users/22/text-acceptances');
    assert.equal(res.status, 500);
  });
});
