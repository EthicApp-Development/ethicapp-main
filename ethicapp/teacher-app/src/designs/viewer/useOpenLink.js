import { useCallback } from 'react';
import { useNavigate } from 'react-router';
import { isLegacyLink } from './designLinks.js';

function assignLocation(url) {
  window.location.assign(url);
}

/**
 * Opens a link of designLinks.js (#1554): an AngularJS page with a full
 * navigation, a React route with the router. `assign` replaces the full
 * navigation in tests.
 * @param {(url: string) => void} [assign]
 * @returns {(url: string) => void}
 */
export function useOpenLink(assign = assignLocation) {
  const navigate = useNavigate();
  return useCallback((url) => {
    if (isLegacyLink(url)) {
      assign(url);
    } else {
      navigate(url);
    }
  }, [assign, navigate]);
}
