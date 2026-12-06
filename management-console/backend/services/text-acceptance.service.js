// What accounts accepted of the installation's legal texts
// (user_text_acceptances, V50; epic #1245, #1250), for the management
// console: the acceptances of one account on its user page, and the figures
// of the texts pages (how many accounts accepted each version, and how many
// a publication asks to accept).
//
// auth-backend writes the rows and decides at sign-in what an account must
// accept (auth-backend/services/text-acceptance-rules.js). The rule this
// module mirrors: an account must accept, at its next sign-in, the
// effective text of the privacy policy and of the sign-up notice in its
// preferred locale. The effective text is the latest
// institution_text_versions row of the document and locale (a return to the
// bundled text included), or no row at all; while the bundled text applies,
// it is also the bundled file this release ships, named by its SHA-256, so a
// release that changes the file asks again.
//
// The current hash comes from auth-backend (currentBundledHash, see
// services/authBackend.service.js), the one that asks users: the console
// never computes it on its own. When it cannot be read, the user page says
// the status is unknown and the figures leave the bundled text's count
// out, rather than guess.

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

// The deciding row of every document and locale that has one.
async function findEffectiveVersions(db) {
  const result = await db.query(
    `
      SELECT DISTINCT ON (document_key, locale)
        document_key, locale, id, version, content IS NULL AS bundled
      FROM institution_text_versions
      WHERE institution_id = $1
      ORDER BY document_key, locale, version DESC
    `,
    [INSTITUTION_ID]
  );

  return new Map(result.rows.map((row) => [
    `${row.document_key}/${row.locale}`,
    { versionId: toId(row.id), version: Number(row.version), bundled: row.bundled === true }
  ]));
}

const NO_ROW = Object.freeze({ versionId: null, version: null, bundled: true });

// currentBundledHash, asked once per document and locale; a failure gives
// undefined (unknown).
function memoizedHashes(currentBundledHash) {
  const hashes = new Map();
  return (documentKey, locale) => {
    const key = `${documentKey}/${locale}`;
    if (!hashes.has(key)) {
      hashes.set(key, Promise.resolve()
        .then(() => currentBundledHash(documentKey, locale))
        .then((hash) => hash ?? undefined, () => undefined));
    }
    return hashes.get(key);
  };
}

function compareDocuments(a, b) {
  return DOCUMENT_ORDER.indexOf(a.documentKey) - DOCUMENT_ORDER.indexOf(b.documentKey)
    || LOCALE_ORDER.indexOf(a.locale) - LOCALE_ORDER.indexOf(b.locale);
}

/**
 * The legal texts an account accepted, for its user page (mockup 05): the
 * latest acceptance of each document and locale, and whether it is the
 * effective version. The documents asked for at sign-in, in the account's
 * locale, are listed even without an acceptance.
 *
 * Each item: `{ documentKey, locale, accepted, effective, status }`, where
 * - `accepted` is `{ versionId, version, bundled, bundledSha256, acceptedAt,
 *   context }` or null;
 * - `effective` is `{ versionId, version, bundled, bundledSha256 }`, the
 *   hash being the current bundled file's while the bundled text applies;
 * - `status` is `current` (the effective text is accepted), `pending`
 *   (asked for at the next sign-in), `outdated` (an earlier text, which is
 *   not asked for again: the terms of use, the cookie notice, or a locale
 *   the account no longer uses), or `unknown` (the bundled text applies and
 *   its current hash could not be read from auth-backend).
 *
 * @param {{ query: Function }} db
 * @param {number} userId
 * @param {{ currentBundledHash: (documentKey: string, locale: string) => Promise<string | null> }} options
 * @returns {Promise<{ locale: string, acceptances: object[] }>}
 */
export async function listUserTextAcceptances(db, userId, { currentBundledHash }) {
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
  const hashOf = memoizedHashes(currentBundledHash);

  // The effective text of a document and locale, with the current bundled
  // hash while the bundled text applies (undefined when unknown).
  async function effectiveOf(documentKey, textLocale) {
    const effective = effectiveVersions.get(`${documentKey}/${textLocale}`) || NO_ROW;
    return { ...effective, bundledSha256: effective.bundled ? await hashOf(documentKey, textLocale) : null };
  }

  const acceptances = [];
  for (const row of acceptanceResult.rows) {
    const effective = await effectiveOf(row.document_key, row.locale);
    const accepted = {
      versionId: toId(row.text_version_id),
      version: row.version === null ? null : Number(row.version),
      bundled: row.bundled === true,
      bundledSha256: row.bundled_sha256 ? String(row.bundled_sha256).trim() : null,
      acceptedAt: new Date(row.accepted_at).toISOString(),
      context: row.context
    };
    const askedAtSignIn = DOCUMENTS_ACCEPTED_AT_SIGN_IN.includes(row.document_key) && row.locale === locale;
    let status = askedAtSignIn ? 'pending' : 'outdated';
    if (accepted.versionId === effective.versionId) {
      if (!effective.bundled || accepted.bundledSha256 === effective.bundledSha256) {
        status = 'current';
      } else if (effective.bundledSha256 === undefined) {
        status = 'unknown';
      }
    }
    acceptances.push({
      documentKey: row.document_key,
      locale: row.locale,
      accepted,
      effective: { ...effective, bundledSha256: effective.bundledSha256 ?? null },
      status
    });
  }

  for (const documentKey of DOCUMENTS_ACCEPTED_AT_SIGN_IN) {
    if (!acceptances.some((item) => item.documentKey === documentKey && item.locale === locale)) {
      const effective = await effectiveOf(documentKey, locale);
      acceptances.push({
        documentKey,
        locale,
        accepted: null,
        effective: { ...effective, bundledSha256: effective.bundledSha256 ?? null },
        status: 'pending'
      });
    }
  }

  return { locale, acceptances: acceptances.sort(compareDocuments) };
}

function readDocument({ documentKey, locale }) {
  if (!isDocumentKey(documentKey) || !TEXT_LOCALES.has(locale)) {
    throw new TextAcceptanceError(TEXT_ACCEPTANCE_ERRORS.invalidDocument);
  }
}

/**
 * How many accounts publishing a new version of a document in a locale asks
 * to accept it at their next sign-in, for the publish confirmation (mockup
 * 03): the accounts that can sign in and use that locale. Null for a
 * document that is not asked for at sign-in (the terms of use, the cookie
 * notice): its confirmation must not say anyone will be asked.
 *
 * The same figure applies to a return to the bundled text. A publication
 * or a return asks every one of them, so the figure needs no hash.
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
 * How many accounts accepted each version of a document in a locale, for
 * the version history (mockup 04, "Aceptada por").
 *
 * - `askedAtSignIn`: whether the document is asked for at sign-in; when it
 *   is not, the history shows the counts without "of N".
 * - `accountsAsked`: what countAccountsAskedToAccept returns, the N of
 *   "41 of 58 accounts" for the effective version; null when not asked.
 * - `versions`: one item per institution_text_versions row of the document
 *   and locale, newest first: `{ versionId, version, bundled, effective,
 *   acceptedBy, acceptedByAccountsAsked }`. `acceptedBy` counts every
 *   account that ever accepted that version; `acceptedByAccountsAsked` only
 *   those counted in `accountsAsked`, so the effective version reads
 *   "acceptedByAccountsAsked of accountsAsked".
 * - `bundledWithoutVersion`: `{ acceptedBy, acceptedByAccountsAsked }` for
 *   the bundled text accepted before the installation published anything
 *   (no row), which is the effective text while `versions` is empty.
 * - `bundledSha256`: the current bundled file's hash while the bundled text
 *   applies, else null.
 *
 * While the bundled text applies (no row, or a return to it in force), its
 * counts are of the acceptances of the current bundled file only: an
 * account that accepted the file of an earlier release is asked again. They
 * are null when that hash cannot be read from auth-backend. Earlier rows
 * count every acceptance of the row, whatever bundled file it was.
 *
 * @param {{ query: Function }} db
 * @param {{ documentKey: string, locale: string }} document
 * @param {{ currentBundledHash: (documentKey: string, locale: string) => Promise<string | null> }} options
 */
export async function getVersionAcceptanceFigures(db, { documentKey, locale }, { currentBundledHash }) {
  readDocument({ documentKey, locale });

  const askedAtSignIn = DOCUMENTS_ACCEPTED_AT_SIGN_IN.includes(documentKey);
  const versionsResult = await db.query(
    `
      SELECT id, version, content IS NULL AS bundled
      FROM institution_text_versions
      WHERE institution_id = $1
        AND document_key = $2
        AND locale = $3
      ORDER BY version DESC
    `,
    [INSTITUTION_ID, documentKey, locale]
  );
  const bundledInForce = versionsResult.rows.length === 0 || versionsResult.rows[0].bundled === true;
  let bundledSha256 = null;
  let hashUnknown = false;
  if (bundledInForce) {
    try {
      bundledSha256 = (await currentBundledHash(documentKey, locale)) ?? null;
    } catch {
      bundledSha256 = null;
    }
    hashUnknown = bundledSha256 === null;
  }

  const askedFilter = `
    u.active = true
    AND u.email_confirmed = true
    AND ${ACCOUNT_LOCALE_SQL.replaceAll('preferred_locale', 'u.preferred_locale')} = $2
  `;
  const countsResult = await db.query(
    `
      SELECT
        a.text_version_id,
        count(DISTINCT a.user_id)::int AS accepted_by,
        count(DISTINCT a.user_id) FILTER (WHERE ${askedFilter})::int AS accepted_by_accounts_asked,
        count(DISTINCT a.user_id) FILTER (WHERE a.bundled_sha256 = $3)::int AS accepted_current,
        count(DISTINCT a.user_id) FILTER (WHERE a.bundled_sha256 = $3 AND ${askedFilter})::int
          AS accepted_current_by_accounts_asked
      FROM user_text_acceptances a
      INNER JOIN users u ON u.id = a.user_id
      WHERE a.document_key = $1
        AND a.locale = $2
      GROUP BY a.text_version_id
    `,
    [documentKey, locale, bundledSha256]
  );

  const counts = new Map(countsResult.rows.map((row) => [toId(row.text_version_id), {
    all: { acceptedBy: Number(row.accepted_by), acceptedByAccountsAsked: Number(row.accepted_by_accounts_asked) },
    current: {
      acceptedBy: Number(row.accepted_current),
      acceptedByAccountsAsked: Number(row.accepted_current_by_accounts_asked)
    }
  }]));
  const none = { acceptedBy: 0, acceptedByAccountsAsked: 0 };
  const unknown = { acceptedBy: null, acceptedByAccountsAsked: null };

  // The counts of a row; for the bundled text in force, of its current file.
  function countsOf(versionId, inForceBundled) {
    if (inForceBundled && hashUnknown) {
      return unknown;
    }
    const row = counts.get(versionId);
    if (!row) {
      return none;
    }
    return inForceBundled ? row.current : row.all;
  }

  return {
    askedAtSignIn,
    accountsAsked: askedAtSignIn ? await countAccountsAskedToAccept(db, { documentKey, locale }) : null,
    bundledSha256,
    versions: versionsResult.rows.map((row, index) => ({
      versionId: toId(row.id),
      version: Number(row.version),
      bundled: row.bundled === true,
      effective: index === 0,
      ...countsOf(toId(row.id), index === 0 && row.bundled === true)
    })),
    bundledWithoutVersion: countsOf(null, versionsResult.rows.length === 0)
  };
}
