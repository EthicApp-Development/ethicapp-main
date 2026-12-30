// The AI services listing the launch wizard names services from (#1581,
// epic #1503): GET /external-services in the UI language, as the AngularJS
// wizard reads it (ExternalServicesCatalogService.getServices), once per
// language and only once a design with AI services is previewed or step 2
// opens. A failed read leaves the names out (the page shows a generic name)
// and is not kept: the next language, or the next page, asks again.
import { useEffect, useState } from 'react';

/**
 * @param {{ catalog: Function }} api - The external services API
 *     (src/designs/api/externalServicesApi.js).
 * @param {string} locale - The UI language.
 * @param {boolean} enabled - Whether the names are needed yet.
 * @returns {{ listing: object[]|null, settled: boolean }} `listing` is null
 *     while unknown or after a failure; `settled` says the read for this
 *     language has answered, either way.
 */
export function useServiceListing(api, locale, enabled) {
  const [read, setRead] = useState({ locale: null, listing: null });

  useEffect(() => {
    if (!enabled || read.locale === locale) {
      return undefined;
    }
    let current = true;
    api.catalog({ locale }).then((listing) => listing, (error) => {
      console.warn('[LaunchWizard] Service listing unavailable.', error);
      return null;
    }).then((listing) => {
      if (current) {
        setRead({ locale, listing });
      }
    });
    return () => {
      current = false;
    };
  }, [api, locale, enabled, read.locale]);

  const settled = read.locale === locale;
  return { listing: settled ? read.listing : null, settled };
}
