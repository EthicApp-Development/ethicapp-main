import { pool as defaultPool } from '../config/database.js';
import {
  ADMIN_AUDIT_ACTIONS,
  ADMIN_AUDIT_OUTCOMES,
  recordAdminAuditEvent,
  recordAdminAuditEventBestEffort
} from './admin-audit.service.js';

// Marking a student or teacher account as a test account, and unmarking it
// (users.is_test_account, V53, #1335). The scheduled student anonymization
// skips marked accounts, so they stay usable for teacher trainings.
// Forgetting an account from the console still applies to them.

// Error codes of the action. The route maps them to HTTP statuses and the
// frontend translates them, so they are part of the API contract.
export const TEST_ACCOUNT_ERRORS = Object.freeze({
  invalidUserId: 'INVALID_USER_ID',
  invalidTestAccountValue: 'INVALID_TEST_ACCOUNT_VALUE',
  userNotFound: 'USER_NOT_FOUND',
  accountAnonymized: 'ACCOUNT_ANONYMIZED',
  roleNotAllowed: 'TEST_ACCOUNT_ROLE_NOT_ALLOWED'
});

// Roles that can be marked; users_test_account_role_check (V53) enforces
// the same rule.
export const TEST_ACCOUNT_ROLES = Object.freeze(['A', 'P']);

// Reason codes of audit rows that are not one of the errors above.
export const TEST_ACCOUNT_AUDIT_REASONS = Object.freeze({
  stepUpRefused: 'STEP_UP_REFUSED',
  unexpectedError: 'UNEXPECTED_ERROR'
});

const KNOWN_TARGET_ROLES = new Set(['A', 'P', 'S']);

export function testAccountError(code) {
  return Object.assign(new Error(code), { code });
}

export function normalizeTestAccountUserId(userId) {
  const normalizedId = Number(userId);
  return Number.isInteger(normalizedId) && normalizedId > 0 && normalizedId <= 2147483647
    ? normalizedId
    : null;
}

// The audit action of marking (true) or unmarking (false).
export function testAccountAuditAction(isTestAccount) {
  return isTestAccount ? ADMIN_AUDIT_ACTIONS.accountTestMark : ADMIN_AUDIT_ACTIONS.accountTestUnmark;
}

export function createTestAccountService({
  pool = defaultPool,
  logger = console
} = {}) {
  async function withTransaction(callback) {
    const client = await pool.connect();

    try {
      await client.query('BEGIN');
      const result = await callback(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      try {
        await client.query('ROLLBACK');
      } catch (rollbackError) {
        logger.error('Unable to roll back test account transaction', {
          error: rollbackError?.message
        });
      }
      throw error;
    } finally {
      client.release();
    }
  }

  // Sets users.is_test_account of a student or teacher account to
  // `isTestAccount`, in one transaction with its audit row
  // (account.test_mark or account.test_unmark, with the account's role).
  // Setting the value the account already has succeeds and is audited too.
  //
  // Resolves to { id, isTestAccount }. Rejects with an Error whose `code` is
  // one of TEST_ACCOUNT_ERRORS:
  // - INVALID_USER_ID, INVALID_TEST_ACCOUNT_VALUE, USER_NOT_FOUND: nothing
  //   is recorded;
  // - ACCOUNT_ANONYMIZED, TEST_ACCOUNT_ROLE_NOT_ALLOWED (an administrator
  //   account): nothing changes and the refusal is recorded.
  // An unexpected failure rolls back and is recorded as failed, best effort.
  async function setTestAccount({ adminUserId, userId, isTestAccount }) {
    const targetUserId = normalizeTestAccountUserId(userId);

    if (!targetUserId) {
      throw testAccountError(TEST_ACCOUNT_ERRORS.invalidUserId);
    }

    if (typeof isTestAccount !== 'boolean') {
      throw testAccountError(TEST_ACCOUNT_ERRORS.invalidTestAccountValue);
    }

    const auditEvent = {
      adminUserId,
      action: testAccountAuditAction(isTestAccount),
      targetUserId
    };
    let targetRole = null;
    let result;

    try {
      result = await withTransaction(async (client) => {
        const currentResult = await client.query(
          `
            SELECT id, role, anonymized_at
            FROM users
            WHERE id = $1
            FOR UPDATE
          `,
          [targetUserId]
        );

        if (currentResult.rowCount === 0) {
          throw testAccountError(TEST_ACCOUNT_ERRORS.userNotFound);
        }

        const current = currentResult.rows[0];
        targetRole = KNOWN_TARGET_ROLES.has(current.role) ? current.role : null;

        let refusal = null;
        if (current.anonymized_at) {
          refusal = TEST_ACCOUNT_ERRORS.accountAnonymized;
        } else if (!TEST_ACCOUNT_ROLES.includes(current.role)) {
          refusal = TEST_ACCOUNT_ERRORS.roleNotAllowed;
        }

        if (refusal) {
          await recordAdminAuditEvent(client, {
            ...auditEvent,
            targetRole,
            outcome: ADMIN_AUDIT_OUTCOMES.refused,
            reasonCode: refusal
          });
          return { refusal };
        }

        await client.query(
          `
            UPDATE users
            SET is_test_account = $1
            WHERE id = $2
          `,
          [isTestAccount, targetUserId]
        );

        await recordAdminAuditEvent(client, {
          ...auditEvent,
          targetRole,
          outcome: ADMIN_AUDIT_OUTCOMES.succeeded
        });

        return { id: targetUserId, isTestAccount };
      });
    } catch (error) {
      if (error.code !== TEST_ACCOUNT_ERRORS.userNotFound) {
        await recordAdminAuditEventBestEffort(pool, {
          ...auditEvent,
          targetRole,
          outcome: ADMIN_AUDIT_OUTCOMES.failed,
          reasonCode: TEST_ACCOUNT_AUDIT_REASONS.unexpectedError
        }, logger);
      }
      throw error;
    }

    // The refusal is reported once it is committed with its audit row.
    if (result.refusal) {
      throw testAccountError(result.refusal);
    }

    return result;
  }

  return { setTestAccount };
}

const defaultService = createTestAccountService();

export const { setTestAccount } = defaultService;
