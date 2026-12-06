// What the auth frontend tells auth-backend about the legal texts a person
// accepted (epic #1245, #1250), and how the acceptance screen words itself.
// auth-backend checks every claim against the effective text and records
// nothing it cannot identify.

// The documents the sign-up form has the person accept, as
// auth-backend/services/text-acceptance-rules.js lists them.
export const SIGN_UP_DOCUMENT_KEYS = Object.freeze(['privacy', 'terms', 'sign-up-notice']);

/**
 * The text a page showed, as auth-backend reads it, or null when the version
 * is not known: still loading, `fallback` (the request for the text failed
 * and the bundled file was shown without knowing which version applies), or
 * a bundled text without the revision and hash of its file. An acceptance is never sent
 * for an unknown version.
 *
 * @param {string} documentKey
 * @param {string} locale
 * @param {import('./effectiveText').EffectiveText | { status: 'loading' }} text
 * @returns {{ document_key: string, locale: string, version_id: number | null,
 *   source: 'installation' | 'bundled', bundled_revision: number | null,
 *   bundled_sha256: string | null } | null}
 */
export function shownText(documentKey, locale, text) {
  if (!text || (text.status !== 'installation' && text.status !== 'bundled')) {
    return null;
  }
  if (text.status === 'bundled' && !(text.bundledSha256 && text.bundledRevision)) {
    return null;
  }

  return {
    document_key: documentKey,
    locale,
    version_id: text.id ?? null,
    source: text.status,
    bundled_revision: text.status === 'bundled' ? text.bundledRevision : null,
    bundled_sha256: text.status === 'bundled' ? text.bundledSha256 : null
  };
}

/**
 * Whether the sign-up form can be sent: `ready` once every text it has the
 * person accept is known, `loading` before, and `unavailable` when any of
 * them failed to load, which the form says, asking to reload.
 *
 * @param {Array<{ status: string }>} texts
 * @returns {'ready' | 'loading' | 'unavailable'}
 */
export function signUpTextsStatus(texts) {
  if (texts.some((text) => text.status === 'fallback')) {
    return 'unavailable';
  }
  if (texts.some((text) => text.status === 'loading')) {
    return 'loading';
  }
  return 'ready';
}

/**
 * The texts a sign-up accepted, for POST /register's `accepted_texts`, or
 * null while any is unknown.
 *
 * @param {string} locale
 * @param {Record<string, { status: string, id?: number | null }>} textsByDocument
 */
export function signUpAcceptedTexts(locale, textsByDocument) {
  const accepted = SIGN_UP_DOCUMENT_KEYS.map((documentKey) => shownText(documentKey, locale, textsByDocument[documentKey]));
  return accepted.every(Boolean) ? accepted : null;
}

/**
 * How the acceptance screen introduces a document:
 * - `updated`: the account accepted an earlier version (mockup 07);
 * - `firstSignIn`: the first sign-in of an account an administrator created
 *   (mockup 08);
 * - `required`: no earlier acceptance otherwise, as for accounts that
 *   existed before acceptances were recorded.
 *
 * @param {{ previousAcceptance: object | null }} document
 * @param {{ firstSignIn: boolean, createdByAdministrator: boolean }} step
 * @returns {'updated' | 'firstSignIn' | 'required'}
 */
export function acceptanceVariant(document, step) {
  if (document.previousAcceptance) {
    return 'updated';
  }
  return step.firstSignIn && step.createdByAdministrator ? 'firstSignIn' : 'required';
}

/**
 * The acceptance step's document as useEffectiveText would give it, for the
 * renderer: the installation's text as written, or the bundled file to load.
 *
 * @param {{ source: string, content: string | null, id: number | null,
 *   version: number | null, publishedAt: string | null }} document
 * @param {string | null} bundledMarkdown The bundled file, once loaded.
 */
export function acceptanceText(document, bundledMarkdown) {
  if (document.source === 'installation') {
    return {
      status: 'installation',
      markdown: document.content,
      bundled: false,
      id: document.id,
      version: document.version,
      publishedAt: document.publishedAt,
      bundledRevision: null,
      bundledSha256: null
    };
  }

  return {
    status: bundledMarkdown === null ? 'loading' : 'bundled',
    markdown: bundledMarkdown ?? '',
    bundled: true,
    id: document.id,
    version: document.version,
    publishedAt: document.publishedAt,
    bundledRevision: document.bundledRevision ?? null,
    bundledSha256: document.bundledSha256 ?? null
  };
}
