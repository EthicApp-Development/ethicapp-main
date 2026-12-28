// The i18n context the shared components read (#1508): `{ locale, t }`. Each
// app provides it with its own translator; outside a provider, keys show as
// they are and the locale is the default of the canonical rule (en_US).
import { createContext, useContext } from 'react';

export const I18nContext = createContext({
  locale: 'en_US',
  t: (key) => key
});

/** The current `{ locale, t }`. */
export function useI18n() {
  return useContext(I18nContext);
}
