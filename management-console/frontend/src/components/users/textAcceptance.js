// How the user page words an account's acceptance of a legal text (#1250,
// mockup 05 of docs/design/installation-texts/).

const STATUS_BADGES = Object.freeze({
  current: 'success',
  pending: 'warning',
  outdated: 'secondary',
  unknown: 'light'
});

// The badge variant of an acceptance status.
export function acceptanceStatusVariant(status) {
  return STATUS_BADGES[status] || 'secondary';
}

// The first characters of a bundled text's SHA-256: enough to tell two
// bundled texts apart on screen, the full hash is in the record.
export function shortHash(sha256) {
  return typeof sha256 === 'string' ? sha256.slice(0, 8) : '';
}

/**
 * A version as the page names it: { key, params } for t(). A version row
 * that returns to the bundled text, and the bundled text before any
 * publication, are both the bundled text.
 *
 * @param {{ version: number | null, bundled: boolean }} version
 */
export function versionLabel(version) {
  if (!version || version.bundled) {
    return { key: 'pages.userShow.textAcceptance.bundled', params: {} };
  }
  return { key: 'pages.userShow.textAcceptance.version', params: { version: version.version } };
}

/**
 * The status as the page says it: { key, params } for t().
 *
 * @param {{ status: string, effective: { version: number | null, bundled: boolean } }} acceptance
 */
export function statusLabel(acceptance) {
  if (acceptance.status === 'pending') {
    return acceptance.effective && !acceptance.effective.bundled
      ? { key: 'pages.userShow.textAcceptance.status.pendingVersion', params: { version: acceptance.effective.version } }
      : { key: 'pages.userShow.textAcceptance.status.pendingBundled', params: {} };
  }
  if (acceptance.status === 'outdated') {
    return { key: 'pages.userShow.textAcceptance.status.outdated', params: {} };
  }
  if (acceptance.status === 'unknown') {
    return { key: 'pages.userShow.textAcceptance.status.unknown', params: {} };
  }
  return { key: 'pages.userShow.textAcceptance.status.current', params: {} };
}

// Whether the table names the locale of each row: only when the account
// has acceptances in more than one.
export function showsLocales(acceptances) {
  return new Set(acceptances.map((item) => item.locale)).size > 1;
}
