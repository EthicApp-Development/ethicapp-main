import { pool as defaultPool } from '../config/database.js';
import {
  ADMIN_AUDIT_ACTIONS,
  ADMIN_AUDIT_OUTCOMES,
  recordAdminAuditEvent,
  recordAdminAuditEventBestEffort
} from './admin-audit.service.js';

// Installation texts (epic #1245, #1249): the legal and informational texts
// an installation publishes in place of the ones bundled with the auth
// frontend, stored in institution_text_versions (V48). That table is
// append-only and checks the rules below again; this module checks them
// first so the administrator gets a precise answer.
//
// - Publishing inserts the next version of a document and locale with its
//   Markdown. Returning to the bundled text inserts the next version without
//   content; the database refuses it while the bundled text already applies.
// - The administrator sends the version their edit started from
//   (`expectedVersion`, 0 when the document has none). Anything else is
//   refused as VERSION_CONFLICT: another administrator published or returned
//   to the bundled text in the meantime. Two attempts racing for the same
//   number end the same way, through the unique constraint (23505) or the
//   sequence trigger (23514).
// - Each attempt is recorded in admin_audit_events with the document, the
//   locale and the version it published or would have published (V49),
//   never with the text or the change reason.

// In the order the console lists them.
export const INSTALLATION_TEXT_DOCUMENT_KEYS = Object.freeze(['privacy', 'sign-up-notice', 'terms', 'cookie-notice']);
export const INSTALLATION_TEXT_LOCALES = Object.freeze(['es_CL', 'en_US']);
// The limits of V48, counted in characters (code points), as PostgreSQL's
// char_length counts them.
export const MAX_CONTENT_LENGTH = 20000;
export const MAX_CHANGE_REASON_LENGTH = 200;

// Error codes. The routes answer them as { error: <code> } and the frontend
// translates them, so they are part of the API contract.
export const INSTALLATION_TEXT_ERRORS = Object.freeze({
  unknownDocument: 'UNKNOWN_DOCUMENT',
  invalidContent: 'INVALID_CONTENT',
  emptyContent: 'EMPTY_CONTENT',
  contentTooLong: 'CONTENT_TOO_LONG',
  invalidChangeReason: 'INVALID_CHANGE_REASON',
  changeReasonTooLong: 'CHANGE_REASON_TOO_LONG',
  invalidExpectedVersion: 'INVALID_EXPECTED_VERSION',
  versionConflict: 'VERSION_CONFLICT',
  unchangedContent: 'UNCHANGED_CONTENT',
  alreadyBundled: 'ALREADY_BUNDLED',
  // #1250: requiresAcceptance that is not a boolean, and a return to the
  // bundled text while auth-backend cannot say which bundled revision it
  // ships.
  invalidRequiresAcceptance: 'INVALID_REQUIRES_ACCEPTANCE',
  bundledRevisionUnavailable: 'BUNDLED_REVISION_UNAVAILABLE'
});

// Reason code of an attempt that failed unexpectedly and was rolled back.
export const UNEXPECTED_ERROR_REASON = 'UNEXPECTED_ERROR';

const INSTITUTION_ID = 1;
const UNIQUE_VIOLATION = '23505';
const CHECK_VIOLATION = '23514';
const VERSION_KEY_CONSTRAINT = 'institution_text_versions_version_key';
const MAX_VERSION = 2147483646;

export class InstallationTextError extends Error {
  constructor(code, status, details = {}) {
    super(code);
    this.name = 'InstallationTextError';
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

function invalid(code) {
  return new InstallationTextError(code, 400);
}

// Array.from splits a string into code points, so a character outside the
// Basic Multilingual Plane counts once.
export function characterCount(text) {
  return Array.from(text).length;
}

// The document and locale of a request, or UNKNOWN_DOCUMENT (404).
export function parseTextTarget(documentKey, locale) {
  if (!INSTALLATION_TEXT_DOCUMENT_KEYS.includes(documentKey) || !INSTALLATION_TEXT_LOCALES.includes(locale)) {
    throw new InstallationTextError(INSTALLATION_TEXT_ERRORS.unknownDocument, 404);
  }
  return { documentKey, locale };
}

function parseExpectedVersion(value) {
  if (!Number.isInteger(value) || value < 0 || value > MAX_VERSION) {
    throw invalid(INSTALLATION_TEXT_ERRORS.invalidExpectedVersion);
  }
  return value;
}

// Whether a publication or a return asks every account to accept it again
// (#1250): true unless the administrator marked it as a minor change.
function parseRequiresAcceptance(value) {
  if (value === undefined) {
    return true;
  }
  if (typeof value !== 'boolean') {
    throw invalid(INSTALLATION_TEXT_ERRORS.invalidRequiresAcceptance);
  }
  return value;
}

// The fields of a publication: { content, changeReason, expectedVersion,
// requiresAcceptance }. The content is kept as written. The reason is
// trimmed, and stored as NULL when empty: the database refuses a blank one.
export function parsePublishInput(body = {}) {
  const { content, changeReason = null, expectedVersion, requiresAcceptance } = body || {};

  if (typeof content !== 'string') {
    throw invalid(INSTALLATION_TEXT_ERRORS.invalidContent);
  }
  if (!/\S/u.test(content)) {
    throw invalid(INSTALLATION_TEXT_ERRORS.emptyContent);
  }
  if (characterCount(content) > MAX_CONTENT_LENGTH) {
    throw invalid(INSTALLATION_TEXT_ERRORS.contentTooLong);
  }
  if (changeReason !== null && typeof changeReason !== 'string') {
    throw invalid(INSTALLATION_TEXT_ERRORS.invalidChangeReason);
  }

  const reason = typeof changeReason === 'string' ? changeReason.trim() : '';
  if (characterCount(reason) > MAX_CHANGE_REASON_LENGTH) {
    throw invalid(INSTALLATION_TEXT_ERRORS.changeReasonTooLong);
  }

  return {
    content,
    changeReason: reason || null,
    expectedVersion: parseExpectedVersion(expectedVersion),
    requiresAcceptance: parseRequiresAcceptance(requiresAcceptance)
  };
}

// The fields of a return to the bundled text: { expectedVersion,
// requiresAcceptance }.
export function parseResetInput(body = {}) {
  return {
    expectedVersion: parseExpectedVersion((body || {}).expectedVersion),
    requiresAcceptance: parseRequiresAcceptance((body || {}).requiresAcceptance)
  };
}

// Whether an INSERT failed because the next version was taken or the
// current version changed (two administrators at once).
export function isConcurrentChange(error) {
  if (error?.code === UNIQUE_VIOLATION) {
    return error.constraint === VERSION_KEY_CONSTRAINT;
  }
  // The sequence trigger raises check_violation without a constraint name;
  // the table's own checks name theirs.
  return error?.code === CHECK_VIOLATION && !error.constraint;
}

// The publisher of a version. published_by has no foreign key (V48): an
// account that no longer exists leaves the id without a name.
function publisherOf(row) {
  const name = [row.publisher_firstname, row.publisher_lastname]
    .filter((part) => typeof part === 'string' && part.trim())
    .join(' ')
    .trim();
  return { id: Number(row.published_by), name: name || row.publisher_mail || null };
}

function toVersion(row) {
  return {
    id: Number(row.id),
    version: Number(row.version),
    kind: row.content === null ? 'bundled' : 'text',
    content: row.content,
    changeReason: row.change_reason,
    requiresAcceptance: row.requires_acceptance !== false,
    publishedAt: row.published_at,
    publishedBy: publisherOf(row)
  };
}

const PUBLISHER_COLUMNS = `
  v.published_by,
  u.firstname AS publisher_firstname,
  u.lastname AS publisher_lastname,
  u.mail AS publisher_mail
`;

export const LIST_DOCUMENTS_SQL = `
  SELECT DISTINCT ON (v.document_key, v.locale)
    v.document_key,
    v.locale,
    v.version,
    v.content IS NOT NULL AS has_content,
    v.published_at,
    ${PUBLISHER_COLUMNS}
  FROM institution_text_versions v
  LEFT JOIN users u ON u.id = v.published_by
  WHERE v.institution_id = $1
  ORDER BY v.document_key, v.locale, v.version DESC
`;

export const DOCUMENT_HISTORY_SQL = `
  SELECT
    v.id,
    v.version,
    v.content,
    v.change_reason,
    v.requires_acceptance,
    v.published_at,
    ${PUBLISHER_COLUMNS}
  FROM institution_text_versions v
  LEFT JOIN users u ON u.id = v.published_by
  WHERE v.institution_id = $1
    AND v.document_key = $2
    AND v.locale = $3
  ORDER BY v.version DESC
`;

const CURRENT_VERSION_SQL = `
  SELECT version, content
  FROM institution_text_versions
  WHERE institution_id = $1
    AND document_key = $2
    AND locale = $3
  ORDER BY version DESC
  LIMIT 1
`;

const INSERT_VERSION_SQL = `
  INSERT INTO institution_text_versions
    (institution_id, document_key, locale, version, content, change_reason, published_by,
     requires_acceptance, bundled_revision)
  VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
  RETURNING id, version
`;

export function createInstallationTextsStore({ pool = defaultPool, logger = console } = {}) {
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
        logger.error('Unable to roll back installation text transaction', { error: rollbackError?.message });
      }
      throw error;
    } finally {
      client.release();
    }
  }

  // Every document and locale, in the console's order: { documentKey,
  // locale, source, version, publishedAt, publishedBy }. `source` is
  // `installation` while the latest row holds a text, else `bundled`;
  // `version`, `publishedAt` and `publishedBy` describe the latest row, and
  // are null for a document that has none.
  async function listDocuments() {
    const result = await pool.query(LIST_DOCUMENTS_SQL, [INSTITUTION_ID]);
    const latest = new Map(result.rows.map((row) => [`${row.document_key}:${row.locale}`, row]));

    return INSTALLATION_TEXT_DOCUMENT_KEYS.flatMap((documentKey) => INSTALLATION_TEXT_LOCALES.map((locale) => {
      const row = latest.get(`${documentKey}:${locale}`);
      return {
        documentKey,
        locale,
        source: row?.has_content ? 'installation' : 'bundled',
        version: row ? Number(row.version) : null,
        publishedAt: row ? row.published_at : null,
        publishedBy: row ? publisherOf(row) : null
      };
    }));
  }

  // One document and locale with its whole history, newest first:
  // { documentKey, locale, source, currentVersion, versions }.
  // currentVersion is the latest row's version, 0 when there is none; it is
  // what a publication or a return to the bundled text sends back as
  // expectedVersion.
  async function getDocument({ documentKey, locale }, executor = pool) {
    const result = await executor.query(DOCUMENT_HISTORY_SQL, [INSTITUTION_ID, documentKey, locale]);
    const versions = result.rows.map(toVersion);
    const current = versions[0] || null;

    return {
      documentKey,
      locale,
      source: current?.kind === 'text' ? 'installation' : 'bundled',
      currentVersion: current ? current.version : 0,
      versions
    };
  }

  // Inserts the next version of a document, content NULL for a return to the
  // bundled text, and records the attempt. Resolves to { version } and
  // rejects with an InstallationTextError for a refusal.
  async function insertNextVersion({
    action,
    adminUserId,
    documentKey,
    locale,
    expectedVersion,
    content,
    changeReason,
    requiresAcceptance = true,
    bundledRevision = null
  }) {
    const nextVersion = expectedVersion + 1;
    const auditEvent = {
      adminUserId,
      action,
      textTarget: { documentKey, locale, version: nextVersion }
    };

    let outcome;
    try {
      outcome = await withTransaction(async (client) => {
        const refuse = async (code, details = {}) => {
          await recordAdminAuditEvent(client, {
            ...auditEvent,
            outcome: ADMIN_AUDIT_OUTCOMES.refused,
            reasonCode: code
          });
          return { refusal: new InstallationTextError(code, 409, details) };
        };

        const currentResult = await client.query(CURRENT_VERSION_SQL, [INSTITUTION_ID, documentKey, locale]);
        const current = currentResult.rows[0] || null;
        const currentVersion = current ? Number(current.version) : 0;

        if (currentVersion !== expectedVersion) {
          return refuse(INSTALLATION_TEXT_ERRORS.versionConflict, { currentVersion });
        }
        if (content === null && (current?.content ?? null) === null) {
          return refuse(INSTALLATION_TEXT_ERRORS.alreadyBundled);
        }
        if (content !== null && current?.content === content) {
          return refuse(INSTALLATION_TEXT_ERRORS.unchangedContent);
        }

        await client.query('SAVEPOINT insert_text_version');
        try {
          await client.query(INSERT_VERSION_SQL, [
            INSTITUTION_ID,
            documentKey,
            locale,
            nextVersion,
            content,
            changeReason,
            adminUserId,
            requiresAcceptance,
            content === null ? bundledRevision : null
          ]);
        } catch (error) {
          if (!isConcurrentChange(error)) {
            throw error;
          }
          await client.query('ROLLBACK TO SAVEPOINT insert_text_version');
          return refuse(INSTALLATION_TEXT_ERRORS.versionConflict);
        }

        await recordAdminAuditEvent(client, { ...auditEvent, outcome: ADMIN_AUDIT_OUTCOMES.succeeded });
        return { version: nextVersion };
      });
    } catch (error) {
      await recordAdminAuditEventBestEffort(pool, {
        ...auditEvent,
        outcome: ADMIN_AUDIT_OUTCOMES.failed,
        reasonCode: UNEXPECTED_ERROR_REASON
      }, logger);
      throw error;
    }

    if (outcome.refusal) {
      throw outcome.refusal;
    }
    return outcome;
  }

  // Publishes `content` as the next version, asking every account to
  // accept it again unless requiresAcceptance is false (#1250). Resolves to
  // { version, document } with the document as getDocument returns it.
  async function publishVersion({ adminUserId, documentKey, locale, content, changeReason, expectedVersion, requiresAcceptance = true }) {
    const { version } = await insertNextVersion({
      action: ADMIN_AUDIT_ACTIONS.institutionTextPublish,
      adminUserId,
      documentKey,
      locale,
      expectedVersion,
      content,
      changeReason,
      requiresAcceptance
    });
    return { version, document: await getDocument({ documentKey, locale }) };
  }

  // Returns the document to the bundled text, recording the bundled
  // revision auth-backend ships (#1250, V50). Resolves like publishVersion.
  async function resetToBundled({ adminUserId, documentKey, locale, expectedVersion, requiresAcceptance = true, bundledRevision }) {
    const { version } = await insertNextVersion({
      action: ADMIN_AUDIT_ACTIONS.institutionTextReset,
      adminUserId,
      documentKey,
      locale,
      expectedVersion,
      content: null,
      changeReason: null,
      requiresAcceptance,
      bundledRevision
    });
    return { version, document: await getDocument({ documentKey, locale }) };
  }

  return { listDocuments, getDocument, publishVersion, resetToBundled };
}

export default createInstallationTextsStore();
