import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { emptyCaseForm } from '../caseForm.js';
import ContentSection from '../sections/ContentSection.jsx';
import { LANGUAGES } from './editorFixtures.js';
import { renderSection } from './editorTestSupport.jsx';

describe('ContentSection', () => {
  it('edits the title, the language and the tags, searching case tags', async () => {
    const user = userEvent.setup();
    const searchTags = vi.fn(async () => [{ id: 3, label: 'Privacy', categoryLabel: 'Values' }]);
    const { latest } = renderSection(ContentSection, { languages: LANGUAGES, searchTags });

    expect(screen.getByRole('group', { name: 'case_editor_section_content' })).toBeInTheDocument();
    await user.type(screen.getByRole('textbox', { name: 'title' }), 'A case');
    await user.selectOptions(screen.getByRole('combobox', { name: 'language' }), 'English (US)');
    await user.type(screen.getByPlaceholderText('tag_search_placeholder'), 'pri');
    await user.click(await screen.findByRole('button', { name: /Privacy/u }));

    await waitFor(() => expect(latest.value).toMatchObject({
      title: 'A case',
      languageCode: 'en_US',
      tags: [{ id: 3, label: 'Privacy', categoryLabel: 'Values' }]
    }));
    expect(searchTags).toHaveBeenLastCalledWith('pri');
  });

  it('says the title is required after a refused save, until it is filled', async () => {
    const user = userEvent.setup();
    renderSection(ContentSection, { languages: LANGUAGES, searchTags: vi.fn(), showProblems: true });
    const title = screen.getByRole('textbox', { name: 'title' });

    expect(title).toHaveAttribute('aria-invalid', 'true');
    expect(title).toHaveAccessibleDescription('ethical_cases_validation_required');
    await user.type(title, 'A');
    expect(screen.queryByText('ethical_cases_validation_required')).not.toBeInTheDocument();
    expect(title).not.toHaveAttribute('aria-invalid');
  });

  it('shows a locked case\'s title, language and tags as text', () => {
    const value = { ...emptyCaseForm(), title: 'Locked case', languageCode: 'en_US', tags: [{ id: 3, label: 'Privacy' }] };
    renderSection(ContentSection, { value, languages: LANGUAGES, searchTags: vi.fn(), locked: true });

    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
    expect(screen.getByText('Locked case')).toBeInTheDocument();
    expect(screen.getByText('English (US)')).toBeInTheDocument();
    expect(screen.getByText('Privacy')).toBeInTheDocument();
    expect(screen.getByText('case_editor_section_locked')).toBeInTheDocument();
  });
});
