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
import { DOCUMENTS_ACCEPTED_AT_SIGN_IN, isEffectiveText } from './text-acceptance-rules.js';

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

// The acceptance revision of each bundled file (see AGENTS.md, section 9):
// { [documentKey]: { [locale]: { revision, sha256 } } }. A maintainer raises
// a revision only when a bundled text changes in a way users must accept
// again; the stored sha256 makes a test fail on any change of the file until
// that choice is made.
export const ACCEPTANCE_REVISIONS_FILE = 'acceptance-revisions.json';

/**
 * The identity of each bundled file: `{ revision, sha256 }`, its acceptance
 * revision from the manifest and the SHA-256 (lowercase hex) of the file as
 * it ships, read once per document and locale. Rejects when the file or its
 * manifest entry cannot be read, so no acceptance is recorded without
 * knowing which bundled text it is.
 *
 * @param {{ contentRoot?: string, read?: (file: string) => Promise<Buffer> }} [options]
 * @returns {(documentKey: string, locale: string) => Promise<{ revision: number, sha256: string }>}
 */
export function createBundledTextIdentity({ contentRoot = BUNDLED_CONTENT_ROOT, read = readFile } = {}) {
  const identities = new Map();
  let manifest = null;

  function readManifest() {
    manifest ??= read(path.join(contentRoot, ACCEPTANCE_REVISIONS_FILE)).then((bytes) => JSON.parse(String(bytes)));
    manifest.catch(() => {
      manifest = null;
    });
    return manifest;
  }

  return function bundledTextIdentity(documentKey, locale) {
    const directory = BUNDLED_DIRECTORIES[documentKey];
    if (!directory) {
      return Promise.reject(new Error(`No bundled text for ${documentKey}`));
    }

    const key = `${documentKey}/${locale}`;
    if (!identities.has(key)) {
      const reading = Promise.all([
        read(path.join(contentRoot, directory, `${locale}.md`)),
        readManifest()
      ]).then(([bytes, revisions]) => {
        const revision = revisions?.[documentKey]?.[locale]?.revision;
        if (!Number.isSafeInteger(revision) || revision < 1) {
          throw new Error(`No acceptance revision for ${key}`);
        }
        return { revision, sha256: crypto.createHash('sha256').update(bytes).digest('hex') };
      });
      // A failed read is tried again next time.
      reading.catch(() => identities.delete(key));
      identities.set(key, reading);
    }
    return identities.get(key);
  };
}

const defaultBundledTextIdentity = createBundledTextIdentity();

/**
 * The effective text of a document in a locale (findEffectiveText), with
 * `bundledRevision` and `bundledSha256`, the identity of the bundled file
 * this release ships, while the bundled text applies (null for the
 * installation's text). Rejects when the bundled file cannot be read.
 */
export async function findCurrentText(db, documentKey, locale, { bundledTextIdentity = defaultBundledTextIdentity } = {}) {
  const effective = await findEffectiveText(db, documentKey, locale);
  const identity = effective.source === 'bundled' ? await bundledTextIdentity(documentKey, locale) : null;
  return {
    ...effective,
    bundledRevision: identity ? identity.revision : null,
    bundledSha256: identity ? identity.sha256 : null
  };
}

/**
 * Whether the account is up to date for a document and locale: the rule of
 * V50 (text_acceptance_is_current), with the bundled revision this release
 * ships.
 */
async function isUpToDate(db, { userId, documentKey, locale }, { bundledTextIdentity }) {
  const { revision } = await bundledTextIdentity(documentKey, locale);
  const result = await db.query(
    'SELECT text_acceptance_is_current($1, $2, $3, $4) AS current',
    [userId, documentKey, locale, revision]
  );
  return result.rows[0]?.current === true;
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
 * The documents of DOCUMENTS_ACCEPTED_AT_SIGN_IN for which the account, in
 * its locale, is not up to date (V50's rule: its latest acceptance is before
 * the latest change that requires acceptance), in that order. An account
 * without any acceptance (created by an administrator, or before
 * acceptances were recorded) gets every document. What it is asked to
 * accept is always the effective text.
 *
 * Each item is the effective text as findCurrentText returns it, with the
 * reason the administrator gave for the deciding row (`changeReason`, or
 * null) and the account's latest acceptance of the document in that locale
 * (`previousAcceptance`: `{ version, bundled, acceptedAt }`, or null).
 *
 * @param {{ query: Function }} db
 * @param {{ userId: number, locale: string }} account
 */
export async function findPendingTexts(db, { userId, locale }, { bundledTextIdentity = defaultBundledTextIdentity } = {}) {
  const acceptances = await findAcceptances(db, {
    userId,
    locale,
    documentKeys: [...DOCUMENTS_ACCEPTED_AT_SIGN_IN]
  });
  const pending = [];

  for (const documentKey of DOCUMENTS_ACCEPTED_AT_SIGN_IN) {
    if (await isUpToDate(db, { userId, documentKey, locale }, { bundledTextIdentity })) {
      continue;
    }

    const effective = await findCurrentText(db, documentKey, locale, { bundledTextIdentity });
    const ofDocument = acceptances.filter((acceptance) => acceptance.documentKey === documentKey);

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
 * bundled text, the revision and hash of the file this release ships are
 * stored with it.
 *
 * Throws TextChangedError when the shown text is not the effective one, and
 * rejects without recording when the bundled file cannot be read.
 *
 * @param {{ query: Function }} db A client inside the caller's transaction,
 *   or a pool.
 * @param {{ userId: number, shown: { documentKey: string, locale: string,
 *   versionId: number | null, source: string }, context: string }} acceptance
 * @param {{ bundledTextIdentity?: (documentKey: string, locale: string) =>
 *   Promise<{ revision: number, sha256: string }> }} [options]
 * @returns {Promise<{ id: number, acceptedAt: string }>}
 */
export async function acceptShownText(
  db,
  { userId, shown, context },
  { bundledTextIdentity = defaultBundledTextIdentity } = {}
) {
  const effective = await findCurrentText(db, shown.documentKey, shown.locale, { bundledTextIdentity });

  if (!isEffectiveText(shown, effective)) {
    throw new TextChangedError(shown.documentKey, shown.locale);
  }

  const result = await db.query(
    `
      INSERT INTO user_text_acceptances
        (user_id, document_key, locale, text_version_id, bundled_revision, bundled_sha256, context)
      VALUES ($1, $2, $3, $4, $5, $6, $7)
      RETURNING id, accepted_at
    `,
    [userId, shown.documentKey, shown.locale, effective.id, effective.bundledRevision, effective.bundledSha256, context]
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
