import express from 'express';

import { pool } from '../config/database.js';
import requireManagementRole from '../middleware/requireManagementRole.js';
import {
  ADMIN_AUDIT_OUTCOMES,
  recordAdminAuditEventBestEffort
} from '../services/admin-audit.service.js';
import { createSensitiveActionVerifier } from '../services/sensitive-action.service.js';
import {
  TEST_ACCOUNT_AUDIT_REASONS,
  TEST_ACCOUNT_ERRORS,
  normalizeTestAccountUserId,
  setTestAccount,
  testAccountAuditAction
} from '../services/test-account.service.js';

// Marking a student or teacher account as a test account, and unmarking it
// (#1335). The scheduled student anonymization skips marked accounts.

const TEST_ACCOUNT_STATUS_BY_CODE = Object.freeze({
  [TEST_ACCOUNT_ERRORS.invalidUserId]: 400,
  [TEST_ACCOUNT_ERRORS.invalidTestAccountValue]: 400,
  [TEST_ACCOUNT_ERRORS.userNotFound]: 404,
  [TEST_ACCOUNT_ERRORS.accountAnonymized]: 409,
  [TEST_ACCOUNT_ERRORS.roleNotAllowed]: 409
});

export function createUserTestAccountRouter({
  requireManagementRoleMiddleware = requireManagementRole,
  verifySensitiveAction = createSensitiveActionVerifier(),
  setTestAccountService = setTestAccount,
  recordAuditEvent = (event) => recordAdminAuditEventBestEffort(pool, event)
} = {}) {
  const router = express.Router();

  // Body: { is_test_account: true | false } plus the step-up fields.
  // Answers 200 { id, isTestAccount }, or { error: <code> } with 400
  // (INVALID_USER_ID, INVALID_TEST_ACCOUNT_VALUE), 404 USER_NOT_FOUND, or
  // 409 (ACCOUNT_ANONYMIZED, TEST_ACCOUNT_ROLE_NOT_ALLOWED for an
  // administrator account). A refused step-up confirmation is answered by
  // the verifier and recorded as refused.
  router.put('/mng/api/users/:id/test-account', requireManagementRoleMiddleware, async (req, res, next) => {
    try {
      const targetUserId = normalizeTestAccountUserId(req.params.id);
      if (!targetUserId) {
        return res.status(400).json({ error: TEST_ACCOUNT_ERRORS.invalidUserId });
      }

      const isTestAccount = req.body?.is_test_account;
      if (typeof isTestAccount !== 'boolean') {
        return res.status(400).json({ error: TEST_ACCOUNT_ERRORS.invalidTestAccountValue });
      }

      if (!(await verifySensitiveAction(req, res))) {
        await recordAuditEvent({
          adminUserId: req.session.uid,
          action: testAccountAuditAction(isTestAccount),
          targetUserId,
          outcome: ADMIN_AUDIT_OUTCOMES.refused,
          reasonCode: TEST_ACCOUNT_AUDIT_REASONS.stepUpRefused
        });
        return undefined;
      }

      const result = await setTestAccountService({
        adminUserId: req.session.uid,
        userId: targetUserId,
        isTestAccount
      });

      return res.status(200).json(result);
    } catch (error) {
      const status = TEST_ACCOUNT_STATUS_BY_CODE[error.code];

      if (status) {
        return res.status(status).json({ error: error.code });
      }

      return next(error);
    }
  });

  return router;
}

export default createUserTestAccountRouter();
