// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AppProviders } from '../../../app/providers.jsx';
import { fetchUserTextAcceptances } from '../../../api/userTextAcceptancesApi.js';
import enUS from '../../../i18n/locales/en_US.js';
import esCL from '../../../i18n/locales/es_CL.js';
import TextAcceptancePanel from '../TextAcceptancePanel.jsx';
import { shortHash, showsLocales, statusLabel, versionLabel } from '../textAcceptance.js';

vi.mock('../../../api/userTextAcceptancesApi.js', () => ({
  fetchUserTextAcceptances: vi.fn()
}));

const HASH = 'c0ffee12'.padEnd(64, '0');

// The example of mockup 05: version 2 of the privacy policy accepted at a
// sign-in while version 3 is in force, the sign-up notice and the bundled
// terms accepted at account creation.
const acceptances = [
  {
    documentKey: 'privacy',
    locale: 'es_CL',
    accepted: { versionId: 2, version: 2, bundled: false, bundledSha256: null, acceptedAt: '2026-12-10T08:14:00.000Z', context: 'sign_in' },
    effective: { versionId: 3, version: 3, bundled: false },
    status: 'pending'
  },
  {
    documentKey: 'sign-up-notice',
    locale: 'es_CL',
    accepted: { versionId: 4, version: 1, bundled: false, bundledSha256: null, acceptedAt: '2026-12-06T11:02:00.000Z', context: 'sign_up' },
    effective: { versionId: 4, version: 1, bundled: false },
    status: 'current'
  },
  {
    documentKey: 'terms',
    locale: 'es_CL',
    accepted: { versionId: null, version: null, bundled: true, bundledSha256: HASH, acceptedAt: '2026-12-06T11:02:00.000Z', context: 'sign_up' },
    effective: { versionId: null, version: null, bundled: true },
    status: 'current'
  }
];

let container;
let root;

async function render(userId = 22) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root.render(
      <AppProviders>
        <TextAcceptancePanel userId={userId} />
      </AppProviders>
    );
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

function rowText(testId) {
  return [...container.querySelectorAll(`[data-testid="${testId}"] th, [data-testid="${testId}"] td`)]
    .map((cell) => cell.textContent.trim());
}

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  vi.mocked(fetchUserTextAcceptances).mockReset();
});

afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
});

describe('TextAcceptancePanel (#1250)', () => {
  it('shows each document with the accepted version, when, where and its status', async () => {
    vi.mocked(fetchUserTextAcceptances).mockResolvedValue({ locale: 'es_CL', acceptances });

    await render();

    expect(fetchUserTextAcceptances).toHaveBeenCalledWith(22);
    const privacy = rowText('text-acceptance-privacy-es_CL');
    expect(privacy[0]).toBe(enUS.pages.userShow.textAcceptance.documents.privacy);
    expect(privacy[1]).toBe('Version 2');
    expect(privacy[3]).toBe('Sign-in');
    expect(privacy[4]).toBe('Pending: version 3');

    const notice = rowText('text-acceptance-sign-up-notice-es_CL');
    expect(notice[3]).toBe('Account creation');
    expect(notice[4]).toBe('Up to date');

    const terms = rowText('text-acceptance-terms-es_CL');
    expect(terms[1]).toBe('Text included with EthicApp c0ffee12');
    expect(container.textContent).toContain(enUS.pages.userShow.textAcceptance.footnote);
  });

  it('shows the documents asked at sign-in as not accepted for an account that accepted nothing', async () => {
    vi.mocked(fetchUserTextAcceptances).mockResolvedValue({
      locale: 'es_CL',
      acceptances: [{
        documentKey: 'privacy',
        locale: 'es_CL',
        accepted: null,
        effective: { versionId: null, version: null, bundled: true },
        status: 'pending'
      }]
    });

    await render();

    expect(rowText('text-acceptance-privacy-es_CL')).toEqual([
      'Privacy policy', 'Not accepted', '', '', 'Pending: included text'
    ]);
  });

  it('says so when the acceptances cannot be loaded', async () => {
    vi.mocked(fetchUserTextAcceptances).mockRejectedValue(new Error('Request failed'));

    await render();

    expect(container.querySelector('.alert-warning').textContent).toBe(enUS.pages.userShow.textAcceptance.loadError);
    expect(container.querySelector('table')).toBeNull();
  });
});

describe('text acceptance labels (#1250)', () => {
  it('names versions, statuses and locales', () => {
    expect(versionLabel({ version: 3, bundled: false })).toEqual({ key: 'pages.userShow.textAcceptance.version', params: { version: 3 } });
    expect(versionLabel({ version: 4, bundled: true }).key).toBe('pages.userShow.textAcceptance.bundled');
    expect(statusLabel({ status: 'pending', effective: { version: 4, bundled: true } }).key)
      .toBe('pages.userShow.textAcceptance.status.pendingBundled');
    expect(statusLabel({ status: 'outdated', effective: { version: 2, bundled: false } }).key)
      .toBe('pages.userShow.textAcceptance.status.outdated');
    expect(statusLabel({ status: 'unknown', effective: { version: null, bundled: true } }).key)
      .toBe('pages.userShow.textAcceptance.status.unknown');
    expect(shortHash(HASH)).toBe('c0ffee12');
    expect(showsLocales(acceptances)).toBe(false);
    expect(showsLocales([...acceptances, { ...acceptances[0], locale: 'en_US' }])).toBe(true);
  });

  it('has every string in both locales', () => {
    const keys = (object, prefix = '') => Object.entries(object).flatMap(([key, value]) => (
      typeof value === 'object' ? keys(value, `${prefix}${key}.`) : [`${prefix}${key}`]
    ));
    expect(keys(enUS.pages.userShow.textAcceptance)).toEqual(keys(esCL.pages.userShow.textAcceptance));
  });
});
