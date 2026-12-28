import { useMemo, useSyncExternalStore } from 'react';
import { I18nContext, useI18n } from '@ethicapp/shared/i18n/i18nContext.js';
import { localePreference } from '../i18n/localePreference.js';
import { createTranslator } from '../i18n/translator.js';

// The shared components (frontend-shared/) read the same context.
export { useI18n };

export function AppProviders({ children }) {
  const locale = useSyncExternalStore(localePreference.subscribe, localePreference.getSnapshot);

  const contextValue = useMemo(() => ({ locale, t: createTranslator(locale) }), [locale]);

  return <I18nContext.Provider value={contextValue}>{children}</I18nContext.Provider>;
}
