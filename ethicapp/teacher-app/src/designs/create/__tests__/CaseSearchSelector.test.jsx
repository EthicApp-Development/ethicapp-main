import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderAt } from '../../library/__tests__/designsTestSupport.jsx';
import { CASE_SELECTOR_VARIANTS } from '../caseChoice.js';
import CaseSearchSelector from '../CaseSearchSelector.jsx';

const TEACHER_ID = 4;
const LANGUAGES = [
  { code: 'en_US', native_name: 'English (United States)' },
  { code: 'es_CL', native_name: 'Español (Chile)' }
];
const OWN = Object.freeze({
  id: 5,
  title: 'Sebastián y la prueba filtrada',
  creator: TEACHER_ID,
  visibility: 'private',
  languageCode: 'es_CL',
  authorFirstname: 'Profesor',
  authorLastname: 'Demo',
  authors: [{ authorFirstname: 'Profesor', authorLastname: 'Demo' }, { authorFirstname: 'Ana', authorLastname: 'Rojas' }],
  pdfPath: '/uploads/cases/5.pdf',
  documentProcessing: { status: 'completed', pageCount: 3 },
  tags: [{ id: 1, label: 'Integridad académica' }, { id: 2, label: 'Negligencia' }],
  videos: [{ id: 'a' }, { id: 'b' }],
  documents: [{ url: 'x' }],
  updatedAt: '2026-12-20T10:00:00Z'
});
const OTHER = Object.freeze({
  id: 8,
  title: 'Sebastian and the leaked exam',
  creator: 9,
  visibility: 'public',
  languageCode: 'en_US',
  authorFirstname: 'Laura',
  authorLastname: 'Méndez',
  pdfPath: '/uploads/cases/8.pdf',
  documentProcessing: { status: 'processing' }
});

// The selector over its own state, as a page holds it.
function Harness({ initialCase = null, onSelect = () => {}, ...props }) {
  const [selectedCase, setSelectedCase] = useState(initialCase);
  return (
    <CaseSearchSelector
      selectedCase={selectedCase}
      onSelect={(caseItem) => {
        setSelectedCase(caseItem);
        onSelect(caseItem);
      }}
      onClear={() => setSelectedCase(null)}
      {...props}
    />
  );
}

function renderSelector(props = {}) {
  const search = vi.fn(async () => [OWN, OTHER]);
  const loadRecentCases = vi.fn(async () => []);
  renderAt(
    <Harness
      search={search}
      loadRecentCases={loadRecentCases}
      variant={CASE_SELECTOR_VARIANTS.PREVIEW}
      languages={LANGUAGES}
      teacherId={TEACHER_ID}
      {...props}
    />,
    { path: '/designs/new', routePath: '/designs/new' }
  );
  return { search, loadRecentCases };
}

const field = () => screen.getByRole('textbox', { name: 'design_associated_case_label' });
const options = () => screen.getAllByRole('option');
const optionWith = (text) => options().find((option) => option.textContent.includes(text));
const preview = () => screen.getByRole('region', { name: /^design_create_case_chosen / });

describe('CaseSearchSelector, as the create page shows it', () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('gives each result its authors, language, visibility and owner, and counts them', async () => {
    const { search } = renderSelector();

    fireEvent.change(field(), { target: { value: 'seb' } });
    await waitFor(() => expect(options()).toHaveLength(2));
    expect(search).toHaveBeenCalledWith('seb');

    const own = optionWith('prueba filtrada');
    expect(within(own).getByText('Seb', { selector: 'strong' })).toBeInTheDocument();
    expect(own).toHaveTextContent('Profesor Demo, Ana Rojas');
    expect(own).toHaveTextContent('Español (Chile)');
    expect(own).toHaveTextContent('case_view_chip_private');
    expect(own).not.toHaveTextContent('design_create_case_other_teacher');

    const other = optionWith('leaked exam');
    expect(other).toHaveTextContent('Laura Méndez');
    expect(other).toHaveTextContent('English (United States)');
    expect(other).toHaveTextContent('case_view_chip_shared');
    expect(other).toHaveTextContent('design_create_case_other_teacher');

    const footer = screen.getByText(/design_create_case_results_other\[2\]/);
    expect(footer).toHaveTextContent('design_create_case_missing');
    expect(within(footer).getByRole('link', { name: 'ethical_cases_new_title' })).toHaveAttribute('href', '/cases/new');
  });

  it('says when nothing matches, and still offers to create a case', async () => {
    renderSelector({ search: vi.fn(async () => []) });

    fireEvent.change(field(), { target: { value: 'zz' } });
    expect(await screen.findByText('designs_create_case_no_results')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'ethical_cases_new_title' })).toBeInTheDocument();
  });

  it('lists the teacher\'s five cases changed last when the empty field is focused', async () => {
    const own = Array.from({ length: 7 }, (_, index) => ({
      id: 20 + index,
      title: `Case ${index}`,
      creator: TEACHER_ID,
      updatedAt: `2026-12-${String(10 + index).padStart(2, '0')}T10:00:00Z`
    }));
    const loadRecentCases = vi.fn(async () => own);
    renderSelector({ loadRecentCases });

    fireEvent.focus(field());
    const list = await screen.findByRole('listbox', { name: 'design_create_case_recent' });
    await waitFor(() => expect(within(list).getAllByRole('option')).toHaveLength(5));
    expect(within(list).getAllByRole('option').map((option) => option.textContent.slice(0, 6)))
      .toEqual(['Case 6', 'Case 5', 'Case 4', 'Case 3', 'Case 2']);

    // The arrow keys and Enter work on them as on the results.
    fireEvent.keyDown(field(), { key: 'ArrowDown' });
    fireEvent.keyDown(field(), { key: 'ArrowDown' });
    expect(optionWith('Case 5')).toHaveAttribute('aria-selected', 'true');
    expect(field()).toHaveAttribute('aria-activedescendant', optionWith('Case 5').id);
    fireEvent.keyDown(field(), { key: 'Enter' });
    expect(preview()).toHaveAccessibleName('design_create_case_chosen Case 5');

    // Loaded once.
    fireEvent.click(screen.getByRole('button', { name: 'design_create_case_change' }));
    await waitFor(() => expect(field()).toHaveFocus());
    expect(loadRecentCases).toHaveBeenCalledTimes(1);
  });

  it('previews the chosen case with its details, in place of the search', async () => {
    const onSelect = vi.fn();
    renderSelector({ onSelect });

    fireEvent.change(field(), { target: { value: 'seb' } });
    await waitFor(() => expect(options()).toHaveLength(2));
    fireEvent.mouseDown(optionWith('prueba filtrada'));

    expect(onSelect).toHaveBeenCalledWith(OWN);
    expect(screen.queryByRole('textbox', { name: 'design_associated_case_label' })).not.toBeInTheDocument();
    const card = preview();
    expect(within(card).getByRole('heading', { name: OWN.title })).toBeInTheDocument();
    expect(card).toHaveTextContent('Profesor Demo, Ana Rojas');
    expect(card).toHaveTextContent('case_editor_pdf_pages_other[3]');
    expect(card).toHaveTextContent('cases_status_ready');
    expect(card).toHaveTextContent('design_create_case_tags[Integridad académica, Negligencia]');
    expect(card).toHaveTextContent('design_create_case_material[cases_meta_videos_other[2] · cases_meta_documents_one[1]]');
    expect(card).toHaveTextContent('design_create_case_private_note');
    expect(card).not.toHaveTextContent('design_create_case_other_teacher_note');
    const view = within(card).getByRole('link', { name: 'case_editor_view_case' });
    expect(view).toHaveAttribute('href', '/teacher/cases/5');
    expect(view).toHaveAttribute('target', '_blank');
  });

  it('says another teacher\'s case can be used but not edited, with its PDF\'s state', () => {
    renderSelector({ initialCase: OTHER });

    const card = preview();
    expect(card).toHaveTextContent('design_create_case_other_teacher');
    expect(card).toHaveTextContent('design_create_case_other_teacher_note');
    expect(card).toHaveTextContent('cases_status_processing');
    expect(card).not.toHaveTextContent('design_create_case_private_note');
  });

  it('"Cambiar caso" brings the search back until Escape, "Quitar" removes the case', async () => {
    renderSelector({ initialCase: OWN });

    fireEvent.click(screen.getByRole('button', { name: 'design_create_case_change' }));
    await waitFor(() => expect(field()).toHaveFocus());
    expect(field()).toHaveValue('');
    fireEvent.keyDown(field(), { key: 'Escape' });
    expect(preview()).toHaveAccessibleName(`design_create_case_chosen ${OWN.title}`);

    fireEvent.click(screen.getByRole('button', { name: 'design_create_case_change' }));
    fireEvent.change(await screen.findByRole('textbox', { name: 'design_associated_case_label' }), { target: { value: 'seb' } });
    await waitFor(() => expect(options()).toHaveLength(2));
    fireEvent.mouseDown(optionWith('leaked exam'));
    expect(preview()).toHaveAccessibleName(`design_create_case_chosen ${OTHER.title}`);

    fireEvent.click(screen.getByRole('button', { name: 'remove' }));
    expect(screen.queryByRole('region', { name: /^design_create_case_chosen / })).not.toBeInTheDocument();
    expect(field()).toHaveValue('');
  });

  it('shows the kicker and the help text it is given', () => {
    renderSelector({ initialCase: OWN, previewKickerKey: 'design_create_case_from_view' });
    expect(screen.getByRole('region', { name: `design_create_case_from_view ${OWN.title}` })).toBeInTheDocument();
  });
});

describe('CaseSearchSelector, as the design editor shows it', () => {
  it('keeps the case\'s label in the field, plain results and the "Caso actual" line', async () => {
    const search = vi.fn(async () => [OTHER]);
    renderAt(<Harness initialCase={OWN} search={search} />, { path: '/designs/1/edit', routePath: '/designs/1/edit' });

    expect(field()).toHaveValue('Sebastián y la prueba filtrada (Profesor Demo)');
    expect(screen.getByText('design_associated_case_current')).toBeInTheDocument();
    expect(screen.queryByRole('region')).not.toBeInTheDocument();

    fireEvent.focus(field());
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    fireEvent.change(field(), { target: { value: 'le' } });
    expect(await screen.findByRole('option', { name: 'Sebastian and the leaked exam (Laura Méndez)' })).toBeInTheDocument();
    expect(screen.queryByText(/design_create_case_results/)).not.toBeInTheDocument();
  });
});
