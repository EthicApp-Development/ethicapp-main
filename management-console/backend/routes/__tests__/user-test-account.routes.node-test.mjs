import assert from 'node:assert/strict';
import express from 'express';
import { describe, it } from 'node:test';

import { createUserTestAccountRouter } from '../user-test-account.routes.js';
import { recordAdminAuditEventBestEffort } from '../../services/admin-audit.service.js';
import { createSensitiveActionVerifier } from '../../services/sensitive-action.service.js';
import { testAccountError } from '../../services/test-account.service.js';

async function withServer(app, callback) {
  const server = app.listen(0, '127.0.0.1');

  await new Promise((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });

  try {
    return await callback(`http://127.0.0.1:${server.address().port}`);
  } finally {
    await new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    });
  }
}

function createTestApp(router, session = { uid: 7, role: 'S' }) {
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => {
    req.session = session;
    next();
  });
  app.use(router);
  app.use((err, req, res, next) => {
    if (res.headersSent) {
      return next(err);
    }
    return res.status(500).json({ error: 'Internal server error' });
  });
  return app;
}

function requireRoleS(req, res, next) {
  return req.session.role === 'S' ? next() : res.status(403).json({ error: 'Forbidden' });
}

// The step-up refusal's audit row goes through the real helper, which
// validates the action, the outcome and the reason code, into a fake
// executor.
function createRouter({ setTestAccount, passkeys = [] } = {}) {
  const calls = { password: [], passkey: [], setTestAccount: [], auditParams: [] };
  const executor = {
    async query(text, params) {
      calls.auditParams.push(params);
      return { rows: [{ id: calls.auditParams.length, occurred_at: new Date() }] };
    }
  };
  const router = createUserTestAccountRouter({
    requireManagementRoleMiddleware: requireRoleS,
    verifySensitiveAction: createSensitiveActionVerifier({
      verifyRecaptchaTokenService: async () => true,
      listAdminPasskeysService: async () => ({ passkeys }),
      verifyAdminPasswordService: async (payload) => {
        calls.password.push(payload);
        return payload.password === 'admin-secret';
      },
      verifyAdminPasskeyService: async (payload) => {
        calls.passkey.push(payload);
        return true;
      }
    }),
    setTestAccountService: async (payload) => {
      calls.setTestAccount.push(payload);
      return setTestAccount ? setTestAccount(payload) : { id: payload.userId, isTestAccount: payload.isTestAccount };
    },
    recordAuditEvent: (event) => recordAdminAuditEventBestEffort(executor, event, { error: () => {} })
  });
  return { calls, router };
}

function put(baseUrl, path, body) {
  return fetch(`${baseUrl}${path}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
}

const STEP_UP = Object.freeze({ admin_password: 'admin-secret', recaptcha_token: 'token' });

describe('PUT /mng/api/users/:id/test-account (#1335)', () => {
  for (const isTestAccount of [true, false]) {
    it(`sets the mark to ${isTestAccount} after the step-up, as the signed-in administrator`, async () => {
      const { calls, router } = createRouter();

      await withServer(createTestApp(router), async (baseUrl) => {
        const response = await put(baseUrl, '/mng/api/users/22/test-account', {
          ...STEP_UP,
          is_test_account: isTestAccount
        });

        assert.equal(response.status, 200);
        assert.deepEqual(await response.json(), { id: 22, isTestAccount });
      });

      assert.equal(calls.password.length, 1);
      assert.deepEqual(calls.setTestAccount, [{ adminUserId: 7, userId: 22, isTestAccount }]);
      // The service records the success in its own transaction.
      assert.equal(calls.auditParams.length, 0);
    });
  }

  it('accepts a passkey confirmation', async () => {
    const { calls, router } = createRouter({ passkeys: [{ id: 1 }] });

    await withServer(createTestApp(router), async (baseUrl) => {
      const response = await put(baseUrl, '/mng/api/users/22/test-account', {
        passkey_assertion: { id: 'assertion' },
        is_test_account: true
      });
      assert.equal(response.status, 200);
    });

    assert.equal(calls.passkey.length, 1);
    assert.equal(calls.password.length, 0);
    assert.equal(calls.setTestAccount.length, 1);
  });

  it('refuses a wrong step-up without changing the account, and audits it', async () => {
    const { calls, router } = createRouter();

    await withServer(createTestApp(router), async (baseUrl) => {
      const response = await put(baseUrl, '/mng/api/users/22/test-account', {
        ...STEP_UP,
        admin_password: 'wrong',
        is_test_account: true
      });

      assert.equal(response.status, 401);
      assert.deepEqual(await response.json(), { error: 'Invalid administrator password' });
    });

    assert.equal(calls.setTestAccount.length, 0);
    assert.deepEqual(calls.auditParams, [[7, 'account.test_mark', 22, 'refused', 'STEP_UP_REFUSED', null]]);
  });

  it('requires the passkey of an administrator who has one, and audits the refusal of an unmark', async () => {
    const { calls, router } = createRouter({ passkeys: [{ id: 1 }] });

    await withServer(createTestApp(router), async (baseUrl) => {
      const response = await put(baseUrl, '/mng/api/users/22/test-account', { ...STEP_UP, is_test_account: false });

      assert.equal(response.status, 401);
      assert.deepEqual(await response.json(), { error: 'PASSKEY_REQUIRED' });
    });

    assert.equal(calls.setTestAccount.length, 0);
    assert.deepEqual(calls.auditParams, [[7, 'account.test_unmark', 22, 'refused', 'STEP_UP_REFUSED', null]]);
  });

  it('refuses a non-administrator session before anything else', async () => {
    const { calls, router } = createRouter();

    await withServer(createTestApp(router, { uid: 9, role: 'P' }), async (baseUrl) => {
      const response = await put(baseUrl, '/mng/api/users/22/test-account', { ...STEP_UP, is_test_account: true });
      assert.equal(response.status, 403);
    });

    assert.equal(calls.password.length, 0);
    assert.equal(calls.setTestAccount.length, 0);
    assert.equal(calls.auditParams.length, 0);
  });

  for (const [label, path, body, code] of [
    ['an invalid user id', '/mng/api/users/abc/test-account', { is_test_account: true }, 'INVALID_USER_ID'],
    ['a missing value', '/mng/api/users/22/test-account', {}, 'INVALID_TEST_ACCOUNT_VALUE'],
    ['a string value', '/mng/api/users/22/test-account', { is_test_account: 'true' }, 'INVALID_TEST_ACCOUNT_VALUE'],
    ['a numeric value', '/mng/api/users/22/test-account', { is_test_account: 1 }, 'INVALID_TEST_ACCOUNT_VALUE']
  ]) {
    it(`refuses ${label} before the step-up`, async () => {
      const { calls, router } = createRouter();

      await withServer(createTestApp(router), async (baseUrl) => {
        const response = await put(baseUrl, path, { ...STEP_UP, ...body });

        assert.equal(response.status, 400);
        assert.deepEqual(await response.json(), { error: code });
      });

      assert.equal(calls.password.length, 0);
      assert.equal(calls.setTestAccount.length, 0);
    });
  }

  for (const [code, status] of [
    ['USER_NOT_FOUND', 404],
    ['ACCOUNT_ANONYMIZED', 409],
    ['TEST_ACCOUNT_ROLE_NOT_ALLOWED', 409]
  ]) {
    it(`answers ${status} ${code} for a refusal of the service`, async () => {
      const { router } = createRouter({
        setTestAccount: async () => {
          throw testAccountError(code);
        }
      });

      await withServer(createTestApp(router), async (baseUrl) => {
        const response = await put(baseUrl, '/mng/api/users/22/test-account', { ...STEP_UP, is_test_account: true });

        assert.equal(response.status, status);
        assert.deepEqual(await response.json(), { error: code });
      });
    });
  }

  it('passes unexpected failures to the error handler', async () => {
    const { router } = createRouter({
      setTestAccount: async () => {
        throw new Error('connection terminated');
      }
    });

    await withServer(createTestApp(router), async (baseUrl) => {
      const response = await put(baseUrl, '/mng/api/users/22/test-account', { ...STEP_UP, is_test_account: true });

      assert.equal(response.status, 500);
      assert.deepEqual(await response.json(), { error: 'Internal server error' });
    });
  });
});
