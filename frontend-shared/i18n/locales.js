// The repository's canonical locale rule (AGENTS.md, section 9), for the React
// frontends (#1509): Spanish (`es`, `es_*`, `es-*`) is `es_CL`, any other
// language is `en_US`.

export const SUPPORTED_LOCALES = Object.freeze({
  ES_CL: 'es_CL',
  EN_US: 'en_US'
});

export const DEFAULT_LOCALE = SUPPORTED_LOCALES.EN_US;

/**
 * Applies the canonical rule to a locale or language tag.
 * @param {unknown} candidateLocale - For example `es`, `es-AR`, `en_GB`.
 * @returns {'es_CL' | 'en_US' | null} Null for an empty value.
 */
export function resolveSupportedLocale(candidateLocale) {
  const normalizedLocale = String(candidateLocale ?? '').trim().toLowerCase().replaceAll('-', '_');

  if (!normalizedLocale) {
    return null;
  }

  if (normalizedLocale === 'es' || normalizedLocale.startsWith('es_')) {
    return SUPPORTED_LOCALES.ES_CL;
  }

  return SUPPORTED_LOCALES.EN_US;
}

/**
 * The browser's preferred locale under the canonical rule: the first language
 * the browser lists decides, and `en_US` applies when it lists none.
 * @param {{ languages?: readonly string[], language?: string }} [browser]
 */
export function detectBrowserLocale(browser = globalThis.navigator) {
  const candidates = [
    ...(Array.isArray(browser?.languages) ? browser.languages : []),
    browser?.language
  ];

  for (const candidate of candidates) {
    const locale = resolveSupportedLocale(candidate);

    if (locale) {
      return locale;
    }
  }

  return DEFAULT_LOCALE;
}
