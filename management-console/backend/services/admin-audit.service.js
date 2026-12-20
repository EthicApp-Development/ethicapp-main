// Audit log of administrator actions (admin_audit_events, V27).
//
// A row names the administrator and the target account by id, the action,
// the outcome and, for a refusal or a failure, an upper-case reason code.
// Forgetting an account also records the role it was for (target_role, V32),
// since it covers students and teachers, and so does marking or unmarking a
// test account (V53). Publishing an installation text, or
// returning it to the bundled text, has no target account: the row names the
// document, the locale and the version instead (V49). A row never carries
// personal data or a text's content: no names, emails or free text.
//
// Record an event inside the action's transaction when the action succeeds
// or is refused, so the row and the change commit together. When the action
// fails and its transaction is rolled back, record the failure on its own
// with recordAdminAuditEventBestEffort.

// Audited actions. The database checks only the format
// (`<area>.<verb>`), so a new action needs no migration: add it here.
export const ADMIN_AUDIT_ACTIONS = Object.freeze({
  accountConfirm: 'account.confirm',
  accountCreate: 'account.create',
  accountDelete: 'account.delete',
  accountForget: 'account.forget',
  accountErasureRetry: 'account.erasure_retry',
  accountPasswordSet: 'account.password_set',
  accountTestMark: 'account.test_mark',
  accountTestUnmark: 'account.test_unmark',
  institutionTextPublish: 'institution_text.publish',
  institutionTextReset: 'institution_text.reset'
});

export const ADMIN_AUDIT_OUTCOMES = Object.freeze({
  succeeded: 'succeeded',
  refused: 'refused',
  failed: 'failed'
});

const KNOWN_ACTIONS = new Set(Object.values(ADMIN_AUDIT_ACTIONS));
const KNOWN_OUTCOMES = new Set(Object.values(ADMIN_AUDIT_OUTCOMES));
// Account roles a row may name as target_role.
const KNOWN_TARGET_ROLES = new Set(['A', 'P', 'S']);
const REASON_CODE_PATTERN = /^[A-Z][A-Z0-9_]*$/;
const REASON_CODE_MAX_LENGTH = 64;
// The installation texts a row may name (institution_text_versions, V48).
const KNOWN_TEXT_DOCUMENT_KEYS = new Set(['privacy', 'terms', 'cookie-notice', 'sign-up-notice']);
const KNOWN_TEXT_LOCALES = new Set(['es_CL', 'en_US']);

const BASE_COLUMNS = 'admin_user_id, action, target_user_id, outcome, reason_code, target_role';
const TEXT_TARGET_COLUMNS = 'target_document_key, target_locale, target_text_version';

function isPositiveInteger(value) {
  return Number.isInteger(value) && value > 0;
}

// The INSERT parameters of a text target. Throws a TypeError for a malformed
// one.
function textTargetParams(textTarget) {
  const { documentKey, locale, version } = textTarget || {};

  if (!KNOWN_TEXT_DOCUMENT_KEYS.has(documentKey) || !KNOWN_TEXT_LOCALES.has(locale) || !isPositiveInteger(version)) {
    throw new TypeError('Admin audit textTarget needs a known documentKey and locale and a positive integer version');
  }

  return [documentKey, locale, version];
}

// Validates an event and returns the INSERT parameters: six, or nine when
// the event names an installation text with `textTarget`
// ({ documentKey, locale, version }, V49). Throws a TypeError for a
// programming error (unknown action or outcome, invalid ids, reason code or
// text target), so a wrong call never writes a malformed row.
export function buildAdminAuditEventParams({
  adminUserId,
  action,
  targetUserId = null,
  outcome,
  reasonCode = null,
  targetRole = null,
  textTarget = null
} = {}) {
  const normalizedAdminUserId = Number(adminUserId);
  const normalizedTargetUserId = targetUserId === null || targetUserId === undefined
    ? null
    : Number(targetUserId);

  if (!isPositiveInteger(normalizedAdminUserId)) {
    throw new TypeError('Admin audit event needs a positive integer adminUserId');
  }

  if (normalizedTargetUserId !== null && !isPositiveInteger(normalizedTargetUserId)) {
    throw new TypeError('Admin audit event targetUserId must be null or a positive integer');
  }

  if (!KNOWN_ACTIONS.has(action)) {
    throw new TypeError(`Unknown admin audit action: ${action}`);
  }

  if (!KNOWN_OUTCOMES.has(outcome)) {
    throw new TypeError(`Unknown admin audit outcome: ${outcome}`);
  }

  if (
    reasonCode !== null &&
    (typeof reasonCode !== 'string' ||
      reasonCode.length > REASON_CODE_MAX_LENGTH ||
      !REASON_CODE_PATTERN.test(reasonCode))
  ) {
    throw new TypeError('Admin audit reasonCode must be an upper-case code');
  }

  if (targetRole !== null && !KNOWN_TARGET_ROLES.has(targetRole)) {
    throw new TypeError('Admin audit targetRole must be null or an account role');
  }

  const params = [normalizedAdminUserId, action, normalizedTargetUserId, outcome, reasonCode, targetRole];
  return textTarget === null ? params : [...params, ...textTargetParams(textTarget)];
}

// Inserts one event. `executor` is anything with `query(text, params)`: a
// transaction client, to record the event with the action, or the pool.
// Resolves to { id, occurredAt }.
export async function recordAdminAuditEvent(executor, event) {
  const params = buildAdminAuditEventParams(event);
  const columns = params.length > 6 ? `${BASE_COLUMNS}, ${TEXT_TARGET_COLUMNS}` : BASE_COLUMNS;
  const placeholders = params.map((_, index) => `$${index + 1}`).join(', ');
  const result = await executor.query(
    `
      INSERT INTO admin_audit_events
        (${columns})
      VALUES (${placeholders})
      RETURNING id, occurred_at
    `,
    params
  );
  const row = result.rows[0];

  return {
    id: Number(row.id),
    occurredAt: row.occurred_at
  };
}

// Records an event without ever throwing, for a failure reported after its
// transaction was rolled back: the original error is what the caller must
// rethrow. Resolves to the recorded event, or null when recording failed.
export async function recordAdminAuditEventBestEffort(executor, event, logger = console) {
  try {
    return await recordAdminAuditEvent(executor, event);
  } catch (error) {
    logger.error('Unable to record admin audit event', {
      action: event?.action,
      outcome: event?.outcome,
      error: error?.message
    });
    return null;
  }
}
