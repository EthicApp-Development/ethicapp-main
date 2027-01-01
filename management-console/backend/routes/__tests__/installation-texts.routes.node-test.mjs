import assert from 'node:assert/strict';
import express from 'express';
import { describe, it } from 'node:test';

import { csrfProtection } from '../../middleware/csrfProtection.js';
import { InstallationTextError } from '../../services/installation-texts.service.js';
import { createSensitiveActionVerifier } from '../../services/sensitive-action.service.js';
import { createInstallationTextsRouter } from '../installation-texts.routes.js';

const CSRF_TOKEN = 'test-csrf-token';
const VALID_PASSWORD = 'admin-secret';
const VALID_RECAPTCHA = 'valid-recaptcha';
const VALID_PASSKEY_ID = 'valid-passkey';
const BASE = '/mng/api/installation-texts';

const PASSWORD_CONFIRMATION = Object.freeze({ admin_password: VALID_PASSWORD, recaptcha_token: VALID_RECAPTCHA });
const PASSKEY_CONFIRMATION = Object.freeze({ passkey_assertion: { id: VALID_PASSKEY_ID, response: {} } });

async function withServer(app, callback) {
  const server = app.listen(0, '127.0.0.1');

  await new Promise((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });

  const { port } = server.address();

  try {
    return await callback(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    });
  }
}

function createFakeStore({ writeError = null } = {}) {
  const calls = { listDocuments: 0, getDocument: [], publishVersion: [], resetToBundled: [] };
  const document = (target) => ({ ...target, source: 'installation', currentVersion: 4, versions: [] });

  return {
    calls,
    store: {
      listDocuments: async () => {
        calls.listDocuments += 1;
        return [{ documentKey: 'privacy', locale: 'es_CL', source: 'bundled', version: null, publishedAt: null, publishedBy: null }];
      },
      getDocument: async (target) => {
        calls.getDocument.push(target);
        return document(target);
      },
      publishVersion: async (input) => {
        calls.publishVersion.push(input);
        if (writeError) {
          throw writeError;
        }
        return { version: input.expectedVersion + 1, document: document(input) };
      },
      resetToBundled: async (input) => {
        calls.resetToBundled.push(input);
        if (writeError) {
          throw writeError;
        }
        return { version: input.expectedVersion + 1, document: document(input) };
      }
    }
  };
}

// Real verifier over fake auth-backend and reCAPTCHA services.
function createFakeVerifier({ passkeys = [], failListing = false } = {}) {
  const calls = { recaptcha: [], password: [], passkey: [] };

  const verifySensitiveAction = createSensitiveActionVerifier({
    listAdminPasskeysService: async () => {
      if (failListing) {
        throw new Error('auth-backend unreachable');
      }
      return { passkeys };
    },
    verifyRecaptchaTokenService: async ({ token }) => {
      calls.recaptcha.push(token);
      return token === VALID_RECAPTCHA;
    },
    verifyAdminPasswordService: async ({ password }) => {
      calls.password.push(password);
      return password === VALID_PASSWORD;
    },
    verifyAdminPasskeyService: async ({ assertion }) => {
      calls.passkey.push(assertion.id);
      if (assertion.id !== VALID_PASSKEY_ID) {
        throw Object.assign(new Error('PASSKEY_AUTHENTICATION_FAILED'), { status: 401 });
      }
      return true;
    }
  });

  return { calls, verifySensitiveAction };
}

// The acceptance figures of #1250, as services/text-acceptance.service.js
// returns them.
const FIGURES = Object.freeze({
  askedAtSignIn: true,
  accountsAsked: 58,
  upToDate: 41,
  versions: [{ versionId: 30, version: 3, bundled: false, requiresAcceptance: true, effective: true, acceptedBy: 41 }],
  bundledWithoutVersion: { acceptedBy: 0 }
});

function createTestApp({
  session = { uid: 7, role: 'S' },
  passkeys = [],
  failListing = false,
  writeError = null,
  figuresError = null,
  identityError = null
} = {}) {
  const fake = createFakeStore({ writeError });
  fake.calls.acceptanceFigures = [];
  const verifier = createFakeVerifier({ passkeys, failListing });
  const audits = [];
  const app = express();

  app.use(express.json({ limit: '2mb' }));
  app.use((req, res, next) => {
    req.session = session ? { ...session, csrfToken: CSRF_TOKEN } : {};
    next();
  });
  app.use('/mng/api', csrfProtection);
  app.use(createInstallationTextsRouter({
    store: fake.store,
    verifySensitiveAction: verifier.verifySensitiveAction,
    recordAuditEvent: async (event) => {
      audits.push(event);
      return { id: audits.length };
    },
    bundledTextIdentity: async () => {
      if (identityError) {
        throw identityError;
      }
      return { revision: 3, sha256: 'a'.repeat(64) };
    },
    acceptanceFigures: async (target) => {
      fake.calls.acceptanceFigures.push(target);
      if (figuresError) {
        throw figuresError;
      }
      return FIGURES;
    }
  }));
  app.use((err, req, res, next) => {
    if (res.headersSent) {
      return next(err);
    }
    return res.status(500).json({ error: 'Internal server error' });
  });

  return { app, calls: fake.calls, stepUpCalls: verifier.calls, audits };
}

function jsonRequest(method, body, { csrf = true } = {}) {
  return {
    method,
    redirect: 'manual',
    headers: {
      'Content-Type': 'application/json',
      ...(csrf ? { 'X-CSRF-Token': CSRF_TOKEN } : {})
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) })
  };
}

const PUBLISH_BODY = Object.freeze({
  content: '## Datos\n\nTexto.',
  changeReason: 'Contacto',
  expectedVersion: 3,
  ...PASSWORD_CONFIRMATION
});

const ENDPOINTS = [
  ['GET', '', undefined],
  ['GET', '/privacy/es_CL', undefined],
  ['GET', '/privacy/es_CL/acceptances', undefined],
  ['POST', '/privacy/es_CL/versions', PUBLISH_BODY],
  ['POST', '/privacy/es_CL/reset', { expectedVersion: 3, ...PASSWORD_CONFIRMATION }]
];

describe('management-console installation texts routes', () => {
  describe('acceptance choice and bundled revision (#1250)', () => {
    it('passes a minor change on to the store', async () => {
      const { app, calls } = createTestApp();

      await withServer(app, async (baseUrl) => {
        const response = await fetch(
          `${baseUrl}${BASE}/privacy/es_CL/versions`,
          jsonRequest('POST', { ...PUBLISH_BODY, requiresAcceptance: false })
        );
        assert.equal(response.status, 201);
        const invalid = await fetch(
          `${baseUrl}${BASE}/privacy/es_CL/versions`,
          jsonRequest('POST', { ...PUBLISH_BODY, requiresAcceptance: 'no' })
        );
        assert.equal(invalid.status, 400);
        assert.equal((await invalid.json()).error, 'INVALID_REQUIRES_ACCEPTANCE');
      });

      assert.deepEqual(calls.publishVersion.map((call) => call.requiresAcceptance), [false]);
    });

    it('writes no return to the bundled text while auth-backend cannot name the bundled revision', async () => {
      const { app, calls } = createTestApp({ identityError: new Error('AUTH_BACKEND_BUNDLED_TEXT_502') });

      await withServer(app, async (baseUrl) => {
        const response = await fetch(
          `${baseUrl}${BASE}/privacy/es_CL/reset`,
          jsonRequest('POST', { expectedVersion: 2, requiresAcceptance: false, ...PASSWORD_CONFIRMATION })
        );
        assert.equal(response.status, 503);
        assert.equal((await response.json()).error, 'BUNDLED_REVISION_UNAVAILABLE');
      });

      assert.deepEqual(calls.resetToBundled, []);
    });
  });

  describe('acceptance figures (#1250)', () => {
    it('answers the figures of a document and locale', async () => {
      const { app, calls } = createTestApp();

      await withServer(app, async (baseUrl) => {
        const response = await fetch(`${baseUrl}${BASE}/sign-up-notice/en_US/acceptances`);
        assert.equal(response.status, 200);
        assert.deepEqual(await response.json(), FIGURES);
      });

      assert.deepEqual(calls.acceptanceFigures, [{ documentKey: 'sign-up-notice', locale: 'en_US' }]);
    });

    it('refuses an unknown document without reading figures', async () => {
      const { app, calls } = createTestApp();

      await withServer(app, async (baseUrl) => {
        const response = await fetch(`${baseUrl}${BASE}/cookies/es_CL/acceptances`);
        assert.equal(response.status, 404);
        assert.equal((await response.json()).error, 'UNKNOWN_DOCUMENT');
      });

      assert.equal(calls.acceptanceFigures.length, 0);
    });

    it('answers 500 when the figures cannot be read', async () => {
      const { app } = createTestApp({ figuresError: new Error('connection lost') });

      await withServer(app, async (baseUrl) => {
        const response = await fetch(`${baseUrl}${BASE}/privacy/es_CL/acceptances`);
        assert.equal(response.status, 500);
      });
    });
  });

  describe('authorization', () => {
    for (const role of ['P', 'A', '']) {
      it(`rejects role "${role}" on every endpoint without touching data`, async () => {
        const { app, calls, stepUpCalls, audits } = createTestApp({ session: { uid: 9, role } });

        await withServer(app, async (baseUrl) => {
          for (const [method, path, body] of ENDPOINTS) {
            const response = await fetch(`${baseUrl}${BASE}${path}`, jsonRequest(method, body));
            assert.equal(response.status, 403, `${method} ${path}`);
          }
        });

        assert.equal(calls.listDocuments + calls.getDocument.length + calls.acceptanceFigures.length, 0);
        assert.equal(calls.publishVersion.length + calls.resetToBundled.length, 0);
        assert.equal(stepUpCalls.password.length, 0);
        assert.equal(audits.length, 0);
      });
    }

    it('redirects unauthenticated reads to login and refuses unauthenticated writes', async () => {
      const { app, calls } = createTestApp({ session: null });

      await withServer(app, async (baseUrl) => {
        for (const [method, path, body] of ENDPOINTS) {
          const response = await fetch(`${baseUrl}${BASE}${path}`, jsonRequest(method, body));
          if (method === 'GET') {
            assert.equal(response.status, 302, `${method} ${path}`);
            assert.equal(response.headers.get('location'), '/auth/login');
          } else {
            // Without a session there is no CSRF token to match.
            assert.equal(response.status, 403, `${method} ${path}`);
          }
        }
      });

      assert.equal(calls.publishVersion.length + calls.resetToBundled.length, 0);
    });

    it('requires a CSRF token on every write', async () => {
      const { app, calls } = createTestApp();

      await withServer(app, async (baseUrl) => {
        for (const [method, path, body] of ENDPOINTS.filter(([method]) => method === 'POST')) {
          const response = await fetch(`${baseUrl}${BASE}${path}`, jsonRequest(method, body, { csrf: false }));
          assert.equal(response.status, 403, path);
        }
      });

      assert.equal(calls.publishVersion.length + calls.resetToBundled.length, 0);
    });
  });

  describe('reading', () => {
    it('lists the documents', async () => {
      const { app } = createTestApp();

      await withServer(app, async (baseUrl) => {
        const response = await fetch(`${baseUrl}${BASE}`);
        assert.equal(response.status, 200);
        const body = await response.json();
        assert.equal(body.documents[0].documentKey, 'privacy');
      });
    });

    it('reads one document and answers 404 for an unknown document or locale', async () => {
      const { app, calls } = createTestApp();

      await withServer(app, async (baseUrl) => {
        const response = await fetch(`${baseUrl}${BASE}/sign-up-notice/en_US`);
        assert.equal(response.status, 200);
        assert.equal((await response.json()).documentKey, 'sign-up-notice');

        for (const path of ['/imprint/es_CL', '/privacy/es_ES', '/Privacy/es_CL', '/privacy/es-CL']) {
          const refused = await fetch(`${baseUrl}${BASE}${path}`);
          assert.equal(refused.status, 404, path);
          assert.deepEqual(await refused.json(), { error: 'UNKNOWN_DOCUMENT' });
        }
      });

      assert.deepEqual(calls.getDocument, [{ documentKey: 'sign-up-notice', locale: 'en_US' }]);
    });
  });

  describe('publishing', () => {
    it('publishes after the password confirmation, with the session as the author', async () => {
      const { app, calls, stepUpCalls, audits } = createTestApp();

      await withServer(app, async (baseUrl) => {
        const response = await fetch(`${baseUrl}${BASE}/privacy/es_CL/versions`, jsonRequest('POST', PUBLISH_BODY));
        assert.equal(response.status, 201);
        const body = await response.json();
        assert.equal(body.version, 4);
        assert.equal(body.document.documentKey, 'privacy');
      });

      assert.deepEqual(calls.publishVersion, [{
        documentKey: 'privacy',
        locale: 'es_CL',
        content: '## Datos\n\nTexto.',
        changeReason: 'Contacto',
        expectedVersion: 3,
        requiresAcceptance: true,
        adminUserId: 7
      }]);
      assert.deepEqual(stepUpCalls.password, [VALID_PASSWORD]);
      // The store records a confirmed attempt itself.
      assert.deepEqual(audits, []);
    });

    it('publishes with a passkey when the administrator has one', async () => {
      const { app, calls } = createTestApp({ passkeys: [{ id: 'k1' }] });

      await withServer(app, async (baseUrl) => {
        const withPassword = await fetch(`${baseUrl}${BASE}/privacy/es_CL/versions`, jsonRequest('POST', PUBLISH_BODY));
        assert.equal(withPassword.status, 401);
        assert.deepEqual(await withPassword.json(), { error: 'PASSKEY_REQUIRED' });

        const rest = { ...PUBLISH_BODY };
        delete rest.admin_password;
        delete rest.recaptcha_token;
        const withPasskey = await fetch(
          `${baseUrl}${BASE}/privacy/es_CL/versions`,
          jsonRequest('POST', { ...rest, ...PASSKEY_CONFIRMATION })
        );
        assert.equal(withPasskey.status, 201);
      });

      assert.equal(calls.publishVersion.length, 1);
    });

    it('refuses a wrong password, publishes nothing and records the refusal without the text', async () => {
      const { app, calls, audits } = createTestApp();

      await withServer(app, async (baseUrl) => {
        const response = await fetch(
          `${baseUrl}${BASE}/terms/en_US/versions`,
          jsonRequest('POST', { ...PUBLISH_BODY, admin_password: 'wrong' })
        );
        assert.equal(response.status, 401);
        assert.deepEqual(await response.json(), { error: 'Invalid administrator password' });
      });

      assert.equal(calls.publishVersion.length, 0);
      assert.deepEqual(audits, [{
        adminUserId: 7,
        action: 'institution_text.publish',
        outcome: 'refused',
        reasonCode: 'STEP_UP_REFUSED',
        textTarget: { documentKey: 'terms', locale: 'en_US', version: 4 }
      }]);
    });

    it('checks the input before asking for the confirmation', async () => {
      const { app, calls, stepUpCalls, audits } = createTestApp();
      const cases = [
        [{ ...PUBLISH_BODY, content: '   ' }, 'EMPTY_CONTENT'],
        [{ ...PUBLISH_BODY, content: 'x'.repeat(20001) }, 'CONTENT_TOO_LONG'],
        [{ ...PUBLISH_BODY, changeReason: 'r'.repeat(201) }, 'CHANGE_REASON_TOO_LONG'],
        [{ ...PUBLISH_BODY, expectedVersion: undefined }, 'INVALID_EXPECTED_VERSION']
      ];

      await withServer(app, async (baseUrl) => {
        for (const [body, code] of cases) {
          const response = await fetch(`${baseUrl}${BASE}/privacy/es_CL/versions`, jsonRequest('POST', body));
          assert.equal(response.status, 400, code);
          assert.deepEqual(await response.json(), { error: code });
        }
        const unknown = await fetch(`${baseUrl}${BASE}/imprint/es_CL/versions`, jsonRequest('POST', PUBLISH_BODY));
        assert.equal(unknown.status, 404);
      });

      assert.equal(calls.publishVersion.length, 0);
      assert.equal(stepUpCalls.password.length + stepUpCalls.recaptcha.length, 0);
      assert.deepEqual(audits, []);
    });

    it('answers 409 when another administrator published first', async () => {
      const { app } = createTestApp({
        writeError: new InstallationTextError('VERSION_CONFLICT', 409, { currentVersion: 5 })
      });

      await withServer(app, async (baseUrl) => {
        const response = await fetch(`${baseUrl}${BASE}/privacy/es_CL/versions`, jsonRequest('POST', PUBLISH_BODY));
        assert.equal(response.status, 409);
        assert.deepEqual(await response.json(), { error: 'VERSION_CONFLICT', currentVersion: 5 });
      });
    });

    it('records a failed step-up check as failed', async () => {
      const { app, calls, audits } = createTestApp({ failListing: true });

      await withServer(app, async (baseUrl) => {
        const response = await fetch(`${baseUrl}${BASE}/privacy/es_CL/versions`, jsonRequest('POST', PUBLISH_BODY));
        assert.equal(response.status, 500);
      });

      assert.equal(calls.publishVersion.length, 0);
      assert.deepEqual(audits.map((event) => [event.outcome, event.reasonCode]), [['failed', 'UNEXPECTED_ERROR']]);
    });

    it('does not record again when the store fails after the confirmation', async () => {
      const { app, audits } = createTestApp({ writeError: new Error('connection lost') });

      await withServer(app, async (baseUrl) => {
        const response = await fetch(`${baseUrl}${BASE}/privacy/es_CL/versions`, jsonRequest('POST', PUBLISH_BODY));
        assert.equal(response.status, 500);
      });

      assert.deepEqual(audits, []);
    });
  });

  describe('returning to the bundled text', () => {
    it('returns after the confirmation', async () => {
      const { app, calls } = createTestApp();

      await withServer(app, async (baseUrl) => {
        const response = await fetch(
          `${baseUrl}${BASE}/sign-up-notice/es_CL/reset`,
          jsonRequest('POST', { expectedVersion: 2, ...PASSWORD_CONFIRMATION })
        );
        assert.equal(response.status, 201);
        assert.equal((await response.json()).version, 3);
      });

      // The bundled revision auth-backend ships is recorded with the return (#1250).
      assert.deepEqual(calls.resetToBundled, [{
        documentKey: 'sign-up-notice', locale: 'es_CL', expectedVersion: 2, requiresAcceptance: true, adminUserId: 7, bundledRevision: 3
      }]);
    });

    it('requires the confirmation and records its refusal', async () => {
      const { app, calls, audits } = createTestApp();

      await withServer(app, async (baseUrl) => {
        const response = await fetch(`${baseUrl}${BASE}/privacy/en_US/reset`, jsonRequest('POST', { expectedVersion: 2 }));
        assert.equal(response.status, 400);
        assert.deepEqual(await response.json(), { error: 'Invalid recaptcha token' });
      });

      assert.equal(calls.resetToBundled.length, 0);
      assert.deepEqual(audits, [{
        adminUserId: 7,
        action: 'institution_text.reset',
        outcome: 'refused',
        reasonCode: 'STEP_UP_REFUSED',
        textTarget: { documentKey: 'privacy', locale: 'en_US', version: 3 }
      }]);
    });

    it('answers 409 when the bundled text already applies', async () => {
      const { app } = createTestApp({ writeError: new InstallationTextError('ALREADY_BUNDLED', 409) });

      await withServer(app, async (baseUrl) => {
        const response = await fetch(
          `${baseUrl}${BASE}/privacy/es_CL/reset`,
          jsonRequest('POST', { expectedVersion: 0, ...PASSWORD_CONFIRMATION })
        );
        assert.equal(response.status, 409);
        assert.deepEqual(await response.json(), { error: 'ALREADY_BUNDLED' });
      });
    });
  });
});
