import { useEffect } from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import CaseEditorBar from '../CaseEditorBar.jsx';
import CaseForm from '../CaseForm.jsx';
import { caseFormFromCase, emptyCaseForm } from '../caseForm.js';
import { useCaseForm } from '../useCaseForm.js';
import {
  ANALYSIS_SERVICES,
  caseFixture,
  fakeServices,
  formOptions,
  testFile
} from './editorFixtures.js';

/**
 * The editor as the pages will mount it: the bar above the form, on one
 * useCaseForm. `onSave(value)` gets what requestSave returns; `latest.form`
 * is the hook's last state.
 */
export function renderEditor({
  initialValue = emptyCaseForm(),
  mode = 'create',
  locked = false,
  options = formOptions(),
  services = fakeServices(),
  caseItem = null,
  onSave = vi.fn(),
  onDuplicate = null
} = {}) {
  const latest = { form: null };
  function Editor() {
    const form = useCaseForm({
      initialValue,
      mode,
      locked,
      analysisOffered: (options.analysisServices?.length ?? 0) > 0
    });
    useEffect(() => {
      latest.form = form;
    });
    const save = () => {
      const value = form.requestSave();
      if (value) {
        onSave(value);
      }
    };
    return (
      <>
        <CaseEditorBar
          form={form}
          title={caseItem?.title}
          caseId={caseItem?.id ?? null}
          onSave={save}
          onCancel={() => {}}
        />
        <CaseForm
          form={form}
          options={options}
          services={services}
          caseItem={caseItem}
          onSave={save}
          onCancel={() => {}}
          onDuplicate={onDuplicate}
        />
      </>
    );
  }
  const result = render(<MemoryRouter><Editor /></MemoryRouter>);
  return { ...result, latest, services, onSave };
}

function sectionHeadings() {
  return screen.getAllByRole('heading', { level: 2 })
    .filter((heading) => heading.classList.contains('case-editor-section-title'))
    .map((heading) => heading.textContent.replace(' *', ''));
}

function index() {
  return screen.getByRole('navigation', { name: 'case_editor_index_title' });
}

function indexLink(name) {
  return within(index()).getByRole('link', { name: new RegExp(`^${name}`, 'u') });
}

async function fillRequired(user) {
  await user.type(screen.getByRole('textbox', { name: 'title' }), 'A case');
  await user.upload(screen.getByLabelText('ethical_cases_attach_file'), testFile());
  await user.type(screen.getAllByRole('textbox', { name: 'author_firstname' })[0], 'Ada');
  await user.type(screen.getAllByRole('textbox', { name: 'author_lastname' })[0], 'Lovelace');
  await user.type(screen.getAllByRole('textbox', { name: 'case_editor_author_email' })[0], 'ada@example.com');
}

describe('CaseForm on the create page', () => {
  it('lays the sections out in the decided order, with the index and the analyses offered', () => {
    renderEditor({ options: formOptions({ analysisServices: ANALYSIS_SERVICES }) });

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('ethical_cases_new_title');
    expect(sectionHeadings()).toEqual([
      'case_editor_section_content',
      'ethical_cases_file',
      'case_videos_section',
      'case_documents_section',
      'ethical_case_authors',
      'case_editor_section_sharing',
      'case_analysis_section'
    ]);
    expect(within(index()).getAllByRole('link')).toHaveLength(7);
    expect(indexLink('case_editor_section_content')).toHaveAttribute('aria-current', 'location');
    expect(indexLink('case_analysis_section')).toHaveTextContent('case_editor_section_optional');
    // A new case's sharing starts complete.
    expect(indexLink('case_editor_section_sharing')).toHaveTextContent('case_editor_section_complete');
    expect(screen.getAllByRole('button', { name: 'save' })).toHaveLength(2);
  });

  it('leaves the analyses out when no service can analyse cases', () => {
    renderEditor();

    expect(screen.queryByRole('group', { name: 'case_analysis_section' })).not.toBeInTheDocument();
    expect(within(index()).queryByRole('link', { name: /case_analysis_section/u })).not.toBeInTheDocument();
  });

  it('refuses to save with problems: the summary lists them, the bar counts them, the index marks their sections', async () => {
    const user = userEvent.setup();
    const { onSave } = renderEditor();

    await user.click(screen.getAllByRole('button', { name: 'save' })[1]);
    expect(onSave).not.toHaveBeenCalled();
    const summary = screen.getByRole('region', { name: 'case_editor_problems_heading_other' });
    await waitFor(() => expect(summary).toHaveFocus());
    expect(within(summary).getAllByRole('listitem')).toHaveLength(5);
    expect(summary).toHaveTextContent('title: ethical_cases_validation_required');
    expect(summary).toHaveTextContent('ethical_cases_file: ethical_cases_validation_pdf_required');
    expect(summary).toHaveTextContent('author_firstname (case_editor_author_number): ethical_cases_validation_required');
    expect(indexLink('case_editor_section_content')).toHaveTextContent('case_editor_problems_one');
    expect(indexLink('ethical_case_authors')).toHaveTextContent('case_editor_problems_other');

    // A message in a section out of view is reached from the summary...
    await user.click(within(summary).getByRole('link', { name: 'case_editor_author_email (case_editor_author_number)' }));
    expect(screen.getAllByRole('textbox', { name: 'case_editor_author_email' })[0]).toHaveFocus();
    // ...from the bar...
    const barProblems = within(screen.getByRole('banner')).getByRole('button', { name: 'case_editor_problems_other' });
    await user.click(barProblems);
    await waitFor(() => expect(summary).toHaveFocus());
    // ...and from the index.
    await user.click(indexLink('ethical_case_authors'));
    expect(screen.getByRole('heading', { name: 'ethical_case_authors' })).toHaveFocus();
  });

  it('saves once the problems are fixed, and their marks go as they are', async () => {
    const user = userEvent.setup();
    const { onSave } = renderEditor();

    await user.click(screen.getAllByRole('button', { name: 'save' })[0]);
    await fillRequired(user);
    expect(screen.queryByRole('region', { name: /case_editor_problems_heading/u })).not.toBeInTheDocument();
    expect(indexLink('ethical_case_authors')).toHaveTextContent('case_editor_section_complete');

    await user.click(screen.getAllByRole('button', { name: 'save' })[0]);
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave.mock.calls[0][0]).toMatchObject({ title: 'A case', authors: [{ authorEmail: 'ada@example.com' }] });
  });

  it('says "Sin guardar" once something changed', async () => {
    const user = userEvent.setup();
    renderEditor();
    const bar = screen.getByRole('banner');

    expect(bar).not.toHaveTextContent('design_editor_save_state_unsaved');
    await user.type(screen.getByRole('textbox', { name: 'title' }), 'A');
    expect(bar).toHaveTextContent('design_editor_save_state_unsaved');
  });

  it('opens the "Secciones" menu, which goes to a section and closes with Escape', async () => {
    const user = userEvent.setup();
    renderEditor();
    const menuButton = screen.getByRole('button', { name: 'case_editor_sections_menu' });

    await user.click(menuButton);
    const menu = screen.getByRole('menu', { name: 'case_editor_sections_menu' });
    await waitFor(() => expect(within(menu).getAllByRole('menuitem')[0]).toHaveFocus());
    await user.keyboard('{ArrowDown}');
    expect(within(menu).getByRole('menuitem', { name: /ethical_cases_file/u })).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(menuButton).toHaveFocus();

    await user.click(menuButton);
    await user.click(screen.getByRole('menuitem', { name: /case_editor_section_sharing/u }));
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'case_editor_section_sharing' })).toHaveFocus();
  });
});

describe('CaseForm on the edit page', () => {
  it('shows the case, "Sin cambios", "Ver caso", and a line pointing to the case view for analyses', () => {
    const caseItem = caseFixture();
    renderEditor({ mode: 'edit', caseItem, initialValue: caseFormFromCase(caseItem), options: formOptions({ analysisServices: ANALYSIS_SERVICES }) });

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(caseItem.title);
    expect(screen.getByRole('banner')).toHaveTextContent('case_editor_state_clean');
    expect(screen.getByRole('link', { name: 'case_editor_view_case' })).toHaveAttribute('href', '/home#!/cases/42');
    expect(screen.queryByRole('group', { name: 'case_analysis_section' })).not.toBeInTheDocument();
    expect(screen.getByText('case_editor_analyses_on_view')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'case_editor_analyses_view_link' })).toHaveAttribute('href', '/home#!/cases/42');
    expect(screen.getAllByRole('button', { name: 'case_editor_save_changes' })).toHaveLength(2);
    expect(screen.getByRole('textbox', { name: 'title' })).toHaveValue(caseItem.title);
  });
});

describe('CaseForm on a case an activity has used', () => {
  it('shows content, material and authors as text, and saves visibility, rights and license', async () => {
    const user = userEvent.setup();
    const caseItem = caseFixture({ hasLaunchedDesignActivity: true });
    const onDuplicate = vi.fn();
    const { onSave } = renderEditor({ mode: 'edit', locked: true, caseItem, initialValue: caseFormFromCase(caseItem), onDuplicate });

    expect(screen.getByText('case_editor_locked_title')).toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: 'title' })).not.toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: 'author_firstname' })).not.toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: 'case_videos_url_label' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'cases_action_replace_pdf' })).not.toBeInTheDocument();
    expect(indexLink('case_editor_section_content')).toHaveTextContent('case_editor_section_locked');
    expect(indexLink('case_editor_section_sharing')).not.toHaveTextContent('case_editor_section_locked');

    await user.click(screen.getByRole('button', { name: 'cases_action_duplicate_to_edit' }));
    expect(onDuplicate).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole('button', { name: 'case_editor_locked_go_sharing' }));
    expect(screen.getByRole('heading', { name: 'case_editor_section_sharing' })).toHaveFocus();

    await user.selectOptions(screen.getByRole('combobox', { name: 'visibility' }), 'visibility_public');
    await user.click(screen.getAllByRole('button', { name: 'case_editor_save_changes' })[0]);
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave.mock.calls[0][0].visibility).toBe('public');
  });
});
