// The bundled text of a document as the editor's starting point (#1249).
//
// A bundled text is a template (utils/legalTemplate.js, #1246): the auth
// frontend fills it with the installation's values from
// GET /api/auth/institution every time it shows it. An installation's text is
// shown as written, without that step, and only links to `https` and
// `mailto:` addresses (utils/legalMarkdown.js). So before the bundled text
// can be edited as an installation text:
//
// - the template is filled here, once, with the same values and fallbacks
//   the auth frontend uses, escaped with escapeMarkdownText; from then on the
//   text no longer follows changes to the institution's settings;
// - links to paths on the site (`/privacy`, `/terms`) are rewritten to the
//   absolute address of the auth frontend's page when the console is served
//   over https, which is then that page's public address. Otherwise they are
//   left as written; the editor warns about them, since they show as plain
//   text.

import { escapeMarkdownText } from '../../utils/legalMarkdown.js';
import { formatAnonymizationDates, renderLegalTemplate } from '../../utils/legalTemplate.js';

// What the auth frontend writes when a value is missing, in the text's own
// language: `legal.fallbacks` of auth-backend/frontend/src/i18n/locales/.
// src/utils/__tests__/legalCopies.test.js checks that they still match.
export const BUNDLED_TEXT_FALLBACKS = Object.freeze({
  es_CL: Object.freeze({
    institutionName: 'la institución operadora de esta instalación de EthicApp',
    privacyContact: 'el contacto institucional de protección de datos'
  }),
  en_US: Object.freeze({
    institutionName: 'the institution operating this EthicApp installation',
    privacyContact: 'the institution data privacy contact'
  })
});

// The auth frontend's base path (its router's basename).
const AUTH_BASE_PATH = '/auth';
// An inline link whose destination is a path on this site: one leading slash
// not followed by another slash or a backslash, as utils/legalMarkdown.js
// recognizes them.
const SITE_PATH_LINK = /\]\((\/(?![/\\])[^\s()]*)\)/gu;

function text(value) {
  return typeof value === 'string' ? value.trim() : '';
}

/**
 * The template values of a bundled text in `locale`, from the response of
 * GET /api/auth/institution (or null when it could not be read), escaped as
 * the auth frontend escapes them.
 *
 * @param {object | null} institution
 * @param {string} locale `es_CL` or `en_US`.
 * @returns {Record<string, string | boolean>}
 */
export function bundledTextVariables(institution, locale) {
  const fallbacks = BUNDLED_TEXT_FALLBACKS[locale] || BUNDLED_TEXT_FALLBACKS.en_US;
  const values = {
    institutionName: text(institution?.name) || fallbacks.institutionName,
    privacyContact: text(institution?.privacyContact) || fallbacks.privacyContact,
    anonymizationDates: formatAnonymizationDates(institution?.anonymizationDates, locale),
    aiServices: institution?.aiServices === true
  };

  return Object.fromEntries(Object.entries(values).map(([name, value]) => [
    name,
    typeof value === 'string' ? escapeMarkdownText(value) : value
  ]));
}

/**
 * The absolute address of the auth frontend for a page served at `origin`,
 * or '' when links to it would not be allowed in an installation text.
 *
 * @param {string} origin `window.location.origin`.
 * @returns {string}
 */
export function authBaseUrlFor(origin) {
  return typeof origin === 'string' && origin.startsWith('https://') ? `${origin}${AUTH_BASE_PATH}` : '';
}

/**
 * `markdown` with every link to a path on the site pointing to that path
 * under `authBaseUrl`. Unchanged when `authBaseUrl` is empty.
 *
 * @param {string} markdown
 * @param {string} authBaseUrl
 * @returns {string}
 */
export function rewriteSitePathLinks(markdown, authBaseUrl) {
  if (!authBaseUrl) {
    return markdown;
  }
  return markdown.replace(SITE_PATH_LINK, (_, path) => `](${authBaseUrl}${path})`);
}

/**
 * Whether `markdown` links to a path on the site, which an installation
 * text shows as plain text.
 *
 * @param {string} markdown
 * @returns {boolean}
 */
export function hasSitePathLinks(markdown) {
  SITE_PATH_LINK.lastIndex = 0;
  const found = SITE_PATH_LINK.test(markdown);
  SITE_PATH_LINK.lastIndex = 0;
  return found;
}

/**
 * The bundled Markdown of a document, ready to be edited and published as
 * the installation's text.
 *
 * @param {object} params
 * @param {string} params.markdown The bundled file, as content/bundledTexts.js loads it.
 * @param {string} params.locale The document's locale.
 * @param {object | null} params.institution GET /api/auth/institution, or null.
 * @param {string} [params.authBaseUrl] From authBaseUrlFor; '' leaves site links.
 * @returns {string}
 */
export function prepareBundledText({ markdown, locale, institution, authBaseUrl = '' }) {
  const filled = renderLegalTemplate(markdown, bundledTextVariables(institution, locale));
  return rewriteSitePathLinks(filled, authBaseUrl);
}
