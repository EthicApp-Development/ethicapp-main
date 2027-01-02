import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { I18nContext } from '@ethicapp/shared/i18n/i18nContext.js';
import { DEFAULT_LOCALE, detectBrowserLocale, resolveSupportedLocale } from '@ethicapp/shared/i18n/locales.js';
import { createCatalogTranslator } from '@ethicapp/shared/i18n/translator.js';
import { TEACHER_CATALOGS } from './catalogs.js';
import { fetchProfileLocale } from './profileLocale.js';

/**
 * Provides `{ locale, localeSettled, t, setLocale }` to the teacher app
 * (`useTranslation`) and to the shared components (`useI18n`):
 *
 * - the first render uses the browser's preference under the canonical rule;
 * - once `loadProfileLocale` answers, the profile's `preferred_locale`
 *   replaces it; a failed load keeps the browser's choice;
 * - `localeSettled` is false until then (the profile answered or failed, or
 *   `setLocale` switched), so a page can wait for the locale the teacher
 *   will keep before it shows a value that follows it (#1654);
 * - `setLocale(locale)` calls `persistLocale(locale)` first, when given, and
 *   switches only once it resolves, as the profile form switches after a
 *   successful save; without `persistLocale` the switch applies to this page
 *   only. After a `setLocale`, a profile load that answers late changes
 *   nothing.
 *
 * The loaders are read once, on mount; later prop changes are ignored.
 * @param {{
 *   children: import('react').ReactNode,
 *   loadProfileLocale?: () => Promise<string | null | undefined>,
 *   persistLocale?: ((locale: string) => Promise<unknown>) | null,
 *   initialLocale?: () => string,
 *   catalogs?: Record<string, object>
 * }} props
 */
export default function TeacherI18nProvider({
  children,
  loadProfileLocale = fetchProfileLocale,
  persistLocale = null,
  initialLocale = detectBrowserLocale,
  catalogs = TEACHER_CATALOGS
}) {
  const [locale, setCurrentLocale] = useState(() => resolveSupportedLocale(initialLocale()) ?? DEFAULT_LOCALE);
  const loadersRef = useRef({ loadProfileLocale, persistLocale });
  const [localeSettled, setLocaleSettled] = useState(false);
  const localeChosenRef = useRef(false);

  useEffect(() => {
    let active = true;

    Promise.resolve()
      .then(() => loadersRef.current.loadProfileLocale())
      .then((preferredLocale) => {
        const profileLocale = resolveSupportedLocale(preferredLocale);

        if (active && profileLocale && !localeChosenRef.current) {
          setCurrentLocale(profileLocale);
        }
      })
      .catch((error) => {
        console.error('Could not apply the preferred locale:', error);
      })
      .finally(() => {
        if (active) {
          setLocaleSettled(true);
        }
      });

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    document.documentElement.lang = locale.replace('_', '-');
  }, [locale]);

  const setLocale = useCallback(async (candidateLocale) => {
    const nextLocale = resolveSupportedLocale(candidateLocale);

    if (!nextLocale) {
      throw new TypeError(`Not a locale: ${String(candidateLocale)}`);
    }

    await loadersRef.current.persistLocale?.(nextLocale);
    localeChosenRef.current = true;
    setCurrentLocale(nextLocale);
    setLocaleSettled(true);
    return nextLocale;
  }, []);

  const value = useMemo(() => ({
    locale,
    localeSettled,
    t: createCatalogTranslator(catalogs, locale, DEFAULT_LOCALE),
    setLocale
  }), [catalogs, locale, localeSettled, setLocale]);

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}
