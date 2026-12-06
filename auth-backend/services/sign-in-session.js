// How a sign-in becomes a session (epic #1245, #1250).
//
// A sign-in whose credentials are valid either establishes the session at
// once, or, when the account has a legal text to accept, starts the
// acceptance step first. During the step the session holds no signed-in
// user: passport has nothing to deserialize, so GET /auth/session/check
// (NGINX's auth_request in front of ethicapp, ethicapp-student and the
// management console) answers 401, and every route that requires a session
// refuses it. Only the acceptance routes read the step. Accepting the last
// text establishes the session as a sign-in without texts does; declining
// ends the session.

import { initializeSessionPolicy } from '../middleware/sessionPolicy.js';

// How long the acceptance step waits for the account to accept. Reading a
// policy can take a while; after this, the person signs in again.
export const TEXT_ACCEPTANCE_STEP_TTL_MS = 30 * 60 * 1000;

const STEP_SESSION_KEY = 'textAcceptance';
const CSRF_SESSION_KEY = 'csrfToken';

function saveSession(req) {
  return new Promise((resolve, reject) => {
    if (!req.session || typeof req.session.save !== 'function') {
      resolve();
      return;
    }
    req.session.save((error) => (error ? reject(error) : resolve()));
  });
}

/**
 * Establishes the signed-in session of an account whose credentials were
 * verified and which has nothing left to accept. passport's req.login
 * regenerates the session, which also drops an acceptance step.
 *
 * @param {import('express').Request} req
 * @param {{ id: number, role: string, mail: string, auth_provider?: string,
 *   session_version?: number, active: boolean, email_confirmed: boolean }} user
 */
export function establishSignInSession(req, user) {
  const sessionVersion = Number(user.session_version || 1);

  return new Promise((resolve, reject) => {
    req.login(
      {
        id: user.id,
        role: user.role,
        email: user.mail,
        auth_provider: user.auth_provider || 'local',
        sessionVersion,
        is_active: user.active && user.email_confirmed
      },
      (error) => {
        if (error) {
          reject(error);
          return;
        }

        initializeSessionPolicy(req, user.role, Date.now(), sessionVersion);
        saveSession(req).then(resolve, reject);
      }
    );
  });
}

/**
 * Starts the acceptance step: a new session (any user signed in before in
 * this browser is dropped, and the session id changes) that names the
 * account but signs nobody in. The CSRF token is kept, so the page that
 * signed in can go on posting.
 *
 * @param {import('express').Request} req
 * @param {{ id: number, session_version?: number }} user
 */
export function startTextAcceptanceStep(req, user, nowMs = Date.now()) {
  return new Promise((resolve, reject) => {
    const csrfToken = req.session?.[CSRF_SESSION_KEY];

    req.session.regenerate((error) => {
      if (error) {
        reject(error);
        return;
      }

      if (csrfToken) {
        req.session[CSRF_SESSION_KEY] = csrfToken;
      }
      req.session[STEP_SESSION_KEY] = {
        userId: user.id,
        sessionVersion: Number(user.session_version || 1),
        startedAt: nowMs
      };
      saveSession(req).then(resolve, reject);
    });
  });
}

/**
 * The acceptance step of this session, `{ userId, sessionVersion }`, or null
 * when there is none or it expired. An expired step is removed.
 *
 * @param {import('express').Request} req
 */
export function readTextAcceptanceStep(req, nowMs = Date.now()) {
  const step = req.session?.[STEP_SESSION_KEY];

  if (!step || !Number.isSafeInteger(step.userId) || step.userId <= 0) {
    return null;
  }

  if (!(nowMs - Number(step.startedAt) <= TEXT_ACCEPTANCE_STEP_TTL_MS)) {
    delete req.session[STEP_SESSION_KEY];
    return null;
  }

  return { userId: step.userId, sessionVersion: Number(step.sessionVersion || 1) };
}

/**
 * Removes the acceptance step from the session.
 *
 * @param {import('express').Request} req
 */
export function clearTextAcceptanceStep(req) {
  if (req.session) {
    delete req.session[STEP_SESSION_KEY];
  }
}
