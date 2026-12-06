// The record of which legal texts an account accepted (user_text_acceptances,
// V50), and the sign-in check built on it (epic #1245, #1250).
//
// Every function takes the database to use, a pool or a client inside a
// transaction, as its first argument.

import crypto from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { findEffectiveText } from './institution-texts.js';
import {
  DOCUMENTS_ACCEPTED_AT_SIGN_IN,
  acceptsEffectiveVersion,
  isEffectiveText
} from './text-acceptance-rules.js';

const SERVICE_DIRECTORY = path.dirname(fileURLToPath(import.meta.url));

// The bundled texts ship with the auth frontend, in the same image as this
// service (frontend/src/content/bundledTexts.js reads the same files).
export const BUNDLED_CONTENT_ROOT = path.join(SERVICE_DIRECTORY, '..', 'frontend', 'src', 'content');

const BUNDLED_DIRECTORIES = Object.freeze({
  privacy: 'legal/privacy',
  terms: 'legal/terms',
  'cookie-notice': 'notices/cookie',
  'sign-up-notice': 'notices/sign-up'
});

/**
 * Refused acceptance: the text the client showed is no longer the effective
 * one, or never was.
 */
export class TextChangedError extends Error {
  constructor(documentKey, locale) {
    super(`The effective text of ${documentKey} (${locale}) is not the one shown.`);
    this.name = 'TextChangedError';
    this.documentKey = documentKey;
    this.locale = locale;
  }
}

/**
 * The SHA-256 (lowercase hex) of each bundled file, read once per document
 * and locale. A file that cannot be read rejects, so no acceptance is
 * recorded without knowing which bundled text it is.
 *
 * @param {{ contentRoot?: string, read?: (file: string) => Promise<Buffer> }} [options]
 * @returns {(documentKey: string, locale: string) => Promise<string>}
 */
export function createBundledTextHasher({ contentRoot = BUNDLED_CONTENT_ROOT, read = readFile } = {}) {
  const hashes = new Map();

  return function hashBundledText(documentKey, locale) {
    const directory = BUNDLED_DIRECTORIES[documentKey];
    if (!directory) {
      return Promise.reject(new Error(`No bundled text for ${documentKey}`));
    }

    const key = `${documentKey}/${locale}`;
    if (!hashes.has(key)) {
      const hashing = read(path.join(contentRoot, directory, `${locale}.md`))
        .then((bytes) => crypto.createHash('sha256').update(bytes).digest('hex'));
      // A failed read is tried again next time.
      hashing.catch(() => hashes.delete(key));
      hashes.set(key, hashing);
    }
    return hashes.get(key);
  };
}

const defaultHashBundledText = createBundledTextHasher();

/**
 * The effective text of a document in a locale (findEffectiveText), with
 * `bundledSha256`: the hash of the bundled file this release ships while the
 * bundled text applies, null for the installation's text. Rejects when the
 * bundled file cannot be read.
 */
export async function findCurrentText(db, documentKey, locale, { hashBundledText = defaultHashBundledText } = {}) {
  const effective = await findEffectiveText(db, documentKey, locale);
  return {
    ...effective,
    bundledSha256: effective.source === 'bundled' ? await hashBundledText(documentKey, locale) : null
  };
}

/**
 * An account's acceptances of some documents in a locale, latest first.
 *
 * @returns {Promise<Array<{ documentKey: string, textVersionId: number | null,
 *   version: number | null, bundled: boolean, acceptedAt: string }>>}
 */
async function findAcceptances(db, { userId, locale, documentKeys }) {
  const result = await db.query(
    `
      SELECT
        a.document_key,
        a.text_version_id,
        v.version,
        (a.text_version_id IS NULL OR v.content IS NULL) AS bundled,
        a.bundled_sha256,
        a.accepted_at
      FROM user_text_acceptances a
      LEFT JOIN institution_text_versions v ON v.id = a.text_version_id
      WHERE a.user_id = $1
        AND a.locale = $2
        AND a.document_key = ANY($3::varchar[])
      ORDER BY a.accepted_at DESC, a.id DESC
    `,
    [userId, locale, documentKeys]
  );

  return result.rows.map((row) => ({
    documentKey: row.document_key,
    // bigint arrives as a string; ids stay far below 2^53.
    textVersionId: row.text_version_id === null ? null : Number(row.text_version_id),
    version: row.version === null ? null : Number(row.version),
    bundled: row.bundled === true,
    bundledSha256: row.bundled_sha256 ? String(row.bundled_sha256).trim() : null,
    acceptedAt: new Date(row.accepted_at).toISOString()
  }));
}

async function findChangeReason(db, textVersionId) {
  if (textVersionId === null) {
    return null;
  }

  const result = await db.query(
    'SELECT change_reason FROM institution_text_versions WHERE id = $1',
    [textVersionId]
  );
  return result.rows[0]?.change_reason ?? null;
}

/**
 * The documents of DOCUMENTS_ACCEPTED_AT_SIGN_IN whose effective text, in
 * the account's locale, the account has not accepted, in that order: a new
 * publication, a return to the bundled text, or a bundled file changed by a
 * release. An account without any acceptance (created by an administrator,
 * or before acceptances were recorded) gets every document.
 *
 * Each item is the effective text as findCurrentText returns it, with the
 * reason the administrator gave for the deciding row (`changeReason`, or
 * null) and the account's latest acceptance of the document in that locale
 * (`previousAcceptance`: `{ version, bundled, acceptedAt }`, or null).
 *
 * @param {{ query: Function }} db
 * @param {{ userId: number, locale: string }} account
 */
export async function findPendingTexts(db, { userId, locale }, { hashBundledText = defaultHashBundledText } = {}) {
  const acceptances = await findAcceptances(db, {
    userId,
    locale,
    documentKeys: [...DOCUMENTS_ACCEPTED_AT_SIGN_IN]
  });
  const pending = [];

  for (const documentKey of DOCUMENTS_ACCEPTED_AT_SIGN_IN) {
    const effective = await findCurrentText(db, documentKey, locale, { hashBundledText });
    const ofDocument = acceptances.filter((acceptance) => acceptance.documentKey === documentKey);

    if (ofDocument.some((acceptance) => acceptsEffectiveVersion(acceptance, effective))) {
      continue;
    }

    const latest = ofDocument[0];
    pending.push({
      ...effective,
      changeReason: await findChangeReason(db, effective.id),
      previousAcceptance: latest
        ? { version: latest.version, bundled: latest.bundled, acceptedAt: latest.acceptedAt }
        : null
    });
  }

  return pending;
}

/**
 * Records that the account accepted the text it was shown, after checking
 * that the text is the effective one, the bundled file included. For the
 * bundled text, the hash of the file this release ships is stored with it.
 *
 * Throws TextChangedError when the shown text is not the effective one, and
 * rejects without recording when the bundled file cannot be read.
 *
 * @param {{ query: Function }} db A client inside the caller's transaction,
 *   or a pool.
 * @param {{ userId: number, shown: { documentKey: string, locale: string,
 *   versionId: number | null, source: string }, context: string }} acceptance
 * @param {{ hashBundledText?: (documentKey: string, locale: string) => Promise<string> }} [options]
 * @returns {Promise<{ id: number, acceptedAt: string }>}
 */
export async function acceptShownText(
  db,
  { userId, shown, context },
  { hashBundledText = defaultHashBundledText } = {}
) {
  const effective = await findCurrentText(db, shown.documentKey, shown.locale, { hashBundledText });

  if (!isEffectiveText(shown, effective)) {
    throw new TextChangedError(shown.documentKey, shown.locale);
  }

  const { bundledSha256 } = effective;

  const result = await db.query(
    `
      INSERT INTO user_text_acceptances
        (user_id, document_key, locale, text_version_id, bundled_sha256, context)
      VALUES ($1, $2, $3, $4, $5, $6)
      RETURNING id, accepted_at
    `,
    [userId, shown.documentKey, shown.locale, effective.id, bundledSha256, context]
  );

  const row = result.rows[0] || {};
  return { id: Number(row.id), acceptedAt: row.accepted_at ? new Date(row.accepted_at).toISOString() : null };
}

/**
 * Whether the management console's audit log records that an administrator
 * created the account (#1170). Only the wording of the acceptance screen
 * depends on it; the audit row is written on a best-effort basis, so a
 * missing row only means the screen does not say who created the account.
 */
export async function wasCreatedByAdministrator(db, userId) {
  const result = await db.query(
    `
      SELECT 1
      FROM admin_audit_events
      WHERE target_user_id = $1
        AND action = 'account.create'
        AND outcome = 'succeeded'
      LIMIT 1
    `,
    [userId]
  );
  return result.rowCount > 0;
}
