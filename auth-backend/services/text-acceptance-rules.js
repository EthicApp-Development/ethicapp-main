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

/**
 * The text a client says it showed, as it read it from
 * GET /api/auth/texts/:documentKey/:locale or from the acceptance step: the
 * document and locale, the institution_text_versions id that decided the
 * text (null when no row exists), and whether the installation's text or the
 * bundled one was shown. A client whose request for the text failed showed
 * the bundled file without knowing the version, and sends nothing: it never
 * gets here.
 *
 * @param {unknown} value `{ document_key, locale, version_id, source }`.
 * @returns {{ documentKey: string, locale: string, versionId: number | null,
 *   source: 'installation' | 'bundled' } | null} null when malformed.
 */
export function readShownText(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }

  const documentKey = value.document_key;
  const locale = value.locale;
  const versionId = value.version_id;
  const source = value.source;

  if (!isTextDocumentKey(documentKey) || !isTextLocale(locale) || !TEXT_SOURCES.has(source)) {
    return null;
  }

  if (versionId !== null && !(Number.isSafeInteger(versionId) && versionId > 0)) {
    return null;
  }

  // The installation's text always has a row.
  if (source === 'installation' && versionId === null) {
    return null;
  }

  return { documentKey, locale, versionId, source };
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
 * none) and the same source. A text published, or a return to the bundled
 * text, after the page loaded makes it differ.
 *
 * @param {{ versionId: number | null, source: string }} shown
 * @param {{ id: number | null, source: string }} effective As
 *   services/institution-texts.js findEffectiveText returns it.
 */
export function isEffectiveText(shown, effective) {
  return shown.versionId === effective.id && shown.source === effective.source;
}

/**
 * Whether an acceptance is of the effective version of its document: the
 * same institution_text_versions row, or none when no row exists. A release
 * that changes a bundled file does not make an earlier acceptance of the
 * bundled text outdated; only a publication or a return to the bundled text
 * in the management console does (see V50).
 *
 * @param {{ textVersionId: number | null }} acceptance
 * @param {{ id: number | null }} effective
 */
export function acceptsEffectiveVersion(acceptance, effective) {
  return acceptance.textVersionId === effective.id;
}
