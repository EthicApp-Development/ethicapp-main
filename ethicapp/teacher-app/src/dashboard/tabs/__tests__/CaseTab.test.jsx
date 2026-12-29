// The dashboard's Caso tab (#1530): the shared case viewer over GET
// /cases/:id, rendered pages when ready and the protected PDF otherwise.
import { render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { I18nContext } from '@ethicapp/shared/i18n/i18nContext.js';
import { createCatalogTranslator } from '@ethicapp/shared/i18n/translator.js';
import { TEACHER_CATALOGS } from '../../../i18n/catalogs.js';
import CaseTab from '../CaseTab.jsx';

const SPANISH = Object.freeze({ locale: 'es_CL', t: createCatalogTranslator(TEACHER_CATALOGS, 'es_CL', 'en_US') });
const ENGLISH = Object.freeze({ locale: 'en_US', t: createCatalogTranslator(TEACHER_CATALOGS, 'en_US', 'en_US') });

const PDF_PATH = '/uploads/cases/7/case.pdf';

function caseItem(status, extra = {}) {
  return {
    id: 5,
    title: 'El dilema del puente',
    pdfPath: PDF_PATH,
    documentProcessing: status ? { status } : null,
    representations: [],
    videos: [],
    documents: [],
    ...extra
  };
}

const RENDERED = Object.freeze({
  representations: [
    { rel: 'content', href: PDF_PATH, mediaType: 'application/pdf' },
    { rel: 'rendered-image', href: '/uploads/cases/7/pages/2.png', mediaType: 'image/png', pageNumber: 2 },
    { rel: 'rendered-image', href: '/uploads/cases/7/pages/1.png', mediaType: 'image/png', pageNumber: 1 }
  ]
});

function fakeApi({ cases, processing = [] }) {
  const caseAnswers = [...cases];
  const processingAnswers = [...processing];
  return {
    caseById: vi.fn(async () => {
      const answer = caseAnswers.length > 1 ? caseAnswers.shift() : caseAnswers[0];
      if (answer instanceof Error) {
        throw answer;
      }
      return structuredClone(answer);
    }),
    caseDocumentProcessing: vi.fn(async () => {
      const answer = processingAnswers.length > 1 ? processingAnswers.shift() : processingAnswers[0];
      if (answer instanceof Error) {
        throw answer;
      }
      return answer;
    })
  };
}

function renderTab(api, { i18n = SPANISH, pollIntervalMs = 10 } = {}) {
  return render(
    <I18nContext.Provider value={i18n}>
      <CaseTab caseId={5} api={api} pollIntervalMs={pollIntervalMs} />
    </I18nContext.Provider>
  );
}

const pdfFrame = (container) => container.querySelector('iframe');

describe('CaseTab', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('shows the rendered pages of a processed case, in order, and no PDF', async () => {
    const api = fakeApi({ cases: [caseItem('completed', RENDERED)] });
    const { container } = renderTab(api);

    const pages = await screen.findAllByRole('img');
    expect(pages.map((page) => page.getAttribute('alt')))
      .toEqual(['Página 1 del documento del caso', 'Página 2 del documento del caso']);
    expect(pages[0]).toHaveAttribute('src', '/uploads/cases/7/pages/1.png');
    expect(screen.getByRole('heading', { level: 3, name: 'El dilema del puente' })).toBeInTheDocument();
    expect(pdfFrame(container)).toBeNull();
    expect(screen.getByRole('link', { name: 'Abrir en nueva pestaña' })).toHaveAttribute('href', PDF_PATH);
    expect(api.caseById).toHaveBeenCalledWith(5);
    expect(api.caseDocumentProcessing).not.toHaveBeenCalled();
  });

  it('shows the protected PDF while the pages render, and the pages once they are ready', async () => {
    const api = fakeApi({
      cases: [caseItem('pending'), caseItem('completed', RENDERED)],
      processing: [{ status: 'processing' }, { status: 'completed' }]
    });
    const { container } = renderTab(api, { i18n: ENGLISH });

    expect(await screen.findByText('The case document is being processed.')).toBeInTheDocument();
    expect(pdfFrame(container)).toHaveAttribute('src', `${PDF_PATH}#toolbar=0&navpanes=0&scrollbar=1`);
    expect(screen.queryByRole('img')).toBeNull();

    await waitFor(() => expect(screen.getAllByRole('img')).toHaveLength(2));
    expect(pdfFrame(container)).toBeNull();
    expect(api.caseDocumentProcessing.mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(api.caseById).toHaveBeenCalledTimes(2);
  });

  it('keeps the PDF and says so when the pages could not be rendered, without checking again', async () => {
    const api = fakeApi({ cases: [caseItem('failed')] });
    const { container } = renderTab(api);

    expect(await screen.findByRole('alert')).toHaveTextContent('No se pudo procesar el documento del caso.');
    expect(pdfFrame(container)).toHaveAttribute('src', expect.stringContaining(PDF_PATH));
    expect(api.caseDocumentProcessing).not.toHaveBeenCalled();
  });

  it('stops checking once its render fails while the tab is open', async () => {
    const api = fakeApi({ cases: [caseItem('processing')], processing: [{ status: 'failed' }] });
    renderTab(api);

    expect(await screen.findByRole('alert')).toHaveTextContent('No se pudo procesar el documento del caso.');
    const checks = api.caseDocumentProcessing.mock.calls.length;
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(api.caseDocumentProcessing).toHaveBeenCalledTimes(checks);
  });

  it('lists the case\'s documents below the case document', async () => {
    const url = 'https://docs.google.com/document/d/abcdefghijklmnopqrstuvwxyz0123456789/preview';
    const api = fakeApi({
      cases: [caseItem('completed', {
        ...RENDERED,
        documents: [{ url, position: 0, availability: { status: 'available', name: 'Pauta de discusión' } }]
      })]
    });
    renderTab(api);

    const link = await screen.findByRole('link', { name: /Pauta de discusión/ });
    expect(link).toHaveAttribute('href', url);
    expect(screen.getByRole('heading', { name: 'Material complementario' })).toBeInTheDocument();
  });

  it('says so when the case cannot be read', async () => {
    const api = fakeApi({ cases: [Object.assign(new Error('Not found'), { status: 404 })] });
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    renderTab(api);

    expect(await screen.findByRole('alert'))
      .toHaveTextContent('No se pudo cargar el caso. Recarga la página para intentarlo de nuevo.');
    expect(consoleError).toHaveBeenCalledWith('[CaseTab] Cannot read the case.', expect.any(Error));
  });
});
