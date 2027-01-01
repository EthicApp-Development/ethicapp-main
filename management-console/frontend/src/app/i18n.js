import { createContext, useContext } from 'react';

import { DEFAULT_LOCALE } from '../i18n/languages.js';

// The console's `{ locale, t }`, given by AppProviders (providers.jsx). Kept
// apart from the provider so that the provider's module exports only its
// component (React fast refresh).
export const I18nContext = createContext({
  locale: DEFAULT_LOCALE,
  t: (key) => key
});

export function useI18n() {
  return useContext(I18nContext);
}
