// The texts that ship with EthicApp, as the auth frontend bundles them
// (auth-backend/frontend/src/content/), so the editor can start from them
// (#1249). Each Markdown file here is a byte-identical copy of the auth
// frontend's file; src/utils/__tests__/legalCopies.test.js compares them.
// After changing a bundled text in the auth frontend, copy it here.
const loaders = import.meta.glob('./**/*.md', {
  query: '?raw',
  import: 'default'
});

// The document keys of institution_text_versions (V48) and where their
// bundled files live, as in auth-backend/frontend/src/content/bundledTexts.js.
export const BUNDLED_TEXT_DIRECTORIES = Object.freeze({
  privacy: 'legal/privacy',
  terms: 'legal/terms',
  'cookie-notice': 'notices/cookie',
  'sign-up-notice': 'notices/sign-up'
});

/**
 * The bundled Markdown of a document in a locale, with its template
 * directives and links to paths on the site as written. Rejects for an
 * unknown document or locale.
 *
 * @param {string} documentKey
 * @param {string} locale
 * @returns {Promise<string>}
 */
export async function loadBundledText(documentKey, locale) {
  const directory = BUNDLED_TEXT_DIRECTORIES[documentKey];
  const loader = directory && loaders[`./${directory}/${locale}.md`];

  if (!loader) {
    throw new Error(`No bundled text for ${documentKey} ${locale}`);
  }

  return loader();
}
