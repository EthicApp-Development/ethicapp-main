// What accounts accepted of the installation's legal texts
// (user_text_acceptances, V50; epic #1245, #1250), for the management
// console: the acceptances of one account on its user page, and the figures
// of the texts pages (how many accounts are up to date, how many accepted
// each version, and how many a publication asks to accept).
//
// auth-backend writes the rows and asks at sign-in. Whether an account is up
// to date is decided in one place, the database's
// text_acceptance_is_current() (V50), which auth-backend's sign-in check
// calls too: an account is up to date when its latest acceptance of the
// document and locale is at or after the latest change that requires
// acceptance (a publication or return marked so, or a bundled revision
// raised while the bundled text applies).
//
// The function needs the bundled revision auth-backend ships, which the
// console reads from auth-backend (currentBundledIdentity, see
// services/authBackend.service.js), never from its own copies. When it
// cannot be read while the bundled text applies, the user page says the
// status is unknown and the figures leave the up-to-date count out, rather
// than guess.

// The documents auth-backend asks for at sign-in.
export const DOCUMENTS_ACCEPTED_AT_SIGN_IN = Object.freeze(['privacy', 'sign-up-notice']);

// The order the user page lists documents in.
const DOCUMENT_ORDER = Object.freeze(['privacy', 'sign-up-notice', 'terms', 'cookie-notice']);
const LOCALE_ORDER = Object.freeze(['es_CL', 'en_US']);
const TEXT_LOCALES = new Set(LOCALE_ORDER);

// Single-institution installations.
const INSTITUTION_ID = 1;

// An account's text locale from users.preferred_locale, with the canonical
// rule of AGENTS.md section 9 (as auth-backend's normalizePreferredLocale):
// `es` or `es_*`/`es-*` is es_CL, anything else en_US.
export const ACCOUNT_LOCALE_SQL = `
  CASE
    WHEN regexp_replace(lower(trim(coalesce(preferred_locale, ''))), '-', '_') = 'es'
      OR regexp_replace(lower(trim(coalesce(preferred_locale, ''))), '-', '_') LIKE 'es\\_%'
    THEN 'es_CL'
    ELSE 'en_US'
  END
`;

// Accounts that can sign in, and so are asked at their next sign-in.
const CAN_SIGN_IN_SQL = 'active = true AND email_confirmed = true';

// The revision passed to text_acceptance_is_current() while an installation
// text is in force, where the function does not read it.
const UNUSED_REVISION = 1;

export const TEXT_ACCEPTANCE_ERRORS = Object.freeze({
  invalidUserId: 'INVALID_USER_ID',
  userNotFound: 'USER_NOT_FOUND',
  invalidDocument: 'INVALID_DOCUMENT'
});

export class TextAcceptanceError extends Error {
  constructor(code) {
    super(code);
    this.name = 'TextAcceptanceError';
    this.code = code;
  }
}

// Mirrors auth-backend's normalizePreferredLocale.
export function accountLocale(preferredLocale) {
  const normalized = String(preferredLocale || '').trim().toLowerCase().replace('-', '_');
  return normalized === 'es' || normalized.startsWith('es_') ? 'es_CL' : 'en_US';
}

function isDocumentKey(value) {
  return DOCUMENT_ORDER.includes(value);
}

function toId(value) {
  // bigint arrives as a string; ids stay far below 2^53.
  return value === null || value === undefined ? null : Number(value);
}

function readDocument({ documentKey, locale }) {
  if (!isDocumentKey(documentKey) || !TEXT_LOCALES.has(locale)) {
    throw new TextAcceptanceError(TEXT_ACCEPTANCE_ERRORS.invalidDocument);
  }
}

// The deciding row of every document and locale that has one.
async function findEffectiveVersions(db) {
  const result = await db.query(
    `
      SELECT DISTINCT ON (document_key, locale)
        document_key, locale, id, version, content IS NULL AS bundled, requires_acceptance
      FROM institution_text_versions
      WHERE institution_id = $1
      ORDER BY document_key, locale, version DESC
    `,
    [INSTITUTION_ID]
  );

  return new Map(result.rows.map((row) => [
    `${row.document_key}/${row.locale}`,
    {
      versionId: toId(row.id),
      version: Number(row.version),
      bundled: row.bundled === true,
      requiresAcceptance: row.requires_acceptance !== false
    }
  ]));
}

const NO_ROW = Object.freeze({ versionId: null, version: null, bundled: true, requiresAcceptance: true });

// currentBundledIdentity, asked once per document and locale; a failure
// gives undefined (unknown).
function memoizedRevisions(currentBundledIdentity) {
  const revisions = new Map();
  return (documentKey, locale) => {
    const key = `${documentKey}/${locale}`;
    if (!revisions.has(key)) {
      revisions.set(key, Promise.resolve()
        .then(() => currentBundledIdentity(documentKey, locale))
        .then((identity) => (Number.isSafeInteger(identity?.revision) ? identity.revision : undefined), () => undefined));
    }
    return revisions.get(key);
  };
}

function compareDocuments(a, b) {
  return DOCUMENT_ORDER.indexOf(a.documentKey) - DOCUMENT_ORDER.indexOf(b.documentKey)
    || LOCALE_ORDER.indexOf(a.locale) - LOCALE_ORDER.indexOf(b.locale);
}

/**
 * The legal texts an account accepted, for its user page (mockup 05): the
 * latest acceptance of each document and locale, and whether the account is
 * up to date for it. The documents asked for at sign-in, in the account's
 * locale, are listed even without an acceptance.
 *
 * Each item: `{ documentKey, locale, accepted, effective, status }`, where
 * - `accepted` is `{ versionId, version, bundled, bundledRevision,
 *   bundledSha256, acceptedAt, context }` or null;
 * - `effective` is `{ versionId, version, bundled, requiresAcceptance,
 *   bundledRevision }`, the text in force (the shipped bundled revision
 *   while the bundled text applies, null when unknown);
 * - `status` is `current` (up to date under V50's rule), `pending` (asked
 *   for at the next sign-in), `outdated` (behind, but not asked for again:
 *   the terms of use, the cookie notice, or a locale the account no longer
 *   uses), or `unknown` (the bundled text applies and auth-backend could not
 *   say which revision it ships).
 *
 * @param {{ query: Function }} db
 * @param {number} userId
 * @param {{ currentBundledIdentity: (documentKey: string, locale: string) =>
 *   Promise<{ revision: number, sha256: string }> }} options
 * @returns {Promise<{ locale: string, acceptances: object[] }>}
 */
export async function listUserTextAcceptances(db, userId, { currentBundledIdentity }) {
  if (!Number.isSafeInteger(userId) || userId <= 0) {
    throw new TextAcceptanceError(TEXT_ACCEPTANCE_ERRORS.invalidUserId);
  }

  const userResult = await db.query('SELECT preferred_locale FROM users WHERE id = $1', [userId]);
  if (userResult.rowCount === 0) {
    throw new TextAcceptanceError(TEXT_ACCEPTANCE_ERRORS.userNotFound);
  }
  const locale = accountLocale(userResult.rows[0].preferred_locale);

  const acceptanceResult = await db.query(
    `
      SELECT DISTINCT ON (a.document_key, a.locale)
        a.document_key,
        a.locale,
        a.text_version_id,
        v.version,
        (a.text_version_id IS NULL OR v.content IS NULL) AS bundled,
        a.bundled_revision,
        a.bundled_sha256,
        a.accepted_at,
        a.context
      FROM user_text_acceptances a
      LEFT JOIN institution_text_versions v ON v.id = a.text_version_id
      WHERE a.user_id = $1
      ORDER BY a.document_key, a.locale, a.accepted_at DESC, a.id DESC
    `,
    [userId]
  );
  const effectiveVersions = await findEffectiveVersions(db);
  const revisionOf = memoizedRevisions(currentBundledIdentity);

  async function effectiveOf(documentKey, textLocale) {
    const effective = effectiveVersions.get(`${documentKey}/${textLocale}`) || NO_ROW;
    return { ...effective, bundledRevision: effective.bundled ? await revisionOf(documentKey, textLocale) : null };
  }

  // V50's rule; null when the shipped revision it needs is unknown.
  async function isCurrent(documentKey, textLocale, effective) {
    if (effective.bundledRevision === undefined) {
      return null;
    }
    const result = await db.query(
      'SELECT text_acceptance_is_current($1, $2, $3, $4) AS current',
      [userId, documentKey, textLocale, effective.bundledRevision ?? UNUSED_REVISION]
    );
    return result.rows[0]?.current === true;
  }

  const entries = acceptanceResult.rows.map((row) => ({ row, documentKey: row.document_key, locale: row.locale }));
  for (const documentKey of DOCUMENTS_ACCEPTED_AT_SIGN_IN) {
    if (!entries.some((entry) => entry.documentKey === documentKey && entry.locale === locale)) {
      entries.push({ row: null, documentKey, locale });
    }
  }

  const items = [];
  for (const { row, documentKey, locale: textLocale } of entries) {
    const effective = await effectiveOf(documentKey, textLocale);
    const askedAtSignIn = DOCUMENTS_ACCEPTED_AT_SIGN_IN.includes(documentKey) && textLocale === locale;
    const current = row ? await isCurrent(documentKey, textLocale, effective) : false;
    let status = askedAtSignIn ? 'pending' : 'outdated';
    if (current === true) {
      status = 'current';
    } else if (current === null) {
      status = 'unknown';
    }

    items.push({
      documentKey,
      locale: textLocale,
      accepted: row
        ? {
            versionId: toId(row.text_version_id),
            version: row.version === null ? null : Number(row.version),
            bundled: row.bundled === true,
            bundledRevision: row.bundled_revision === null ? null : Number(row.bundled_revision),
            bundledSha256: row.bundled_sha256 ? String(row.bundled_sha256).trim() : null,
            acceptedAt: new Date(row.accepted_at).toISOString(),
            context: row.context
          }
        : null,
      effective: { ...effective, bundledRevision: effective.bundledRevision ?? null },
      status
    });
  }

  return { locale, acceptances: items.sort(compareDocuments) };
}

/**
 * How many accounts publishing a new version of a document in a locale, or
 * returning it to the bundled text, asks to accept it at their next sign-in
 * when the change is marked as requiring acceptance (mockup 03): the
 * accounts that can sign in and use that locale. Null for a document that is
 * not asked for at sign-in (the terms of use, the cookie notice): its
 * confirmation must not say anyone will be asked. A minor change asks
 * nobody, and the confirmation then leaves the figure out.
 *
 * @param {{ query: Function }} db
 * @param {{ documentKey: string, locale: string }} document
 * @returns {Promise<number | null>}
 */
export async function countAccountsAskedToAccept(db, { documentKey, locale }) {
  readDocument({ documentKey, locale });

  if (!DOCUMENTS_ACCEPTED_AT_SIGN_IN.includes(documentKey)) {
    return null;
  }

  const result = await db.query(
    `
      SELECT count(*)::int AS accounts
      FROM users
      WHERE ${CAN_SIGN_IN_SQL}
        AND ${ACCOUNT_LOCALE_SQL} = $1
    `,
    [locale]
  );
  return Number(result.rows[0]?.accounts || 0);
}

/**
 * The acceptance figures of a document in a locale, for the version history
 * (mockup 04, "Aceptada por").
 *
 * - `askedAtSignIn`: whether the document is asked for at sign-in.
 * - `accountsAsked`: what countAccountsAskedToAccept returns; null when not
 *   asked.
 * - `upToDate`: of those accounts, how many are up to date under V50's rule
 *   (their latest acceptance is at or after the latest change that requires
 *   acceptance): the "41" of "41 of 58 accounts" on the version in force,
 *   whether that version asked for acceptance or not. Null when not asked,
 *   or when the bundled text applies and its shipped revision is unknown.
 * - `versions`: one item per institution_text_versions row, newest first:
 *   `{ versionId, version, bundled, requiresAcceptance, effective,
 *   acceptedBy }`, acceptedBy counting the accounts that accepted that exact
 *   row (at sign-up or at sign-in).
 * - `bundledWithoutVersion`: `{ acceptedBy }` for the bundled text accepted
 *   before the installation published anything (no row).
 *
 * @param {{ query: Function }} db
 * @param {{ documentKey: string, locale: string }} document
 * @param {{ currentBundledIdentity: (documentKey: string, locale: string) =>
 *   Promise<{ revision: number, sha256: string }> }} options
 */
export async function getVersionAcceptanceFigures(db, { documentKey, locale }, { currentBundledIdentity }) {
  readDocument({ documentKey, locale });

  const askedAtSignIn = DOCUMENTS_ACCEPTED_AT_SIGN_IN.includes(documentKey);
  const versionsResult = await db.query(
    `
      SELECT id, version, content IS NULL AS bundled, requires_acceptance
      FROM institution_text_versions
      WHERE institution_id = $1
        AND document_key = $2
        AND locale = $3
      ORDER BY version DESC
    `,
    [INSTITUTION_ID, documentKey, locale]
  );
  const countsResult = await db.query(
    `
      SELECT a.text_version_id, count(DISTINCT a.user_id)::int AS accepted_by
      FROM user_text_acceptances a
      WHERE a.document_key = $1
        AND a.locale = $2
      GROUP BY a.text_version_id
    `,
    [documentKey, locale]
  );
  const counts = new Map(countsResult.rows.map((row) => [toId(row.text_version_id), Number(row.accepted_by)]));

  let upToDate = null;
  if (askedAtSignIn) {
    const bundledInForce = versionsResult.rows.length === 0 || versionsResult.rows[0].bundled === true;
    let revision = UNUSED_REVISION;
    if (bundledInForce) {
      revision = await Promise.resolve()
        .then(() => currentBundledIdentity(documentKey, locale))
        .then((identity) => identity?.revision ?? null, () => null);
    }
    if (revision !== null) {
      const result = await db.query(
        `
          SELECT count(*)::int AS up_to_date
          FROM users
          WHERE ${CAN_SIGN_IN_SQL}
            AND ${ACCOUNT_LOCALE_SQL} = $2
            AND text_acceptance_is_current(id, $1, $2, $3)
        `,
        [documentKey, locale, revision]
      );
      upToDate = Number(result.rows[0]?.up_to_date || 0);
    }
  }

  return {
    askedAtSignIn,
    accountsAsked: askedAtSignIn ? await countAccountsAskedToAccept(db, { documentKey, locale }) : null,
    upToDate,
    versions: versionsResult.rows.map((row, index) => ({
      versionId: toId(row.id),
      version: Number(row.version),
      bundled: row.bundled === true,
      requiresAcceptance: row.requires_acceptance !== false,
      effective: index === 0,
      acceptedBy: counts.get(toId(row.id)) ?? 0
    })),
    bundledWithoutVersion: { acceptedBy: counts.get(null) ?? 0 }
  };
}
