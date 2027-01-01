import { useEffect, useState } from 'react';

import { fetchInstitutionTextValues } from '../../api/installationTextsApi.js';
import { loadBundledText } from '../../content/bundledTexts.js';
import { authBaseUrlFor, prepareBundledText } from './bundledText.js';

/**
 * The bundled text of a document, filled with the installation's values
 * (components/installation-texts/bundledText.js). When the values cannot be
 * read, the text is filled with the auth frontend's fallbacks, as the auth
 * frontend itself does, and `valuesUnavailable` is true.
 *
 * Rejects only when the bundled file cannot be loaded.
 *
 * @returns {Promise<{ text: string, valuesUnavailable: boolean }>}
 */
export async function loadPreparedBundledText({
  documentKey,
  locale,
  origin,
  loadBundled = loadBundledText,
  fetchValues = fetchInstitutionTextValues
}) {
  const [markdown, institution] = await Promise.all([
    loadBundled(documentKey, locale),
    fetchValues().catch(() => null)
  ]);

  return {
    text: prepareBundledText({ markdown, locale, institution, authBaseUrl: authBaseUrlFor(origin) }),
    valuesUnavailable: institution === null
  };
}

const LOADING = Object.freeze({ status: 'loading', text: '', valuesUnavailable: false });

/**
 * What the page shows of a load: loading until the answer for the document
 * and locale asked arrives, then that answer. The answer carries the text it
 * is for, so a change of document or locale shows loading again with no
 * state to reset.
 *
 * @param {{ documentKey: string, locale: string, state: object }|null} answer
 * @returns {{ status: 'loading' | 'ready' | 'failed', text: string, valuesUnavailable: boolean }}
 */
export function bundledTextState(answer, documentKey, locale) {
  return answer && answer.documentKey === documentKey && answer.locale === locale ? answer.state : LOADING;
}

// { status: 'loading' | 'ready' | 'failed', text, valuesUnavailable }.
export function useBundledText(documentKey, locale) {
  const [answer, setAnswer] = useState(null);

  useEffect(() => {
    let active = true;
    const answerWith = (state) => {
      if (active) {
        setAnswer({ documentKey, locale, state });
      }
    };

    loadPreparedBundledText({
      documentKey,
      locale,
      origin: typeof window === 'undefined' ? '' : window.location.origin
    })
      .then((result) => answerWith({ status: 'ready', ...result }))
      .catch(() => answerWith({ status: 'failed', text: '', valuesUnavailable: false }));

    return () => {
      active = false;
    };
  }, [documentKey, locale]);

  return bundledTextState(answer, documentKey, locale);
}
