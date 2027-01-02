// The sign-in gate of the legal texts (#1250), end to end on the server:
// real express-session, passport, CSRF protection, session policy, the
// login, logout and acceptance routes and the session check behind NGINX's
// auth_request, with the users table and the acceptance record in memory.
//
// What it guards: no session that passes the session check exists for an
// account until it has accepted the effective version of every document it
// must accept, whatever the frontend does.

import assert from 'node:assert/strict';
import { after, beforeEach, describe, mock, test } from 'node:test';
import bcrypt from 'bcrypt';
import express from 'express';
import session from 'express-session';
import passport from 'passport';

import { agentTo, closeTestServer, startTestServer } from '../test-support/http-test-server.mjs';

const PASSWORD = 'password123';
const PASSWORD_HASH = await bcrypt.hash(PASSWORD, 1);

// --- In-memory users table -------------------------------------------------

const users = new Map();

function addUser(id, overrides = {}) {
  users.set(id, {
    id,
    mail: `user${id}@example.com`,
    role: 'A',
    auth_provider: 'local',
    active: true,
    email_confirmed: true,
    password_bcrypt: PASSWORD_HASH,
    session_version: 1,
    preferred_locale: 'es_CL',
    last_login_at: new Date('2026-12-01T10:00:00Z'),
    ...overrides
  });
  return users.get(id);
}

const fakeDb = {
  async query(sql, params = []) {
    if (sql.includes('FROM users') && sql.includes('lower(mail) = lower($1)')) {
      const user = [...users.values()].find((candidate) => (
        candidate.active && candidate.email_confirmed && candidate.mail === String(params[0]).toLowerCase()
      ));
      return { rowCount: user ? 1 : 0, rows: user ? [{ ...user }] : [] };
    }

    if (sql.includes('FROM users') && sql.includes('WHERE id = $1')) {
      const user = users.get(Number(params[0]));
      return { rowCount: user ? 1 : 0, rows: user ? [{ ...user }] : [] };
    }

    if (sql.includes('SET last_login_at = NOW()')) {
      users.get(Number(params[0])).last_login_at = new Date();
      return { rowCount: 1, rows: [] };
    }

    throw new Error(`Unexpected statement: ${sql}`);
  }
};

// --- In-memory texts and acceptances ---------------------------------------

// The deciding row of each document asked for at sign-in (null: no row).
const effectiveIds = new Map();
// Rows that return to the bundled text.
const returnIds = new Set();
// The bundled files this "release" ships: their acceptance revision and
// hash. The fake's rule mirrors V50's for these cases: an acceptance of the
// bundled text is current while its revision is not below the shipped one.
let shippedRevision = 1;
let shippedHash = 'a'.repeat(64);
let acceptances = [];
let pendingTextsFailure = null;

class TextChangedError extends Error {}

function effectiveText(documentKey, locale) {
  const id = effectiveIds.get(documentKey) ?? null;
  const bundled = id === null || returnIds.has(id);
  return {
    documentKey,
    locale,
    source: bundled ? 'bundled' : 'installation',
    content: bundled ? null : `Text ${id}`,
    id,
    version: id,
    publishedAt: id === null ? null : '2026-12-16T10:00:00.000Z',
    bundledRevision: bundled ? shippedRevision : null,
    bundledSha256: bundled ? shippedHash : null,
    changeReason: null,
    previousAcceptance: null
  };
}

const textAcceptance = {
  async findPendingTexts(db, { userId, locale }) {
    if (pendingTextsFailure) {
      throw pendingTextsFailure;
    }
    return ['privacy', 'sign-up-notice']
      .map((documentKey) => effectiveText(documentKey, locale))
      .filter((text) => !acceptances.some((row) => (
        row.userId === userId && row.documentKey === text.documentKey
        && row.locale === locale && row.versionId === text.id
        && (text.source !== 'bundled' || row.bundledRevision >= shippedRevision)
      )));
  },
  async acceptShownText(db, { userId, shown, context }) {
    const effective = effectiveText(shown.documentKey, shown.locale);
    if (effective.id !== shown.versionId || effective.source !== shown.source
      || (effective.source === 'bundled'
        && (effective.bundledSha256 !== shown.bundledSha256 || effective.bundledRevision !== shown.bundledRevision))) {
      throw new TextChangedError('changed');
    }
    acceptances.push({
      userId,
      documentKey: shown.documentKey,
      locale: shown.locale,
      versionId: shown.versionId,
      bundledRevision: effective.bundledRevision,
      bundledSha256: effective.bundledSha256,
      context
    });
    return { id: acceptances.length };
  },
  async wasCreatedByAdministrator(db, userId) {
    return userId === 40;
  },
  TextChangedError
};

mock.module('../config/database.js', { defaultExport: fakeDb });
mock.module('../services/text-acceptance.js', { namedExports: textAcceptance });
mock.module('../services/recaptcha.service.js', { defaultExport: { verifyRecaptchaToken: async () => true } });
mock.module('../services/mail.service.js', { defaultExport: {} });
mock.module('../services/password-reset.service.js', { defaultExport: {} });

const { default: authRoutes } = await import('./auth.routes.js');
const { createTextAcceptanceRouter } = await import('./text-acceptance.routes.js');
const { default: sessionCheckRoutes } = await import('./session-check.routes.js');
const { csrfProtection } = await import('../middleware/csrfProtection.js');
const { createSessionPolicyMiddleware } = await import('../middleware/sessionPolicy.js');
const { TEXT_ACCEPTANCE_STEP_TTL_MS } = await import('../services/sign-in-session.js');

// --- The application, as app.js assembles it ------------------------------

const authenticator = new passport.Passport();
authenticator.serializeUser((user, done) => done(null, user.id));
authenticator.deserializeUser((id, done) => {
  const user = users.get(id);
  if (!user || !user.active || !user.email_confirmed) {
    return done(null, false);
  }
  return done(null, {
    id: user.id,
    role: user.role,
    email: user.mail,
    isActive: true,
    sessionVersion: user.session_version
  });
});

const app = express();
app.use(express.json());
app.use(session({
  store: new session.MemoryStore(),
  secret: 'sign-in-gate-test',
  resave: false,
  saveUninitialized: false
}));
app.use(authenticator.initialize());
app.use(authenticator.session());
app.use(createSessionPolicyMiddleware());
app.use('/api/auth', csrfProtection);
app.use('/api/auth', authRoutes);
app.use('/api/auth', createTextAcceptanceRouter({
  db: fakeDb,
  findPendingTexts: textAcceptance.findPendingTexts,
  acceptShownText: textAcceptance.acceptShownText,
  wasCreatedByAdministrator: textAcceptance.wasCreatedByAdministrator,
  logger: { error: () => {} }
}));
app.use(sessionCheckRoutes);

// One server for the file (#1456), closed even when a test fails or times out.
const server = await startTestServer(app);
after(() => closeTestServer(server));

// --- Helpers --------------------------------------------------------------

async function browser() {
  const agent = agentTo(server);
  const { body } = await agent.get('/api/auth/csrf-token');
  return {
    agent,
    post: (path, payload = {}) => agent.post(path).set('X-CSRF-Token', body.csrfToken).send(payload),
    get: (path) => agent.get(path)
  };
}

function signIn(client, id) {
  return client.post('/api/auth/login', { username: users.get(id).mail, password: PASSWORD });
}

function accept(client, text) {
  return client.post('/api/auth/text-acceptance', {
    document_key: text.documentKey,
    locale: text.locale,
    version_id: text.id,
    source: text.source,
    bundled_revision: text.bundledRevision,
    bundled_sha256: text.bundledSha256
  });
}

async function sessionCheck(client) {
  return client.get('/auth/session/check');
}

// Every account accepted the bundled texts at sign-up.
function acceptEverythingBundled(id, locale = 'es_CL') {
  for (const documentKey of ['privacy', 'sign-up-notice']) {
    acceptances.push({ userId: id, documentKey, locale, versionId: null, bundledRevision: shippedRevision, bundledSha256: shippedHash, context: 'sign_up' });
  }
}

describe('sign-in gate (#1250)', () => {
  beforeEach(() => {
    users.clear();
    effectiveIds.clear();
    returnIds.clear();
    shippedRevision = 1;
    shippedHash = 'a'.repeat(64);
    acceptances = [];
    pendingTextsFailure = null;
  });

  test('an account with nothing new signs straight in', async () => {
    addUser(1);
    acceptEverythingBundled(1);
    const client = await browser();

    const res = await signIn(client, 1);

    assert.equal(res.status, 200);
    assert.equal(res.body.redirectTo, '/student');
    const check = await sessionCheck(client);
    assert.equal(check.status, 200);
    assert.equal(check.headers['x-user-id'], '1');
  });

  for (const [role, home] of [['A', '/student'], ['P', '/teacher/'], ['S', '/mng']]) {
    test(`role ${role}: after a new version, no session passes the check until every text is accepted`, async () => {
      addUser(2, { role });
      acceptEverythingBundled(2);
      effectiveIds.set('privacy', 11);
      const client = await browser();

      const login = await signIn(client, 2);
      assert.equal(login.status, 200);
      assert.equal(login.body.acceptanceRequired, true);
      assert.equal(login.body.redirectTo, '/auth/accept-texts');
      assert.equal((await sessionCheck(client)).status, 401);
      assert.deepEqual((await client.get('/api/auth/session')).body, { authenticated: false });

      const step = await client.get('/api/auth/text-acceptance');
      assert.equal(step.status, 200);
      assert.deepEqual(step.body.documents.map((text) => [text.documentKey, text.id]), [['privacy', 11]]);
      assert.equal(step.body.firstSignIn, false);

      const accepted = await accept(client, step.body.documents[0]);
      assert.equal(accepted.status, 200);
      assert.deepEqual(accepted.body, { completed: true, redirectTo: home });

      const check = await sessionCheck(client);
      assert.equal(check.status, 200);
      assert.equal(check.headers['x-user-id'], '2');
      assert.equal(check.headers['x-user-role'], role);
      assert.deepEqual(
        acceptances.filter((row) => row.context === 'sign_in').map((row) => [row.userId, row.documentKey, row.versionId]),
        [[2, 'privacy', 11]]
      );
    });
  }

  test('an account without any acceptance (created by an administrator, or before this release) accepts both texts, one at a time', async () => {
    addUser(40, { role: 'P', last_login_at: null });
    const client = await browser();

    assert.equal((await signIn(client, 40)).body.acceptanceRequired, true);

    const step = await client.get('/api/auth/text-acceptance');
    assert.deepEqual(step.body.documents.map((text) => text.documentKey), ['privacy', 'sign-up-notice']);
    assert.equal(step.body.firstSignIn, true);
    assert.equal(step.body.createdByAdministrator, true);

    const first = await accept(client, step.body.documents[0]);
    assert.equal(first.body.completed, false);
    assert.deepEqual(first.body.documents.map((text) => text.documentKey), ['sign-up-notice']);
    assert.equal((await sessionCheck(client)).status, 401);

    const second = await accept(client, first.body.documents[0]);
    assert.deepEqual(second.body, { completed: true, redirectTo: '/teacher/' });
    assert.equal((await sessionCheck(client)).status, 200);
    // The first sign-in is recorded once the session exists.
    assert.notEqual(users.get(40).last_login_at, null);
  });

  test('a return to the bundled text is asked for like a new version', async () => {
    addUser(3);
    acceptances.push({ userId: 3, documentKey: 'privacy', locale: 'es_CL', versionId: 5, context: 'sign_in' });
    acceptances.push({ userId: 3, documentKey: 'sign-up-notice', locale: 'es_CL', versionId: null, bundledRevision: shippedRevision, bundledSha256: shippedHash, context: 'sign_up' });
    // Row 6 returns to the bundled text after version 5.
    effectiveIds.set('privacy', 6);
    returnIds.add(6);
    const client = await browser();

    assert.equal((await signIn(client, 3)).body.acceptanceRequired, true);
    const step = await client.get('/api/auth/text-acceptance');
    assert.deepEqual(
      step.body.documents.map((text) => [text.documentKey, text.id, text.source]),
      [['privacy', 6, 'bundled']]
    );
    assert.equal((await accept(client, step.body.documents[0])).body.completed, true);
    assert.equal((await sessionCheck(client)).status, 200);
  });

  test('a release that edits a bundled file without raising its revision asks nobody; raising it asks for that file only', async () => {
    addUser(15);
    effectiveIds.set('privacy', 11);
    acceptances.push({ userId: 15, documentKey: 'privacy', locale: 'es_CL', versionId: 11, bundledRevision: null, bundledSha256: null, context: 'sign_in' });
    acceptances.push({ userId: 15, documentKey: 'sign-up-notice', locale: 'es_CL', versionId: null, bundledRevision: 1, bundledSha256: shippedHash, context: 'sign_up' });

    // A typo fixed in the bundled notice: another hash, the same revision.
    shippedHash = 'b'.repeat(64);
    const before = await browser();
    assert.equal((await signIn(before, 15)).body.acceptanceRequired, undefined);

    // The revision raised: asked for the notice, not for the privacy policy
    // the installation published.
    shippedRevision = 2;
    const client = await browser();
    assert.equal((await signIn(client, 15)).body.acceptanceRequired, true);
    const step = await client.get('/api/auth/text-acceptance');
    assert.deepEqual(
      step.body.documents.map((text) => [text.documentKey, text.source, text.bundledRevision, text.bundledSha256]),
      [['sign-up-notice', 'bundled', 2, 'b'.repeat(64)]]
    );

    // A page that still shows the earlier revision is refused.
    const stale = await client.post('/api/auth/text-acceptance', {
      document_key: 'sign-up-notice', locale: 'es_CL', version_id: null, source: 'bundled', bundled_revision: 1, bundled_sha256: 'b'.repeat(64)
    });
    assert.equal(stale.status, 409);

    assert.equal((await accept(client, step.body.documents[0])).body.completed, true);
    assert.equal((await sessionCheck(client)).status, 200);
  });

  test('declining signs out: the step is gone and nothing passes the check', async () => {
    addUser(4);
    effectiveIds.set('privacy', 11);
    acceptEverythingBundled(4);
    const client = await browser();

    await signIn(client, 4);
    const logout = await client.post('/api/auth/logout');
    assert.equal(logout.status, 200);

    assert.equal((await client.get('/api/auth/text-acceptance')).status, 401);
    assert.equal((await sessionCheck(client)).status, 401);
    assert.equal(acceptances.filter((row) => row.context === 'sign_in').length, 0);
  });

  test('a text published while the step was open is refused, recorded nowhere, and the current one is returned', async () => {
    addUser(5);
    acceptEverythingBundled(5);
    effectiveIds.set('privacy', 11);
    const client = await browser();

    await signIn(client, 5);
    const step = await client.get('/api/auth/text-acceptance');
    effectiveIds.set('privacy', 12);

    const res = await accept(client, step.body.documents[0]);

    assert.equal(res.status, 409);
    assert.equal(res.body.code, 'TEXT_CHANGED');
    assert.deepEqual(res.body.documents.map((text) => text.id), [12]);
    assert.equal(acceptances.filter((row) => row.context === 'sign_in').length, 0);
    assert.equal((await sessionCheck(client)).status, 401);
  });

  test('a document that is not asked for, or in another locale, is refused', async () => {
    addUser(6);
    acceptEverythingBundled(6);
    effectiveIds.set('privacy', 11);
    const client = await browser();
    await signIn(client, 6);

    for (const payload of [
      { document_key: 'terms', locale: 'es_CL', version_id: null, source: 'bundled' },
      { document_key: 'privacy', locale: 'en_US', version_id: 11, source: 'installation' },
      { document_key: 'privacy', locale: 'es_CL', version_id: null, source: 'fallback' }
    ]) {
      const res = await client.post('/api/auth/text-acceptance', payload);
      assert.equal(res.status, 400, JSON.stringify(payload));
      assert.equal(res.body.code, 'TEXT_ACCEPTANCE_INVALID');
    }
    assert.equal((await sessionCheck(client)).status, 401);
  });

  test('posting without a document completes only when nothing is left', async () => {
    addUser(7);
    acceptEverythingBundled(7);
    effectiveIds.set('privacy', 11);
    const client = await browser();
    await signIn(client, 7);

    const notYet = await client.post('/api/auth/text-acceptance', {});
    assert.equal(notYet.body.completed, false);
    assert.equal((await sessionCheck(client)).status, 401);

    // Accepted meanwhile in another tab.
    acceptances.push({ userId: 7, documentKey: 'privacy', locale: 'es_CL', versionId: 11, context: 'sign_in' });
    const done = await client.post('/api/auth/text-acceptance', {});
    assert.deepEqual(done.body, { completed: true, redirectTo: '/student' });
    assert.equal((await sessionCheck(client)).status, 200);
  });

  test('a second acceptance of the same text is not recorded twice', async () => {
    addUser(8, { last_login_at: null });
    const client = await browser();
    await signIn(client, 8);
    const step = await client.get('/api/auth/text-acceptance');

    await accept(client, step.body.documents[0]);
    const again = await accept(client, step.body.documents[0]);

    assert.equal(again.status, 200);
    assert.equal(acceptances.filter((row) => row.documentKey === 'privacy').length, 1);
  });

  test('a step without a sign-in, or expired, is refused', async () => {
    addUser(9);
    effectiveIds.set('privacy', 11);
    acceptEverythingBundled(9);
    const client = await browser();

    assert.equal((await client.get('/api/auth/text-acceptance')).status, 401);
    assert.equal((await client.post('/api/auth/text-acceptance', {})).status, 401);

    await signIn(client, 9);
    const now = Date.now();
    const clock = mock.method(Date, 'now', () => now + TEXT_ACCEPTANCE_STEP_TTL_MS + 1000);
    try {
      const res = await client.get('/api/auth/text-acceptance');
      assert.equal(res.status, 401);
      assert.equal(res.body.code, 'TEXT_ACCEPTANCE_NOT_PENDING');
    } finally {
      clock.mock.restore();
    }
    assert.equal((await client.get('/api/auth/text-acceptance')).status, 401);
  });

  for (const [label, change] of [
    ['deactivated', (user) => { user.active = false; }],
    ['whose password changed', (user) => { user.session_version += 1; }]
  ]) {
    test(`an account ${label} during the step cannot complete it`, async () => {
      addUser(10);
      effectiveIds.set('privacy', 11);
      acceptEverythingBundled(10);
      const client = await browser();
      await signIn(client, 10);
      const step = await client.get('/api/auth/text-acceptance');

      change(users.get(10));
      const res = await accept(client, step.body.documents[0]);

      assert.equal(res.status, 401);
      assert.equal(acceptances.filter((row) => row.context === 'sign_in').length, 0);
      assert.equal((await sessionCheck(client)).status, 401);
    });
  }

  test('a sign-in that stops at the step drops the account already signed in in that browser', async () => {
    addUser(11);
    acceptEverythingBundled(11);
    addUser(12);
    acceptEverythingBundled(12);
    const client = await browser();
    await signIn(client, 11);
    assert.equal((await sessionCheck(client)).headers['x-user-id'], '11');

    effectiveIds.set('privacy', 11);
    const login = await client.agent.post('/api/auth/login')
      .set('X-CSRF-Token', (await client.get('/api/auth/csrf-token')).body.csrfToken)
      .send({ username: users.get(12).mail, password: PASSWORD });

    assert.equal(login.body.acceptanceRequired, true);
    assert.equal((await sessionCheck(client)).status, 401);
  });

  test('a session open when a version is published stays open: the account is asked at its next sign-in', async () => {
    addUser(13, { role: 'S' });
    acceptEverythingBundled(13);
    const open = await browser();
    await signIn(open, 13);

    effectiveIds.set('privacy', 11);

    assert.equal((await sessionCheck(open)).status, 200);
    const next = await browser();
    assert.equal((await signIn(next, 13)).body.acceptanceRequired, true);
    assert.equal((await sessionCheck(next)).status, 401);
  });

  test('a failure checking the texts refuses the sign-in', async () => {
    addUser(14);
    pendingTextsFailure = new Error('connection lost');
    const consoleError = mock.method(console, 'error', () => {});
    const client = await browser();

    const res = await signIn(client, 14);

    consoleError.mock.restore();
    assert.equal(res.status, 500);
    assert.equal((await sessionCheck(client)).status, 401);
  });
});
