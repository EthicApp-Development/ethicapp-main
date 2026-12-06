import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';

import DocumentListTable from '../DocumentListTable.jsx';
import LegalTextPreview from '../LegalTextPreview.jsx';
import PublishReviewView from '../PublishReviewView.jsx';
import TextEditorView from '../TextEditorView.jsx';
import VersionHistoryTable from '../VersionHistoryTable.jsx';
import { MAX_CONTENT_LENGTH, editorState } from '../installationTexts.js';

// Without an I18n provider, t() returns the translation key, so assertions
// look for keys instead of localized text.
const noop = () => {};
const PUBLISHED_AT = '2026-12-05T10:42:00.000Z';

function render(element) {
  return renderToStaticMarkup(<MemoryRouter>{element}</MemoryRouter>);
}

function isDisabled(html, testId) {
  const tag = html.match(new RegExp(`<button[^>]*data-testid="${testId}"[^>]*>`))?.[0];
  if (!tag) {
    throw new Error(`no button ${testId}`);
  }
  return tag.includes('disabled=""');
}

describe('LegalTextPreview', () => {
  it('renders an installation text as the auth frontend does', () => {
    const html = render(
      <LegalTextPreview markdown={[
        '## Sus derechos',
        '',
        '- Acceso',
        '- Supresión',
        '',
        'Escriba a [la oficina](mailto:dpo@example.org) o lea [la guía](https://example.org/guia).',
        'Una línea sigue a la otra.',
        '',
        'Vea la [política](/privacy). <script>alert(1)</script> [x](javascript:alert(1))'
      ].join('\n')}
      />
    );

    expect(html).toContain('<h2 class="h4 mt-4">Sus derechos</h2>');
    expect(html).toContain('<ul><li>Acceso</li><li>Supresión</li></ul>');
    expect(html).toContain('<a href="mailto:dpo@example.org">la oficina</a>');
    expect(html).toContain('<a href="https://example.org/guia" target="_blank" rel="noopener noreferrer">la guía');
    // A single newline is a space.
    expect(html).toContain('la guía<span class="visually-hidden"> (pages.installationTexts.preview.newTabHint)</span></a>. Una línea');
    // Site paths are for bundled texts only; HTML and other links stay text.
    expect(html).not.toContain('href="/privacy"');
    expect(html).toContain('[política](/privacy)');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).not.toContain('href="javascript');
  });

  it('shows the empty message without text', () => {
    expect(render(<LegalTextPreview markdown={'  \n'} emptyText="No text" />)).toContain('No text');
  });
});

describe('TextEditorView', () => {
  function renderEditor(draft, { baseline = 'Published', currentContent = 'Published', bundledNotice = '' } = {}) {
    return render(
      <TextEditorView
        documentKey="privacy"
        draft={draft}
        state={editorState({ draft, baseline, currentContent })}
        bundledNotice={bundledNotice}
        bundledAvailable
        onChange={noop}
        onLoadBundled={noop}
        onDiscard={noop}
        onCancel={noop}
        onReview={noop}
      />
    );
  }

  it('offers to publish a changed text', () => {
    const html = renderEditor('Published, changed');

    expect(isDisabled(html, 'installation-text-review')).toBe(false);
    expect(html).toContain('pages.installationTexts.editor.count');
    expect(html).not.toContain('installation-text-over-limit');
  });

  it('refuses a text over the limit', () => {
    const html = renderEditor('x'.repeat(MAX_CONTENT_LENGTH + 1));

    expect(html).toContain('installation-text-over-limit');
    expect(html.match(/<small[^>]*data-testid="installation-text-count"[^>]*>/u)[0]).toContain('text-danger');
    expect(html).toContain('is-invalid');
    expect(isDisabled(html, 'installation-text-review')).toBe(true);
  });

  it('refuses an empty text and says why in the preview', () => {
    const html = renderEditor('');

    expect(html).toContain('installation-text-preview-empty');
    expect(html).toContain('pages.installationTexts.editor.emptyPreview');
    expect(isDisabled(html, 'installation-text-review')).toBe(true);
  });

  it('refuses the unchanged published text', () => {
    const html = renderEditor('Published');

    expect(isDisabled(html, 'installation-text-review')).toBe(true);
    expect(html).toContain('pages.installationTexts.editor.unchangedHint');
  });

  it('warns about links to site paths and about a loaded bundled text', () => {
    const html = renderEditor('Read the [policy](/privacy).', { bundledNotice: 'valuesUnavailable' });

    expect(html).toContain('installation-text-site-links');
    expect(html).toContain('pages.installationTexts.editor.bundledNotice.valuesUnavailable');
  });
});

describe('DocumentListTable', () => {
  it('shows each document with the text users see now', () => {
    const html = render(
      <DocumentListTable documents={[
        {
          documentKey: 'privacy',
          locale: 'es_CL',
          source: 'installation',
          version: 3,
          publishedAt: PUBLISHED_AT,
          publishedBy: { id: 7, name: 'Ana Rojas' }
        },
        { documentKey: 'privacy', locale: 'en_US', source: 'bundled', version: null, publishedAt: null, publishedBy: null },
        {
          documentKey: 'terms',
          locale: 'es_CL',
          source: 'bundled',
          version: 2,
          publishedAt: PUBLISHED_AT,
          publishedBy: { id: 99, name: null }
        }
      ]}
      />
    );

    expect(html).toContain('href="/texts/privacy/es_CL"');
    expect(html).toContain('href="/texts/privacy/es_CL/history"');
    expect(html).toContain('href="/texts/privacy/en_US"');
    // A document that never changed has no history.
    expect(html).not.toContain('href="/texts/privacy/en_US/history"');
    // A document that returned to the bundled text keeps its history.
    expect(html).toContain('href="/texts/terms/es_CL/history"');
    expect(html).toContain('pages.installationTexts.list.installationVersion');
    expect(html).toContain('pages.installationTexts.list.unchanged');
  });
});

describe('VersionHistoryTable', () => {
  const versions = [
    {
      id: 30, version: 3, kind: 'bundled', content: null, changeReason: null, publishedAt: PUBLISHED_AT, publishedBy: { id: 7, name: 'Ana' }
    },
    {
      id: 20, version: 2, kind: 'text', content: 'Dos', changeReason: 'Corrección de contacto', publishedAt: PUBLISHED_AT, publishedBy: { id: 99, name: null }
    },
    {
      id: 10, version: 1, kind: 'text', content: 'Uno', changeReason: null, publishedAt: PUBLISHED_AT, publishedBy: { id: 7, name: 'Ana' }
    }
  ];

  function renderHistory(rows) {
    return render(
      <VersionHistoryTable
        versions={rows}
        bundledAvailable
        onView={noop}
        onUseAsDraft={noop}
        onViewBundled={noop}
        onUseBundledAsDraft={noop}
      />
    );
  }

  it('lists the versions newest first, then the bundled text', () => {
    const html = renderHistory(versions);
    const rows = html.match(/<tr data-testid="installation-text-version-[^"]+"/gu);

    expect(rows).toEqual([
      '<tr data-testid="installation-text-version-3"',
      '<tr data-testid="installation-text-version-2"',
      '<tr data-testid="installation-text-version-1"',
      '<tr data-testid="installation-text-version-bundled"'
    ]);
    expect(html.match(/pages\.installationTexts\.history\.current/gu)).toHaveLength(1);
    expect(html).toContain('pages.installationTexts.history.returnedToBundled');
    expect(html).toContain('Corrección de contacto');
    expect(html).toContain('pages.installationTexts.unknownPublisher');
    // Version, published, by, reason, accepted by (#1250), actions.
    expect(html.match(/<th /gu)).toHaveLength(6);
    expect(html).toContain('pages.installationTexts.history.columns.acceptedBy');
    // Without figures every accepted-by cell shows a dash.
    expect(html).toMatch(/data-testid="installation-text-accepted-by-bundled">—</u);
  });

  it('offers "use as draft" for every text but the current one', () => {
    const current = renderHistory(versions.slice(1));
    const currentRow = current.match(/<tr data-testid="installation-text-version-2".*?<\/tr>/u)[0];
    const olderRow = current.match(/<tr data-testid="installation-text-version-1".*?<\/tr>/u)[0];

    expect(currentRow).toContain('pages.installationTexts.history.view');
    expect(currentRow).not.toContain('pages.installationTexts.history.useAsDraft');
    expect(olderRow).toContain('pages.installationTexts.history.useAsDraft');

    // After a return to the bundled text, the latest text can be a draft again.
    const afterReturn = renderHistory(versions);
    expect(afterReturn.match(/<tr data-testid="installation-text-version-2".*?<\/tr>/u)[0])
      .toContain('pages.installationTexts.history.useAsDraft');
    expect(afterReturn.match(/<tr data-testid="installation-text-version-3".*?<\/tr>/u)[0])
      .not.toContain('pages.installationTexts.history.view');
  });
});

describe('PublishReviewView', () => {
  it('lists the consequences and the changes from the current version', () => {
    const html = render(
      <PublishReviewView
        documentKey="privacy"
        locale="es_CL"
        draft={'## A\n\nNuevo.'}
        nextVersion={4}
        current={{ version: 3, publishedAt: PUBLISHED_AT }}
        previousText={'## A\n\nViejo.'}
        changeReason=""
        busy={false}
        onChangeReason={noop}
        onBack={noop}
        onPublish={noop}
      />
    );

    expect(html).toContain('pages.installationTexts.publish.consequences.replacesVersion');
    expect(html).toContain('pages.installationTexts.publish.consequences.visible');
    expect(html).toContain('pages.installationTexts.publish.consequences.audit');
    expect(html).toContain('pages.installationTexts.publish.changesFromVersion');
    expect(html).toContain('data-testid="installation-text-changes"');
    expect(isDisabled(html, 'installation-text-publish')).toBe(false);
  });

  it('refuses a reason over 200 characters', () => {
    const html = render(
      <PublishReviewView
        documentKey="terms"
        locale="en_US"
        draft="Text"
        nextVersion={1}
        current={null}
        previousText={null}
        changeReason={'r'.repeat(201)}
        busy={false}
        onChangeReason={noop}
        onBack={noop}
        onPublish={noop}
      />
    );

    expect(html).toContain('pages.installationTexts.publish.consequences.replacesBundled');
    expect(html).not.toContain('installation-text-changes');
    expect(isDisabled(html, 'installation-text-publish')).toBe(true);
  });
});
