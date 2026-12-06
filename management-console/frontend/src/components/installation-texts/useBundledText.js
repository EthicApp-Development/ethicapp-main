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

// { status: 'loading' | 'ready' | 'failed', text, valuesUnavailable }.
export function useBundledText(documentKey, locale) {
  const [state, setState] = useState(LOADING);

  useEffect(() => {
    let active = true;
    setState(LOADING);

    loadPreparedBundledText({
      documentKey,
      locale,
      origin: typeof window === 'undefined' ? '' : window.location.origin
    })
      .then((result) => {
        if (active) {
          setState({ status: 'ready', ...result });
        }
      })
      .catch(() => {
        if (active) {
          setState({ status: 'failed', text: '', valuesUnavailable: false });
        }
      });

    return () => {
      active = false;
    };
  }, [documentKey, locale]);

  return state;
}
