import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { caseFormFromCase, emptyCaseForm } from '../caseForm.js';
import { MATERIAL_SUPPORT } from '../useCaseFormOptions.js';
import DocumentsSection from '../sections/DocumentsSection.jsx';
import { apiRefusal, caseDocument, googleDocumentId } from './editorFixtures.js';
import { renderSection } from './editorTestSupport.jsx';

const DOCUMENT_URL = `https://docs.google.com/document/d/${googleDocumentId(1)}/edit`;

function preview(number, overrides = {}) {
  const id = googleDocumentId(number);
  return {
    kind: 'drive_file',
    product: 'document',
    id,
    resourceKey: null,
    url: `https://docs.google.com/document/d/${id}/preview`,
    name: 'Interview transcript',
    mimeType: 'application/vnd.google-apps.document',
    modifiedTime: '2026-12-12T15:20:00Z',
    ...overrides
  };
}

function renderDocuments({ documents = [], previewDocument = vi.fn(), ...props } = {}) {
  const value = { ...emptyCaseForm(), documents: caseFormFromCase({ documents }).documents };
  return {
    previewDocument,
    ...renderSection(DocumentsSection, { value, previewDocument, support: MATERIAL_SUPPORT.ENABLED, ...props })
  };
}

function names() {
  const list = screen.queryByRole('list', { name: 'case_documents_list_label' });
  return list ? within(list).getAllByRole('listitem').map((item) => item.querySelector('strong').textContent) : [];
}

describe('DocumentsSection', () => {
  it('previews a valid Google document URL and adds it, with its type', async () => {
    const user = userEvent.setup();
    const { previewDocument, latest } = renderDocuments({ previewDocument: vi.fn(async () => preview(1)) });

    expect(screen.getByText('case_documents_empty')).toBeInTheDocument();
    await user.type(screen.getByRole('textbox', { name: 'case_documents_url_label' }), DOCUMENT_URL);
    await user.click(screen.getByRole('button', { name: 'case_documents_add' }));
    const shown = await screen.findByRole('group', { name: 'Interview transcript' });
    expect(shown).toHaveTextContent('case_documents_type_document');
    expect(shown).toHaveTextContent('case_documents_modified:');
    expect(previewDocument).toHaveBeenCalledWith(DOCUMENT_URL);

    await user.click(within(shown).getByRole('button', { name: 'case_documents_add_to_case' }));
    expect(names()).toEqual(['Interview transcript']);
    await waitFor(() => expect(latest.value.documents.map((document) => document.url))
      .toEqual([`https://docs.google.com/document/d/${googleDocumentId(1)}/preview`]));
  });

  it('refuses a URL that is not a Google document\'s', async () => {
    const user = userEvent.setup();
    const { previewDocument } = renderDocuments();

    await user.type(screen.getByRole('textbox', { name: 'case_documents_url_label' }), 'https://example.com/document/d/nothing');
    await user.keyboard('{Enter}');
    expect(screen.getByRole('alert')).toHaveTextContent('case_documents_error_invalid_url');
    expect(previewDocument).not.toHaveBeenCalled();
  });

  it('says why a preview failed', async () => {
    const user = userEvent.setup();
    renderDocuments({ previewDocument: vi.fn(async () => { throw apiRefusal(422, 'not_public'); }) });

    await user.type(screen.getByRole('textbox', { name: 'case_documents_url_label' }), DOCUMENT_URL);
    await user.click(screen.getByRole('button', { name: 'case_documents_add' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('case_documents_error_not_public');
  });

  it('refuses a document already in the list, whatever link it came from', async () => {
    const user = userEvent.setup();
    renderDocuments({ documents: [caseDocument(1)] });

    await user.type(screen.getByRole('textbox', { name: 'case_documents_url_label' }), DOCUMENT_URL);
    await user.click(screen.getByRole('button', { name: 'case_documents_add' }));
    expect(screen.getByRole('alert')).toHaveTextContent('case_documents_error_duplicate');
  });

  it('moves and removes documents, and shows Google\'s warnings and a refused save\'s mark', async () => {
    const user = userEvent.setup();
    const value = {
      ...emptyCaseForm(),
      documents: caseFormFromCase({ documents: [caseDocument(1, { status: 'not_public' }), caseDocument(2)] }).documents,
      documentFieldErrors: { [`drive_file:${googleDocumentId(2)}`]: 'case_documents_error_not_found' }
    };
    const { latest } = renderSection(DocumentsSection, {
      value,
      previewDocument: vi.fn(),
      support: MATERIAL_SUPPORT.ENABLED
    });

    expect(screen.getByText('case_documents_availability_not_public')).toBeInTheDocument();
    expect(screen.getByText('case_documents_error_not_found')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'case_documents_move_down: Document 1' }));
    expect(names()).toEqual(['Document 2', 'Document 1']);
    await user.click(screen.getByRole('button', { name: 'case_documents_remove: Document 2' }));
    expect(names()).toEqual(['Document 1']);
    await waitFor(() => expect(latest.value.documentFieldErrors).toEqual({}));
  });

  it('holds at most 20 documents', () => {
    renderDocuments({ documents: Array.from({ length: 20 }, (_unused, index) => caseDocument(index + 1)) });

    expect(screen.getByText('case_documents_limit_reached')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'case_documents_add' })).toBeDisabled();
  });

  it('says when Google support could not be checked', () => {
    renderDocuments({ support: MATERIAL_SUPPORT.ERROR });

    expect(screen.getByText('case_documents_support_error')).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });
});
