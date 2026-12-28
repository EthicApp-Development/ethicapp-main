// The translator the React frontends share (#1508): `t(key, params)` looks a
// dotted key up in a locale's nested catalog and fills `{{ name }}`
// placeholders. A missing key returns the key itself, and a missing
// placeholder value keeps the placeholder. Each app passes its own catalogs.

function getByPath(dictionary, dottedPath) {
  return dottedPath
    .split('.')
    .reduce((value, segment) => (value && value[segment] !== undefined ? value[segment] : undefined), dictionary);
}

function interpolate(localizedText, params = {}) {
  if (typeof localizedText !== 'string') {
    return localizedText;
  }

  return localizedText.replace(/\{\{\s*(\w+)\s*\}\}/g, (match, key) => {
    const value = params[key];
    return value === undefined || value === null ? match : String(value);
  });
}

/**
 * @param {Record<string, object>} translations - Catalogs by locale.
 * @param {string} locale
 * @param {string} defaultLocale - Used when `translations` has no `locale`.
 * @returns {(key: string, params?: object) => string}
 */
export function createCatalogTranslator(translations, locale, defaultLocale) {
  const localeDictionary = translations[locale] || translations[defaultLocale] || {};

  return function t(key, params) {
    const localizedText = getByPath(localeDictionary, key);
    return interpolate(localizedText ?? key, params);
  };
}
