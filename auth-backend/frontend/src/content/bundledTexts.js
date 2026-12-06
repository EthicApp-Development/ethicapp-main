import { DEFAULT_LOCALE } from '../i18n/languages';

// The texts that ship with EthicApp, one Markdown file per document and
// locale. An installation can replace each of them from the management
// console (epic #1245); utils/effectiveText.js decides which one is shown.
const loaders = import.meta.glob('./**/*.md', {
  query: '?raw',
  import: 'default'
});

// The document keys of institution_text_versions (V48) and where their
// bundled files live.
const DOCUMENT_DIRECTORIES = Object.freeze({
  privacy: 'legal/privacy',
  terms: 'legal/terms',
  'cookie-notice': 'notices/cookie',
  'sign-up-notice': 'notices/sign-up'
});

/**
 * The bundled Markdown of a document in a locale, or in the default locale
 * when that locale has no file. Rejects for an unknown document.
 *
 * @param {string} documentKey
 * @param {string} locale
 * @returns {Promise<string>}
 */
export async function loadBundledText(documentKey, locale) {
  const directory = DOCUMENT_DIRECTORIES[documentKey];
  const loader = directory
    && (loaders[`./${directory}/${locale}.md`] || loaders[`./${directory}/${DEFAULT_LOCALE}.md`]);

  if (!loader) {
    throw new Error(`No bundled text for ${documentKey}`);
  }

  return loader();
}
