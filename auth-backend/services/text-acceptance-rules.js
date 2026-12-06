// Which legal texts an account accepts, and when (epic #1245, #1250). Pure
// rules, without database access; services/text-acceptance.js applies them.

import { isTextDocumentKey, isTextLocale } from './institution-texts.js';

// The documents an account must have accepted, in their effective version,
// before a sign-in lets it into the applications. The management console's
// texts page tells the administrator the same: publishing a new version of
// the privacy policy or of the sign-up notice asks every account to accept
// it at its next sign-in. The terms of use and the cookie notice are not
// asked for again. Listed in the order the acceptance screen shows them.
export const DOCUMENTS_ACCEPTED_AT_SIGN_IN = Object.freeze(['privacy', 'sign-up-notice']);

// The documents the sign-up form has the person accept: its checkbox names
// the privacy policy and the terms of use, above it is the sign-up notice.
export const DOCUMENTS_ACCEPTED_AT_SIGN_UP = Object.freeze(['privacy', 'terms', 'sign-up-notice']);

// Where an acceptance was given (user_text_acceptances.context).
export const ACCEPTANCE_CONTEXTS = Object.freeze({
  signUp: 'sign_up',
  signIn: 'sign_in'
});

const TEXT_SOURCES = new Set(['installation', 'bundled']);
const SHA256_HEX = /^[0-9a-f]{64}$/;

/**
 * The text a client says it showed, as it read it from
 * GET /api/auth/texts/:documentKey/:locale or from the acceptance step: the
 * document and locale, the institution_text_versions id that decided the
 * text (null when no row exists), whether the installation's text or the
 * bundled one was shown, and for the bundled text the SHA-256 of the file
 * that auth-backend reported with it. A client whose request for the text
 * failed showed the bundled file without knowing the version, and sends
 * nothing: it never gets here.
 *
 * @param {unknown} value `{ document_key, locale, version_id, source,
 *   bundled_sha256 }`.
 * @returns {{ documentKey: string, locale: string, versionId: number | null,
 *   source: 'installation' | 'bundled', bundledSha256: string | null } | null}
 *   null when malformed.
 */
export function readShownText(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }

  const documentKey = value.document_key;
  const locale = value.locale;
  const versionId = value.version_id;
  const source = value.source;
  const bundledSha256 = value.bundled_sha256 ?? null;

  if (!isTextDocumentKey(documentKey) || !isTextLocale(locale) || !TEXT_SOURCES.has(source)) {
    return null;
  }

  if (versionId !== null && !(Number.isSafeInteger(versionId) && versionId > 0)) {
    return null;
  }

  // The installation's text always has a row; the bundled text is named by
  // the hash of its file.
  if (source === 'installation' && (versionId === null || bundledSha256 !== null)) {
    return null;
  }
  if (source === 'bundled' && !(typeof bundledSha256 === 'string' && SHA256_HEX.test(bundledSha256))) {
    return null;
  }

  return { documentKey, locale, versionId, source, bundledSha256 };
}

/**
 * The texts a sign-up accepted: exactly one per document of
 * DOCUMENTS_ACCEPTED_AT_SIGN_UP, all in the locale of the new account.
 *
 * @param {unknown} value The request's `accepted_texts`.
 * @param {string} locale The new account's preferred locale.
 * @returns {ReturnType<typeof readShownText>[] | null} In the order of
 *   DOCUMENTS_ACCEPTED_AT_SIGN_UP, or null when any is missing, repeated,
 *   malformed or in another locale.
 */
export function readSignUpTexts(value, locale) {
  if (!Array.isArray(value) || value.length !== DOCUMENTS_ACCEPTED_AT_SIGN_UP.length) {
    return null;
  }

  const shownTexts = value.map(readShownText);
  if (shownTexts.some((shown) => !shown || shown.locale !== locale)) {
    return null;
  }

  const byDocument = new Map(shownTexts.map((shown) => [shown.documentKey, shown]));
  if (byDocument.size !== DOCUMENTS_ACCEPTED_AT_SIGN_UP.length) {
    return null;
  }

  const ordered = DOCUMENTS_ACCEPTED_AT_SIGN_UP.map((documentKey) => byDocument.get(documentKey));
  return ordered.every(Boolean) ? ordered : null;
}

/**
 * Whether the shown text is the effective one: the same deciding row (or
 * none), the same source and, for the bundled text, the same file. A text
 * published, a return to the bundled text, or a release that changed the
 * bundled file after the page loaded makes it differ.
 *
 * @param {{ versionId: number | null, source: string, bundledSha256: string | null }} shown
 * @param {{ id: number | null, source: string, bundledSha256: string | null }} effective
 *   As services/text-acceptance.js findCurrentText returns it.
 */
export function isEffectiveText(shown, effective) {
  return shown.versionId === effective.id
    && shown.source === effective.source
    && (effective.source !== 'bundled' || shown.bundledSha256 === effective.bundledSha256);
}

/**
 * Whether an acceptance is of the effective text of its document: the same
 * institution_text_versions row (or none when no row exists) and, while the
 * bundled text applies, the same bundled file. Any change of the effective
 * text asks again: a publication, a return to the bundled text, and a
 * release that changes the bundled file (maintainer's decision, epic #1245).
 * The hash is of the file before the institution's values are filled in, so
 * a change of the institution's name or contact asks nothing.
 *
 * @param {{ textVersionId: number | null, bundledSha256: string | null }} acceptance
 * @param {{ id: number | null, source: string, bundledSha256: string | null }} effective
 */
export function acceptsEffectiveVersion(acceptance, effective) {
  return acceptance.textVersionId === effective.id
    && (effective.source !== 'bundled' || acceptance.bundledSha256 === effective.bundledSha256);
}
