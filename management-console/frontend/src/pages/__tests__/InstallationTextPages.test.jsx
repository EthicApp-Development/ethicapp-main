// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AppProviders } from '../../app/providers.jsx';
import {
  fetchInstallationText,
  fetchInstallationTextAcceptances,
  fetchInstallationTexts,
  fetchInstitutionTextValues,
  publishInstallationText,
  resetInstallationText
} from '../../api/installationTextsApi.js';
import enUS from '../../i18n/locales/en_US.js';
import InstallationTextEditorPage from '../InstallationTextEditorPage.jsx';
import InstallationTextHistoryPage from '../InstallationTextHistoryPage.jsx';
import InstallationTextsPage from '../InstallationTextsPage.jsx';

vi.mock('../../api/installationTextsApi.js', () => ({
  fetchInstallationTexts: vi.fn(),
  fetchInstallationText: vi.fn(),
  fetchInstallationTextAcceptances: vi.fn(),
  fetchInstitutionTextValues: vi.fn(),
  publishInstallationText: vi.fn(),
  resetInstallationText: vi.fn()
}));

vi.mock('../../api/profileApi.js', () => ({
  fetchPasskeys: vi.fn(async () => ({ passkeys: [] })),
  startPasskeyAuthentication: vi.fn()
}));

const texts = enUS.pages.installationTexts;
const PUBLISHED_AT = '2026-12-05T10:42:00.000Z';
const ADMIN = Object.freeze({ id: 7, name: 'Ana Rojas' });

function textVersion(version, content, extra = {}) {
  return {
    id: version * 10,
    version,
    kind: content === null ? 'bundled' : 'text',
    content,
    changeReason: null,
    publishedAt: PUBLISHED_AT,
    publishedBy: ADMIN,
    ...extra
  };
}

function documentWith(versions, { documentKey = 'privacy', locale = 'es_CL' } = {}) {
  return {
    documentKey,
    locale,
    source: versions[0]?.kind === 'text' ? 'installation' : 'bundled',
    currentVersion: versions[0]?.version ?? 0,
    versions
  };
}

let container;
let root;

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="probe" data-path={location.pathname} data-state={JSON.stringify(location.state ?? null)} />;
}

async function flush() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function renderAt(entry) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);

  await act(async () => {
    root.render(
      <AppProviders>
        <MemoryRouter initialEntries={[entry]}>
          <Routes>
            <Route path="/texts" element={<InstallationTextsPage />} />
            <Route path="/texts/:documentKey/:locale" element={<InstallationTextEditorPage />} />
            <Route path="/texts/:documentKey/:locale/history" element={<InstallationTextHistoryPage />} />
          </Routes>
          <LocationProbe />
        </MemoryRouter>
      </AppProviders>
    );
  });
  await flush();
  await flush();
}

// Sets a controlled field the way a browser does, so React sees it.
async function typeInto(field, value) {
  const prototype = field.tagName === 'TEXTAREA' ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
  const setValue = Object.getOwnPropertyDescriptor(prototype, 'value').set;
  await act(async () => {
    setValue.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function click(element) {
  await act(async () => {
    element.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
  await flush();
  await flush();
}

// Flushes until `condition` holds: the bundled text loads in its own chunk.
async function waitFor(condition, attempts = 50) {
  for (let attempt = 0; attempt < attempts && !condition(); attempt += 1) {
    await flush();
  }
  expect(condition()).toBeTruthy();
}

function byTestId(testId) {
  return document.querySelector(`[data-testid="${testId}"]`);
}

function buttonByText(text) {
  return [...document.querySelectorAll('button, a')].find((element) => element.textContent.trim() === text);
}

function textarea() {
  return container.querySelector('#installation-text-markdown');
}

async function confirmWithPassword() {
  await typeInto(document.querySelector('#sensitive-action-password'), 'admin-secret');
  await click(byTestId('sensitive-action-confirm'));
}

function probe() {
  const element = byTestId('probe');
  return { path: element.dataset.path, state: JSON.parse(element.dataset.state) };
}

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  vi.mocked(fetchInstallationTexts).mockReset();
  vi.mocked(fetchInstallationText).mockReset();
  vi.mocked(publishInstallationText).mockReset();
  vi.mocked(resetInstallationText).mockReset();
  vi.mocked(fetchInstallationTextAcceptances).mockReset().mockRejectedValue(new Error('Request failed'));
  vi.mocked(fetchInstitutionTextValues).mockReset().mockResolvedValue({
    name: 'Universidad de Valladolid',
    privacyContact: 'dpo@example.org',
    anonymizationDates: [],
    aiServices: false
  });
});

afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  document.body.innerHTML = '';
  root = null;
  container = null;
});

describe('InstallationTextsPage', () => {
  it('shows the load error with a retry, then the documents', async () => {
    vi.mocked(fetchInstallationTexts)
      .mockRejectedValueOnce(new Error('Request failed'))
      .mockResolvedValueOnce([
        { documentKey: 'privacy', locale: 'es_CL', source: 'installation', version: 3, publishedAt: PUBLISHED_AT, publishedBy: ADMIN },
        { documentKey: 'privacy', locale: 'en_US', source: 'bundled', version: null, publishedAt: null, publishedBy: null }
      ]);

    await renderAt('/texts');

    expect(container.querySelector('.alert-danger').textContent).toContain(texts.list.loadError);
    expect(byTestId('installation-texts-table')).toBeNull();

    await click(buttonByText(texts.list.retry));

    expect(container.querySelector('.alert-danger')).toBeNull();
    expect(byTestId('installation-text-row-privacy:es_CL').textContent).toContain('Installation · version 3');
    expect(byTestId('installation-text-row-privacy:es_CL').textContent).toContain('Ana Rojas');
    expect(byTestId('installation-text-row-privacy:en_US').textContent).toContain(texts.list.unchanged);
    expect(byTestId('installation-text-acceptance-note').textContent).toBe(texts.list.acceptanceNote);
  });
});

describe('InstallationTextEditorPage', () => {
  it('starts from the published text and shows the draft states', async () => {
    vi.mocked(fetchInstallationText).mockResolvedValue(documentWith([textVersion(3, '## Datos\n\nTexto publicado.')]));

    await renderAt('/texts/privacy/es_CL');

    expect(textarea().value).toBe('## Datos\n\nTexto publicado.');
    expect(byTestId('installation-text-preview').innerHTML).toContain('<h2 class="h4 mt-4">Datos</h2>');
    expect(byTestId('installation-text-review').disabled).toBe(true);
    expect(byTestId('installation-text-dirty')).toBeNull();

    await typeInto(textarea(), '## Datos\n\nTexto **nuevo**.');
    expect(byTestId('installation-text-dirty')).not.toBeNull();
    expect(byTestId('installation-text-preview').innerHTML).toContain('<strong>nuevo</strong>');
    expect(byTestId('installation-text-review').disabled).toBe(false);

    await typeInto(textarea(), '   ');
    expect(byTestId('installation-text-preview-empty')).not.toBeNull();
    expect(byTestId('installation-text-review').disabled).toBe(true);

    await typeInto(textarea(), 'x'.repeat(20001));
    expect(byTestId('installation-text-over-limit')).not.toBeNull();
    expect(byTestId('installation-text-count').textContent).toBe('20,001 / 20,000 characters');
    expect(byTestId('installation-text-review').disabled).toBe(true);

    await click(buttonByText(texts.editor.discard));
    expect(textarea().value).toBe('## Datos\n\nTexto publicado.');
    expect(byTestId('installation-text-dirty')).toBeNull();
  });

  it('publishes after the review and the password confirmation', async () => {
    vi.mocked(fetchInstallationText).mockResolvedValue(documentWith([textVersion(3, '## Datos\n\nViejo.')]));
    vi.mocked(publishInstallationText).mockResolvedValue({ version: 4, document: documentWith([]) });
    vi.mocked(fetchInstallationTextAcceptances).mockResolvedValue({
      askedAtSignIn: true,
      accountsAsked: 58,
      upToDate: 0,
      versions: [],
      bundledWithoutVersion: { acceptedBy: 0 }
    });

    await renderAt('/texts/privacy/es_CL');
    await typeInto(textarea(), '## Datos\n\nNuevo.');
    await click(byTestId('installation-text-review'));

    expect(fetchInstallationTextAcceptances).toHaveBeenCalledWith('privacy', 'es_CL');
    const consequences = [...byTestId('installation-text-consequences').querySelectorAll('li')].map((item) => item.textContent);
    expect(consequences[0]).toBe('58 active accounts must accept the new version at their next sign-in. Until then they cannot use the application.');
    expect(consequences[1]).toContain('Version 3 is no longer shown');
    expect(byTestId('installation-text-changes').textContent).toContain('1 section changed (Datos)');

    await typeInto(container.querySelector('#installation-text-change-reason'), '  Contacto actualizado ');
    await click(byTestId('installation-text-publish'));

    expect(document.querySelector('.modal').textContent).toContain('Publish version 4');
    expect(publishInstallationText).not.toHaveBeenCalled();

    await confirmWithPassword();

    expect(publishInstallationText).toHaveBeenCalledWith(
      {
        documentKey: 'privacy',
        locale: 'es_CL',
        content: '## Datos\n\nNuevo.',
        changeReason: 'Contacto actualizado',
        expectedVersion: 3,
        requiresAcceptance: true
      },
      { admin_password: 'admin-secret', recaptcha_token: '' }
    );
    expect(probe().path).toBe('/texts/privacy/es_CL/history');
    expect(byTestId('installation-text-notice').textContent).toContain('Version 4 was published');
    // Shown once: the history entry no longer carries it.
    expect(probe().state).toBeNull();
  });

  it('publishes a minor change that asks nobody to accept it (#1250)', async () => {
    vi.mocked(fetchInstallationText).mockResolvedValue(documentWith([textVersion(3, '## Datos\n\nViejo.')]));
    vi.mocked(publishInstallationText).mockResolvedValue({ version: 4, document: documentWith([]) });
    vi.mocked(fetchInstallationTextAcceptances).mockResolvedValue({
      askedAtSignIn: true, accountsAsked: 58, upToDate: 58, versions: [], bundledWithoutVersion: { acceptedBy: 0 }
    });

    await renderAt('/texts/privacy/es_CL');
    await typeInto(textarea(), '## Datos\n\nViejo, sin erratas.');
    await click(byTestId('installation-text-review'));

    const checkbox = container.querySelector('#installation-text-requires-acceptance');
    expect(checkbox.checked).toBe(true);
    await click(checkbox);
    const consequences = [...byTestId('installation-text-consequences').querySelectorAll('li')].map((item) => item.textContent);
    expect(consequences[0]).toBe(texts.publish.consequences.noAcceptance);
    expect(consequences.join(' ')).not.toContain('58');

    await click(byTestId('installation-text-publish'));
    await confirmWithPassword();

    expect(vi.mocked(publishInstallationText).mock.calls[0][0].requiresAcceptance).toBe(false);
  });

  it('offers no acceptance choice for the terms of use (#1250)', async () => {
    vi.mocked(fetchInstallationText).mockResolvedValue(documentWith([textVersion(3, '## Términos\n\nViejo.')]));

    await renderAt('/texts/terms/es_CL');
    await typeInto(textarea(), '## Términos\n\nNuevo.');
    await click(byTestId('installation-text-review'));

    expect(container.querySelector('#installation-text-requires-acceptance')).toBeNull();
    expect(byTestId('installation-text-consequences').textContent).not.toMatch(/accept/iu);
    expect(fetchInstallationTextAcceptances).not.toHaveBeenCalled();
  });

  it('keeps the draft when another administrator published first', async () => {
    vi.mocked(fetchInstallationText)
      .mockResolvedValueOnce(documentWith([textVersion(3, 'Viejo.')]))
      .mockResolvedValueOnce(documentWith([textVersion(4, 'De otra persona.'), textVersion(3, 'Viejo.')]));
    vi.mocked(publishInstallationText).mockRejectedValue(
      Object.assign(new Error('VERSION_CONFLICT'), { code: 'VERSION_CONFLICT', body: { currentVersion: 4 } })
    );

    await renderAt('/texts/privacy/es_CL');
    await typeInto(textarea(), 'Mi borrador.');
    await click(byTestId('installation-text-review'));
    await click(byTestId('installation-text-publish'));
    await confirmWithPassword();

    expect(byTestId('installation-text-error').textContent).toContain(texts.errors.versionConflict);
    expect(textarea().value).toBe('Mi borrador.');
    expect(container.textContent).toContain('Published: version 4');
    expect(fetchInstallationText).toHaveBeenCalledTimes(2);

    // The next attempt is based on the version published in the meantime.
    vi.mocked(publishInstallationText).mockResolvedValue({ version: 5, document: documentWith([]) });
    await click(byTestId('installation-text-review'));
    await click(byTestId('installation-text-publish'));
    await confirmWithPassword();
    expect(vi.mocked(publishInstallationText).mock.calls.at(-1)[0].expectedVersion).toBe(4);
  });

  it('starts a document without versions from the bundled text, filled with the installation values', async () => {
    vi.mocked(fetchInstallationText).mockResolvedValue(documentWith([], { documentKey: 'privacy', locale: 'en_US' }));

    await renderAt('/texts/privacy/en_US');
    await waitFor(() => textarea());

    expect(textarea().value).toContain('**Universidad de Valladolid**');
    expect(textarea().value).not.toContain('{{');
    expect(byTestId('installation-text-bundled-notice').textContent).toBe(texts.editor.bundledNotice.loaded);
    // Served over http here, so the links to /terms stay and are flagged.
    expect(byTestId('installation-text-site-links')).not.toBeNull();
    // The bundled text can be published as the installation's own.
    expect(byTestId('installation-text-review').disabled).toBe(false);
    expect(byTestId('installation-text-dirty')).toBeNull();
  });

  it('shows the load error with a retry, then the editor with the published text', async () => {
    vi.mocked(fetchInstallationText)
      .mockRejectedValueOnce(new Error('Request failed'))
      .mockResolvedValueOnce(documentWith([textVersion(3, 'Texto publicado.')]));

    await renderAt('/texts/privacy/es_CL');

    expect(container.querySelector('.alert-danger').textContent).toContain(texts.editor.loadError);
    expect(textarea()).toBeNull();

    await click(buttonByText(texts.list.retry));

    expect(container.querySelector('.alert-danger')).toBeNull();
    expect(textarea().value).toBe('Texto publicado.');
  });

  it('starts from a version handed over by the history', async () => {
    vi.mocked(fetchInstallationText).mockResolvedValue(documentWith([textVersion(2, 'Actual.'), textVersion(1, 'Primera.')]));

    await renderAt({ pathname: '/texts/privacy/es_CL', state: { draft: 'Primera.' } });

    expect(textarea().value).toBe('Primera.');
    expect(byTestId('installation-text-dirty')).not.toBeNull();

    await click(buttonByText(texts.editor.loadBundled));
    expect(textarea().value).toContain('Universidad de Valladolid');
  });
});

describe('InstallationTextHistoryPage', () => {
  it('lists the versions and returns to the bundled text after the confirmation', async () => {
    vi.mocked(fetchInstallationText).mockResolvedValue(documentWith([
      textVersion(2, 'Dos.', { changeReason: 'Corrección de contacto', requiresAcceptance: true }),
      textVersion(1, 'Uno.', { publishedBy: { id: 99, name: null }, requiresAcceptance: false })
    ]));
    vi.mocked(resetInstallationText).mockResolvedValue({
      version: 3,
      document: documentWith([textVersion(3, null), textVersion(2, 'Dos.'), textVersion(1, 'Uno.')])
    });

    vi.mocked(fetchInstallationTextAcceptances)
      .mockResolvedValueOnce({
        askedAtSignIn: true,
        accountsAsked: 58,
        upToDate: 41,
        versions: [
          { versionId: 20, version: 2, bundled: false, requiresAcceptance: true, effective: true, acceptedBy: 41 },
          { versionId: 10, version: 1, bundled: false, requiresAcceptance: false, effective: false, acceptedBy: 12 }
        ],
        bundledWithoutVersion: { acceptedBy: 0 }
      })
      .mockResolvedValueOnce({
        askedAtSignIn: true,
        accountsAsked: 58,
        upToDate: 0,
        versions: [
          { versionId: 30, version: 3, bundled: true, requiresAcceptance: true, effective: true, acceptedBy: 0 },
          { versionId: 20, version: 2, bundled: false, requiresAcceptance: true, effective: false, acceptedBy: 41 },
          { versionId: 10, version: 1, bundled: false, requiresAcceptance: false, effective: false, acceptedBy: 12 }
        ],
        bundledWithoutVersion: { acceptedBy: 0 }
      });

    await renderAt('/texts/privacy/es_CL/history');

    expect(byTestId('installation-text-version-2').textContent).toContain('Corrección de contacto');
    expect(byTestId('installation-text-version-1').textContent).toContain('Account #99');
    expect(byTestId('installation-text-accepted-by-2').textContent).toBe('41 of 58 accounts');
    expect(byTestId('installation-text-accepted-by-1').textContent).toBe('12 accounts');
    expect(byTestId('installation-text-accepted-by-bundled').textContent).toBe('No record');
    expect(byTestId('installation-text-minor-1').textContent).toBe(texts.history.minorChange);
    expect(byTestId('installation-text-minor-2')).toBeNull();
    expect(byTestId('installation-text-reset').textContent).toContain(texts.reset.description);

    await click(buttonByText(texts.reset.action));
    expect(document.querySelector('.modal').textContent).toContain(texts.reset.consequences.historyKept);
    expect(document.querySelector('.modal').textContent).toContain(texts.reset.consequences.bundledShown);
    await confirmWithPassword();

    expect(resetInstallationText).toHaveBeenCalledWith(
      { documentKey: 'privacy', locale: 'es_CL', expectedVersion: 2, requiresAcceptance: true },
      { admin_password: 'admin-secret', recaptcha_token: '' }
    );
    expect(byTestId('installation-text-notice').textContent).toContain('version 3 of the history');
    expect(byTestId('installation-text-version-3').textContent).toContain(texts.history.returnedToBundled);
    expect(byTestId('installation-text-accepted-by-3').textContent).toBe('0 of 58 accounts');
    expect(byTestId('installation-text-reset')).toBeNull();
  });

  it('hands a version to the editor as a draft', async () => {
    vi.mocked(fetchInstallationText).mockResolvedValue(documentWith([textVersion(2, 'Dos.'), textVersion(1, 'Uno.')]));

    await renderAt('/texts/privacy/es_CL/history');
    const olderRow = byTestId('installation-text-version-1');
    await click([...olderRow.querySelectorAll('button')].find((button) => button.textContent === texts.history.useAsDraft));

    expect(probe()).toEqual({ path: '/texts/privacy/es_CL', state: { draft: 'Uno.' } });
  });

  it('shows the load error with a retry, then the versions', async () => {
    vi.mocked(fetchInstallationText)
      .mockRejectedValueOnce(new Error('Request failed'))
      .mockResolvedValueOnce(documentWith([textVersion(2, 'Dos.'), textVersion(1, 'Uno.')]));

    await renderAt('/texts/privacy/es_CL/history');

    expect(container.querySelector('.alert-danger').textContent).toContain(texts.history.loadError);
    expect(byTestId('installation-text-version-2')).toBeNull();

    await click(buttonByText(texts.list.retry));

    expect(container.querySelector('.alert-danger')).toBeNull();
    expect(byTestId('installation-text-version-2').textContent).toContain('Ana Rojas');
    expect(fetchInstallationText).toHaveBeenCalledTimes(2);
  });

  it('says when a document has no versions of its own', async () => {
    vi.mocked(fetchInstallationText).mockResolvedValue(documentWith([]));

    await renderAt('/texts/terms/es_CL/history');

    expect(byTestId('installation-text-no-versions').textContent).toContain(texts.history.empty.title);
    expect(byTestId('installation-text-history')).toBeNull();
    expect(byTestId('installation-text-reset')).toBeNull();
  });
});
