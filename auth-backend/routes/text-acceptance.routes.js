import express from 'express';

import defaultDb from '../config/database.js';
import authMessages from '../i18n/messages/auth-messages.js';
import { normalizePreferredLocale, translateMessage } from '../i18n/locale.js';
import {
  clearTextAcceptanceStep,
  establishSignInSession,
  readTextAcceptanceStep
} from '../services/sign-in-session.js';
import {
  TextChangedError,
  acceptShownText as defaultAcceptShownText,
  findPendingTexts as defaultFindPendingTexts,
  wasCreatedByAdministrator as defaultWasCreatedByAdministrator
} from '../services/text-acceptance.js';
import {
  ACCEPTANCE_CONTEXTS,
  DOCUMENTS_ACCEPTED_AT_SIGN_IN,
  readShownText
} from '../services/text-acceptance-rules.js';
import { getPostLoginRedirect } from '../services/role-homes.js';

// The acceptance step of a sign-in (epic #1245, #1250): what a signed-in
// account must accept before its session is established, and the
// acceptance itself. See services/sign-in-session.js for how the step keeps
// the account out of the applications until then.
//
// GET /api/auth/text-acceptance
//   200 { documents, firstSignIn, createdByAdministrator }: each document is
//   the effective text to accept (as GET /api/auth/texts returns it) with
//   `changeReason` and `previousAcceptance`. `documents` is empty when
//   nothing is left, and the page then posts without a document.
//   401 { error, code: TEXT_ACCEPTANCE_NOT_PENDING } without a step, or when
//   the step expired or the account changed (deactivated, password changed).
//
// POST /api/auth/text-acceptance
//   Body: `{ document_key, locale, version_id, source, bundled_revision,
//   bundled_sha256 }`, the text the page showed and the person accepted (the
//   bundled fields as the step returned them, for the bundled text), or `{}`
//   when nothing was left.
//   200 { completed: false, documents } with the documents still to accept,
//   or 200 { completed: true, redirectTo } once the session is established.
//   409 { error, code: TEXT_CHANGED, documents } when the shown text is no
//   longer the effective one: nothing is recorded.
//   400 { error, code: TEXT_ACCEPTANCE_INVALID } for a document that is not
//   being asked for, in another locale, or malformed.
//
// Declining is POST /api/auth/logout, which ends the session and the step.

export const TEXT_ACCEPTANCE_ERRORS = Object.freeze({
  notPending: 'TEXT_ACCEPTANCE_NOT_PENDING',
  invalid: 'TEXT_ACCEPTANCE_INVALID',
  textChanged: 'TEXT_CHANGED'
});

function documentResponse(text) {
  return {
    documentKey: text.documentKey,
    locale: text.locale,
    source: text.source,
    content: text.content,
    id: text.id,
    version: text.version,
    publishedAt: text.publishedAt,
    bundledRevision: text.bundledRevision,
    bundledSha256: text.bundledSha256,
    changeReason: text.changeReason,
    previousAcceptance: text.previousAcceptance
  };
}

export function createTextAcceptanceRouter({
  db = defaultDb,
  findPendingTexts = defaultFindPendingTexts,
  acceptShownText = defaultAcceptShownText,
  wasCreatedByAdministrator = defaultWasCreatedByAdministrator,
  logger = console
} = {}) {
  const router = express.Router();

  function t(req, key) {
    return translateMessage(req, key, authMessages);
  }

  // The account of the step, re-read: one deactivated, unconfirmed or whose
  // password changed since it signed in no longer has a step.
  async function loadStepAccount(req) {
    const step = readTextAcceptanceStep(req);
    if (!step) {
      return null;
    }

    const result = await db.query(
      `
        SELECT id, mail, role, auth_provider, active, email_confirmed,
               session_version, preferred_locale, last_login_at
        FROM users
        WHERE id = $1
        LIMIT 1
      `,
      [step.userId]
    );
    const user = result.rows[0];

    if (
      !user
      || user.active !== true
      || user.email_confirmed !== true
      || Number(user.session_version || 1) !== step.sessionVersion
    ) {
      clearTextAcceptanceStep(req);
      return null;
    }

    return { ...user, locale: normalizePreferredLocale(user.preferred_locale) };
  }

  function refuseNotPending(req, res) {
    return res.status(401).json({
      error: t(req, 'textAcceptanceNotPending'),
      code: TEXT_ACCEPTANCE_ERRORS.notPending
    });
  }

  router.get('/text-acceptance', async (req, res) => {
    res.set('Cache-Control', 'no-store');

    try {
      const user = await loadStepAccount(req);
      if (!user) {
        return refuseNotPending(req, res);
      }

      const pending = await findPendingTexts(db, { userId: user.id, locale: user.locale });
      const firstSignIn = user.last_login_at === null;

      return res.status(200).json({
        documents: pending.map(documentResponse),
        firstSignIn,
        createdByAdministrator: firstSignIn ? await wasCreatedByAdministrator(db, user.id) : false
      });
    } catch (error) {
      logger.error('TEXT ACCEPTANCE STEP ERROR:', { message: error?.message });
      return res.status(500).json({ error: t(req, 'internalServerError') });
    }
  });

  router.post('/text-acceptance', async (req, res) => {
    res.set('Cache-Control', 'no-store');

    try {
      const user = await loadStepAccount(req);
      if (!user) {
        return refuseNotPending(req, res);
      }

      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const hasDocument = body.document_key !== undefined;
      let pending = await findPendingTexts(db, { userId: user.id, locale: user.locale });

      if (hasDocument) {
        const shown = readShownText(body);

        if (
          !shown
          || shown.locale !== user.locale
          || !DOCUMENTS_ACCEPTED_AT_SIGN_IN.includes(shown.documentKey)
        ) {
          return res.status(400).json({
            error: t(req, 'textAcceptanceInvalid'),
            code: TEXT_ACCEPTANCE_ERRORS.invalid
          });
        }

        // A document already accepted (a second click, another tab) is not
        // recorded twice.
        if (pending.some((text) => text.documentKey === shown.documentKey)) {
          try {
            await acceptShownText(db, { userId: user.id, shown, context: ACCEPTANCE_CONTEXTS.signIn });
          } catch (error) {
            if (!(error instanceof TextChangedError)) {
              throw error;
            }

            const current = await findPendingTexts(db, { userId: user.id, locale: user.locale });
            return res.status(409).json({
              error: t(req, 'textChanged'),
              code: TEXT_ACCEPTANCE_ERRORS.textChanged,
              documents: current.map(documentResponse)
            });
          }

          pending = await findPendingTexts(db, { userId: user.id, locale: user.locale });
        }
      }

      if (pending.length > 0) {
        return res.status(200).json({ completed: false, documents: pending.map(documentResponse) });
      }

      await db.query('UPDATE users SET last_login_at = NOW() WHERE id = $1', [user.id]);
      await establishSignInSession(req, user);

      return res.status(200).json({ completed: true, redirectTo: getPostLoginRedirect(user.role) });
    } catch (error) {
      logger.error('TEXT ACCEPTANCE ERROR:', { message: error?.message });
      return res.status(500).json({ error: t(req, 'internalServerError') });
    }
  });

  return router;
}

export default createTextAcceptanceRouter();
