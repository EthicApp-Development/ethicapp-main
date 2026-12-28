import { createCatalogTranslator } from '@ethicapp/shared/i18n/translator.js';
import translations from './translations.js';
import { DEFAULT_LOCALE } from './languages.js';

/**
 * The shared translator (frontend-shared/i18n/translator.js) on this app's
 * catalogs.
 * @param {string} locale
 * @returns {(key: string, params?: object) => string}
 */
export function createTranslator(locale) {
  return createCatalogTranslator(translations, locale, DEFAULT_LOCALE);
}
