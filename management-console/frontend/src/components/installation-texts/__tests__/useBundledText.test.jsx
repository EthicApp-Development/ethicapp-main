// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { fetchInstitutionTextValues } from '../../../api/installationTextsApi.js';
import { loadBundledText } from '../../../content/bundledTexts.js';
import { useBundledText } from '../useBundledText.js';

vi.mock('../../../api/installationTextsApi.js', () => ({
  fetchInstitutionTextValues: vi.fn()
}));

vi.mock('../../../content/bundledTexts.js', () => ({
  loadBundledText: vi.fn()
}));

let container;
let root;

function Probe({ documentKey, locale }) {
  const { status, text } = useBundledText(documentKey, locale);
  return <output data-testid="bundled">{`${status}:${text}`}</output>;
}

function shown() {
  return document.querySelector('[data-testid="bundled"]').textContent;
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

async function render(props) {
  await act(async () => {
    root.render(<Probe {...props} />);
  });
}

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  vi.mocked(fetchInstitutionTextValues).mockReset().mockResolvedValue(null);
  vi.mocked(loadBundledText).mockReset();
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  container.remove();
});

describe('useBundledText', () => {
  it('shows loading, then the text, and loading again for another document', async () => {
    const privacy = deferred();
    const terms = deferred();
    vi.mocked(loadBundledText).mockImplementation((documentKey) => (documentKey === 'privacy' ? privacy.promise : terms.promise));

    await render({ documentKey: 'privacy', locale: 'en_US' });
    expect(shown()).toBe('loading:');

    await act(async () => {
      privacy.resolve('Privacy text');
    });
    expect(shown()).toBe('ready:Privacy text');

    await render({ documentKey: 'terms', locale: 'en_US' });
    expect(shown()).toBe('loading:');

    await act(async () => {
      terms.resolve('Terms text');
    });
    expect(shown()).toBe('ready:Terms text');
  });

  it('drops the answer for a document no longer asked for', async () => {
    const privacy = deferred();
    vi.mocked(loadBundledText).mockImplementation((documentKey) => (
      documentKey === 'privacy' ? privacy.promise : Promise.resolve('Terms text')
    ));

    await render({ documentKey: 'privacy', locale: 'en_US' });
    await render({ documentKey: 'terms', locale: 'en_US' });
    expect(shown()).toBe('ready:Terms text');

    await act(async () => {
      privacy.resolve('Privacy text');
    });
    expect(shown()).toBe('ready:Terms text');
  });

  it('says failed when the bundled file cannot be loaded', async () => {
    vi.mocked(loadBundledText).mockRejectedValue(new Error('missing'));

    await render({ documentKey: 'privacy', locale: 'en_US' });
    expect(shown()).toBe('failed:');
  });
});
