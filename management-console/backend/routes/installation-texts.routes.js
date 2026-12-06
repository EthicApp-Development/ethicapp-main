import express from 'express';

import { pool } from '../config/database.js';
import requireManagementRole from '../middleware/requireManagementRole.js';
import {
  ADMIN_AUDIT_ACTIONS,
  ADMIN_AUDIT_OUTCOMES,
  recordAdminAuditEventBestEffort
} from '../services/admin-audit.service.js';
import installationTextsStore, {
  INSTALLATION_TEXT_ERRORS,
  InstallationTextError,
  UNEXPECTED_ERROR_REASON,
  parsePublishInput,
  parseResetInput,
  parseTextTarget
} from '../services/installation-texts.service.js';
import { fetchBundledTextIdentityFromAuthBackend } from '../services/authBackend.service.js';
import { createSensitiveActionVerifier } from '../services/sensitive-action.service.js';
import { getVersionAcceptanceFigures } from '../services/text-acceptance.service.js';

// Installation texts (epic #1245, #1249): list the documents, read one with
// its history, publish a version and return to the bundled text. Only the
// management role reaches them. The bundled texts themselves ship with the
// frontends; this API only knows the installation's rows.

const BASE_PATH = '/mng/api/installation-texts';
const DOCUMENT_PATH = `${BASE_PATH}/:documentKey/:locale`;

// Reason code of an attempt whose step-up confirmation was refused.
export const STEP_UP_REFUSED_REASON = 'STEP_UP_REFUSED';

function authenticatedUserId(req) {
  const userId = Number(req.session.uid);
  return Number.isInteger(userId) && userId > 0 ? userId : null;
}

function sendTextError(res, error) {
  return res.status(error.status).json({ error: error.code, ...error.details });
}

export function createInstallationTextsRouter({
  requireManagementRoleMiddleware = requireManagementRole,
  store = installationTextsStore,
  verifySensitiveAction = createSensitiveActionVerifier(),
  recordAuditEvent = (event) => recordAdminAuditEventBestEffort(pool, event),
  bundledTextIdentity = fetchBundledTextIdentityFromAuthBackend,
  acceptanceFigures = (target) => getVersionAcceptanceFigures(pool, target, {
    currentBundledIdentity: bundledTextIdentity
  })
} = {}) {
  const router = express.Router();

  router.use(BASE_PATH, requireManagementRoleMiddleware);

  // 200 { documents: [{ documentKey, locale, source, version, publishedAt,
  // publishedBy: { id, name } | null }] }, every document and locale.
  router.get(BASE_PATH, async (req, res, next) => {
    try {
      return res.status(200).json({ documents: await store.listDocuments() });
    } catch (error) {
      return next(error);
    }
  });

  // 200 { documentKey, locale, source, currentVersion, versions: [{ id,
  // version, kind: 'text' | 'bundled', content, changeReason, publishedAt,
  // publishedBy }] }, newest first. 404 UNKNOWN_DOCUMENT.
  router.get(DOCUMENT_PATH, async (req, res, next) => {
    try {
      const target = parseTextTarget(req.params.documentKey, req.params.locale);
      return res.status(200).json(await store.getDocument(target));
    } catch (error) {
      if (error instanceof InstallationTextError) {
        return sendTextError(res, error);
      }
      return next(error);
    }
  });

  // How many accounts accepted each version, and how many a publication or
  // a return to the bundled text asks to accept at their next sign-in (epic
  // #1245, #1250; services/text-acceptance.service.js):
  // 200 { askedAtSignIn, accountsAsked, versions: [{ versionId, version,
  // bundled, effective, acceptedBy, acceptedByAccountsAsked }],
  // bundledWithoutVersion: { acceptedBy, acceptedByAccountsAsked } }.
  // accountsAsked is null for a document that is not asked for again (terms
  // of use, cookie notice). 404 UNKNOWN_DOCUMENT.
  router.get(`${DOCUMENT_PATH}/acceptances`, async (req, res, next) => {
    try {
      const target = parseTextTarget(req.params.documentKey, req.params.locale);
      return res.status(200).json(await acceptanceFigures(target));
    } catch (error) {
      if (error instanceof InstallationTextError) {
        return sendTextError(res, error);
      }
      return next(error);
    }
  });

  // Both writes change what every user reads, so each one requires the
  // administrator's step-up confirmation (services/sensitive-action.service.js)
  // in the body, after the input is checked: a request that would be refused
  // anyway never consumes a confirmation. A refused confirmation is recorded
  // with the version the attempt would have published.
  function writeRoute(action, parseInput, write) {
    return async (req, res, next) => {
      let audit = null;

      try {
        const target = parseTextTarget(req.params.documentKey, req.params.locale);
        const input = parseInput(req.body);
        const adminUserId = authenticatedUserId(req);

        audit = (outcome, reasonCode) => recordAuditEvent({
          adminUserId,
          action,
          outcome,
          reasonCode,
          textTarget: { ...target, version: input.expectedVersion + 1 }
        });

        if (!(await verifySensitiveAction(req, res))) {
          await audit(ADMIN_AUDIT_OUTCOMES.refused, STEP_UP_REFUSED_REASON);
          return undefined;
        }

        // The store records the attempt from here on.
        audit = null;
        const result = await write({ ...target, ...input, adminUserId });
        return res.status(201).json(result);
      } catch (error) {
        if (error instanceof InstallationTextError) {
          return sendTextError(res, error);
        }
        // The step-up check itself failed (auth-backend unreachable while
        // listing passkeys, for example).
        if (audit && !res.headersSent) {
          await audit(ADMIN_AUDIT_OUTCOMES.failed, UNEXPECTED_ERROR_REASON);
        }
        return next(error);
      }
    };
  }

  // Body: { content, changeReason?, expectedVersion, requiresAcceptance? }
  // plus the step-up fields; requiresAcceptance (#1250) defaults to true.
  // 201 { version, document }; 400 for invalid input; 409 VERSION_CONFLICT
  // (with currentVersion when known) or UNCHANGED_CONTENT.
  router.post(
    `${DOCUMENT_PATH}/versions`,
    writeRoute(ADMIN_AUDIT_ACTIONS.institutionTextPublish, parsePublishInput, (input) => store.publishVersion(input))
  );

  // Body: { expectedVersion, requiresAcceptance? } plus the step-up fields.
  // 201 { version, document }; 409 VERSION_CONFLICT or ALREADY_BUNDLED; 503
  // BUNDLED_REVISION_UNAVAILABLE when auth-backend cannot say which bundled
  // revision it ships, which the row records (#1250): nothing is written.
  router.post(
    `${DOCUMENT_PATH}/reset`,
    writeRoute(ADMIN_AUDIT_ACTIONS.institutionTextReset, parseResetInput, async (input) => {
      let identity;
      try {
        identity = await bundledTextIdentity(input.documentKey, input.locale);
      } catch {
        throw new InstallationTextError(INSTALLATION_TEXT_ERRORS.bundledRevisionUnavailable, 503);
      }
      return store.resetToBundled({ ...input, bundledRevision: identity.revision });
    })
  );

  return router;
}

export default createInstallationTextsRouter();
