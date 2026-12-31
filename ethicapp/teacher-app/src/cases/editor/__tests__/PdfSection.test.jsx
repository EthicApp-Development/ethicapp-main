import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { caseFormFromCase } from '../caseForm.js';
import PdfSection from '../sections/PdfSection.jsx';
import { caseFixture, testFile } from './editorFixtures.js';
import { renderSection } from './editorTestSupport.jsx';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('PdfSection on the create page', () => {
  it('offers a drop zone whose "choose a file" button opens the labelled file chooser', async () => {
    const user = userEvent.setup();
    const click = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => {});
    renderSection(PdfSection, { mode: 'create' });

    expect(screen.getByText('case_editor_pdf_drop')).toBeInTheDocument();
    expect(screen.getByText('case_editor_pdf_limits')).toBeInTheDocument();
    const choose = screen.getByRole('button', { name: 'case_editor_pdf_choose' });
    choose.focus();
    await user.keyboard('{Enter}');
    expect(click).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText('ethical_cases_attach_file')).toHaveAttribute('accept', 'application/pdf');
  });

  it('shows the chosen PDF, uploaded on save, and removes it', async () => {
    const user = userEvent.setup();
    const { latest } = renderSection(PdfSection, { mode: 'create' });

    await user.upload(screen.getByLabelText('ethical_cases_attach_file'), testFile('my-case.pdf', 'application/pdf', 421888));
    expect(screen.getByText('my-case.pdf')).toBeInTheDocument();
    expect(screen.getByText('412 KB · case_editor_pdf_uploads_on_save')).toBeInTheDocument();
    expect(latest.value.pdf.name).toBe('my-case.pdf');

    await user.click(screen.getByRole('button', { name: 'case_editor_pdf_remove' }));
    expect(screen.getByRole('button', { name: 'case_editor_pdf_choose' })).toBeInTheDocument();
    await waitFor(() => expect(latest.value.pdf).toBeNull());
  });

  it('takes a PDF dropped on the zone, and refuses another file at once', () => {
    const { latest } = renderSection(PdfSection, { mode: 'create' });
    const zone = screen.getByText('case_editor_pdf_drop').closest('.case-editor-pdf');

    fireEvent.drop(zone, { dataTransfer: { files: [testFile('notes.txt', 'text/plain')] } });
    expect(screen.getByText('ethical_cases_validation_pdf_type')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'case_editor_pdf_choose' })).toHaveAttribute('aria-invalid', 'true');

    fireEvent.drop(zone, { dataTransfer: { files: [testFile('dropped.pdf')] } });
    expect(screen.getByText('dropped.pdf')).toBeInTheDocument();
    expect(screen.queryByText('ethical_cases_validation_pdf_type')).not.toBeInTheDocument();
    return waitFor(() => expect(latest.value.pdf.name).toBe('dropped.pdf'));
  });

  it('says a PDF is required after a refused save', () => {
    renderSection(PdfSection, { mode: 'create', showProblems: true });

    expect(screen.getByRole('button', { name: 'case_editor_pdf_choose' }))
      .toHaveAccessibleDescription('ethical_cases_validation_pdf_required');
  });
});

describe('PdfSection on the edit page', () => {
  it('shows the stored PDF, its state, its first pages, "Open PDF" and "Replace PDF"', async () => {
    const user = userEvent.setup();
    const caseItem = caseFixture();
    renderSection(PdfSection, { mode: 'edit', value: caseFormFromCase(caseItem), caseItem });

    expect(screen.getByText('case_editor_pdf_current')).toBeInTheDocument();
    expect(screen.getByText('cases_status_ready')).toBeInTheDocument();
    expect(screen.getByText('case_editor_pdf_pages_other · 412 KB')).toBeInTheDocument();
    expect(screen.getAllByRole('img')).toHaveLength(3);
    expect(screen.getByRole('link', { name: 'case_view_open_pdf' })).toHaveAttribute('href', '/uploads/cases/42/case.pdf');

    await user.upload(screen.getByLabelText('ethical_cases_attach_file'), testFile('replacement.pdf'));
    expect(screen.getByText('replacement.pdf')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'case_editor_pdf_remove' }));
    expect(screen.getByRole('button', { name: 'cases_action_replace_pdf' })).toBeInTheDocument();
  });

  it('says the pages are being generated, from the latest processing state', () => {
    const caseItem = caseFixture();
    renderSection(PdfSection, {
      mode: 'edit',
      value: caseFormFromCase(caseItem),
      caseItem,
      documentProcessing: { status: 'processing', pageCount: 2 }
    });

    expect(screen.getByText('cases_status_processing')).toBeInTheDocument();
    expect(screen.getByText('case_editor_pdf_processing_note')).toBeInTheDocument();
    expect(screen.queryAllByRole('img')).toHaveLength(0);
  });

  it('lets a locked case open its PDF, not replace it', () => {
    const caseItem = caseFixture({ documentProcessing: { status: 'failed' } });
    renderSection(PdfSection, { mode: 'edit', value: caseFormFromCase(caseItem), caseItem, locked: true });

    expect(screen.getByText('cases_status_pdf_error')).toBeInTheDocument();
    expect(screen.getByText('case_editor_pdf_failed_note')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'case_view_open_pdf' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'cases_action_replace_pdf' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('ethical_cases_attach_file')).not.toBeInTheDocument();
  });
});
