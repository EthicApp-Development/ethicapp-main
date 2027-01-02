import { useI18n } from '@ethicapp/shared/i18n/i18nContext.js';

/**
 * The teacher app's translation hook: `{ locale, localeSettled, t,
 * setLocale }` from `TeacherI18nProvider`. It reads the same context as the
 * shared components' `useI18n`. `localeSettled` is false while the provider
 * waits for the profile's locale; outside the provider (tests that provide
 * the context themselves) it is undefined, which counts as settled.
 * @returns {{
 *   locale: 'es_CL' | 'en_US',
 *   localeSettled?: boolean,
 *   t: (key: string, params?: object) => string,
 *   setLocale?: (locale: string) => Promise<string>
 * }}
 */
export function useTranslation() {
  return useI18n();
}
