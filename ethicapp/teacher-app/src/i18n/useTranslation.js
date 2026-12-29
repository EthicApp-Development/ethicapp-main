import { useI18n } from '@ethicapp/shared/i18n/i18nContext.js';

/**
 * The teacher app's translation hook: `{ locale, t, setLocale }` from
 * `TeacherI18nProvider`. It reads the same context as the shared components'
 * `useI18n`.
 * @returns {{
 *   locale: 'es_CL' | 'en_US',
 *   t: (key: string, params?: object) => string,
 *   setLocale?: (locale: string) => Promise<string>
 * }}
 */
export function useTranslation() {
  return useI18n();
}
