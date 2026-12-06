import { useEffect, useState } from 'react';
import { fetchInstitutionText } from '../api/authApi';
import { useI18n } from '../app/i18n-context';
import { loadBundledText } from '../content/bundledTexts';
import { resolveEffectiveText } from '../utils/effectiveText';

const LOADING = Object.freeze({
  status: 'loading',
  markdown: '',
  bundled: false,
  id: null,
  version: null,
  publishedAt: null,
  bundledRevision: null,
  bundledSha256: null
});

/**
 * The text of a document to show in the current locale, as
 * utils/effectiveText.js resolves it, or `status: 'loading'` until then.
 * Nothing is fetched while `enabled` is false. A new `refreshKey` asks
 * again, as the sign-up form does when auth-backend says a text changed.
 *
 * @param {string} documentKey
 * @param {{ enabled?: boolean, refreshKey?: number }} [options]
 * @returns {import('../utils/effectiveText').EffectiveText | typeof LOADING}
 */
export function useEffectiveText(documentKey, { enabled = true, refreshKey = 0 } = {}) {
  const { locale } = useI18n();
  const [result, setResult] = useState({ key: null, text: LOADING });
  const key = `${documentKey}/${locale}/${refreshKey}`;

  useEffect(() => {
    if (!enabled) {
      return undefined;
    }

    let ignore = false;

    resolveEffectiveText({
      documentKey,
      locale,
      fetchText: fetchInstitutionText,
      loadBundled: loadBundledText
    })
      .catch(() => ({ ...LOADING, status: 'fallback', bundled: true }))
      .then((text) => {
        if (!ignore) {
          setResult({ key, text });
        }
      });

    return () => {
      ignore = true;
    };
  }, [documentKey, enabled, key, locale]);

  // A result for another document or locale is never shown.
  return result.key === key ? result.text : LOADING;
}
