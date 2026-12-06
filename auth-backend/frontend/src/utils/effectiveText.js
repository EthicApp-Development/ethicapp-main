// Decides which text of a document the auth frontend shows (epic #1245): the
// installation's published text when GET /api/auth/texts/:documentKey/:locale
// returns one, the bundled file otherwise. With no installation text, or when
// the endpoint fails or answers something unexpected, the page shows exactly
// what it showed before installation texts existed.

/**
 * @typedef {object} EffectiveText
 * @property {'installation' | 'bundled' | 'fallback'} status
 *   `installation`: the installation's text. `bundled`: the endpoint said the
 *   bundled text applies. `fallback`: the endpoint failed or answered
 *   something unexpected, so the bundled text is shown without knowing which
 *   version applies.
 * @property {string} markdown The Markdown to render. A bundled text still
 *   needs utils/legalTemplate.js; an installation's text is shown as written.
 * @property {boolean} bundled Whether `markdown` is the bundled file, which
 *   may hold template directives and links to paths on this site.
 * @property {number | null} id The institution_text_versions row that decides
 *   the text: the installation's version, or the return to the bundled text.
 *   null when no row exists, and for `fallback`.
 * @property {number | null} version That row's version number.
 * @property {string | null} publishedAt When that row was published (ISO 8601).
 * @property {number | null} bundledRevision For `bundled`, the acceptance
 *   revision of the bundled file auth-backend ships (#1250); null otherwise.
 * @property {string | null} bundledSha256 For `bundled`, the SHA-256 of that
 *   file. An acceptance sends both back; null otherwise, and for `fallback`.
 */

const SHA256_HEX = /^[0-9a-f]{64}$/;

function isPositiveInteger(value) {
  return Number.isSafeInteger(value) && value > 0;
}

// The version identity of a response, or null when the response names none
// or names it incompletely.
function versionIdentity(response) {
  if (response.id === null && response.version === null) {
    return { id: null, version: null, publishedAt: null };
  }
  if (!isPositiveInteger(response.id) || !isPositiveInteger(response.version)) {
    return null;
  }
  return {
    id: response.id,
    version: response.version,
    publishedAt: typeof response.publishedAt === 'string' ? response.publishedAt : null
  };
}

// What the endpoint answered, if it is a well-formed answer for this
// document and locale; null otherwise.
function readResponse(response, documentKey, locale) {
  if (!response || typeof response !== 'object'
    || response.documentKey !== documentKey || response.locale !== locale) {
    return null;
  }
  const identity = versionIdentity(response);
  if (!identity) {
    return null;
  }
  if (response.source === 'installation') {
    const hasText = typeof response.content === 'string' && response.content.trim() !== '';
    return hasText && identity.id !== null ? { ...identity, content: response.content } : null;
  }
  if (response.source === 'bundled' && response.content === null) {
    const identified = typeof response.bundledSha256 === 'string' && SHA256_HEX.test(response.bundledSha256)
      && Number.isSafeInteger(response.bundledRevision) && response.bundledRevision >= 1;
    return {
      ...identity,
      content: null,
      bundledRevision: identified ? response.bundledRevision : null,
      bundledSha256: identified ? response.bundledSha256 : null
    };
  }
  return null;
}

/**
 * @param {object} params
 * @param {string} params.documentKey `privacy`, `terms`, `cookie-notice` or
 *   `sign-up-notice`.
 * @param {string} params.locale `es_CL` or `en_US`.
 * @param {(documentKey: string, locale: string) => Promise<unknown>} params.fetchText
 *   Asks the endpoint.
 * @param {(documentKey: string, locale: string) => Promise<string>} params.loadBundled
 *   Loads the bundled file.
 * @returns {Promise<EffectiveText>}
 */
export async function resolveEffectiveText({ documentKey, locale, fetchText, loadBundled }) {
  let answer = null;
  try {
    answer = readResponse(await fetchText(documentKey, locale), documentKey, locale);
  } catch {
    answer = null;
  }

  if (answer?.content) {
    return {
      status: 'installation',
      markdown: answer.content,
      bundled: false,
      id: answer.id,
      version: answer.version,
      publishedAt: answer.publishedAt,
      bundledRevision: null,
      bundledSha256: null
    };
  }

  const markdown = await loadBundled(documentKey, locale);
  return {
    status: answer ? 'bundled' : 'fallback',
    markdown,
    bundled: true,
    id: answer ? answer.id : null,
    version: answer ? answer.version : null,
    publishedAt: answer ? answer.publishedAt : null,
    bundledRevision: answer ? answer.bundledRevision : null,
    bundledSha256: answer ? answer.bundledSha256 : null
  };
}
