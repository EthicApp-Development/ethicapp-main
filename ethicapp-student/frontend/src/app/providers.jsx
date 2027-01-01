import { useMemo, useSyncExternalStore } from 'react';
import { I18nContext } from '@ethicapp/shared/i18n/i18nContext.js';
import { localePreference } from '../i18n/localePreference.js';
import { createTranslator } from '../i18n/translator.js';

// The app's components and the shared ones (frontend-shared/) read this
// context with `useI18n` from '@ethicapp/shared/i18n/i18nContext.js'.
export function AppProviders({ children }) {
  const locale = useSyncExternalStore(localePreference.subscribe, localePreference.getSnapshot);

  const contextValue = useMemo(() => ({ locale, t: createTranslator(locale) }), [locale]);

  return <I18nContext.Provider value={contextValue}>{children}</I18nContext.Provider>;
}
