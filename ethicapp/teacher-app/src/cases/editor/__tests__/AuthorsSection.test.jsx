import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { emptyCaseForm } from '../caseForm.js';
import AuthorsSection from '../sections/AuthorsSection.jsx';
import { PROFILE } from './editorFixtures.js';
import { renderSection } from './editorTestSupport.jsx';

function field(index, label) {
  return screen.getAllByRole('textbox', { name: label })[index];
}

describe('AuthorsSection', () => {
  it('requires each author\'s first name, last name and email after a refused save', async () => {
    const user = userEvent.setup();
    renderSection(AuthorsSection, { showProblems: true });

    for (const label of ['author_firstname', 'author_lastname', 'case_editor_author_email']) {
      expect(field(0, label)).toHaveAccessibleDescription('ethical_cases_validation_required');
    }
    await user.type(field(0, 'author_firstname'), 'Ada');
    expect(field(0, 'author_firstname')).not.toHaveAttribute('aria-invalid');
  });

  it('calls an email without "@" invalid, not missing', async () => {
    const user = userEvent.setup();
    renderSection(AuthorsSection, { showProblems: true });

    await user.type(field(0, 'case_editor_author_email'), 'not an email');
    expect(field(0, 'case_editor_author_email')).toHaveAccessibleDescription('ethical_cases_validation_email');
  });

  it('marks an email two authors share, until one is removed', async () => {
    const user = userEvent.setup();
    const value = {
      ...emptyCaseForm(),
      authors: [
        { authorFirstname: 'Ada', authorLastname: 'L', authorEmail: 'same@example.com' },
        { authorFirstname: 'Charles', authorLastname: 'B', authorEmail: 'SAME@example.com' }
      ]
    };
    const { latest } = renderSection(AuthorsSection, { value, showProblems: true });

    expect(field(1, 'case_editor_author_email')).toHaveAccessibleDescription('ethical_cases_validation_duplicate_author_email');
    expect(field(0, 'case_editor_author_email')).not.toHaveAttribute('aria-invalid');
    const groups = screen.getAllByRole('group', { name: 'case_editor_author_number' });
    await user.click(within(groups[1]).getByRole('button', { name: 'remove_author' }));
    expect(screen.queryByText('ethical_cases_validation_duplicate_author_email')).not.toBeInTheDocument();
    await waitFor(() => expect(latest.value.authors).toHaveLength(1));
  });

  it('adds authors, each with a remove button while there are two', async () => {
    const user = userEvent.setup();
    renderSection(AuthorsSection);

    expect(screen.queryByRole('button', { name: 'remove_author' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'add_author' }));
    expect(screen.getAllByRole('textbox', { name: 'author_firstname' })).toHaveLength(2);
    expect(screen.getAllByRole('button', { name: 'remove_author' })).toHaveLength(2);
    expect(screen.getByText('primary_author')).toBeInTheDocument();
  });

  it('fills the first author from the profile and keeps it so', async () => {
    const user = userEvent.setup();
    const second = { authorFirstname: 'Ana', authorLastname: 'R', authorEmail: 'ana@example.com' };
    const value = { ...emptyCaseForm(), authors: [...emptyCaseForm().authors, second] };
    const { latest } = renderSection(AuthorsSection, { value, profile: PROFILE });

    await user.click(screen.getByRole('switch', { name: 'ethical_cases_i_am_primary_author' }));
    expect(field(0, 'author_firstname')).toHaveValue('Ada');
    expect(field(0, 'case_editor_author_email')).toHaveValue('ada@example.com');
    expect(field(0, 'author_firstname')).toHaveAttribute('readonly');
    // The teacher stays the first author while the switch is on.
    expect(screen.getAllByRole('button', { name: 'remove_author' })).toHaveLength(1);
    await waitFor(() => expect(latest.value.isFirstAuthorCurrentUser).toBe(true));
  });

  it('offers no switch without a profile', () => {
    renderSection(AuthorsSection);
    expect(screen.queryByRole('switch')).not.toBeInTheDocument();
  });

  it('lists a locked case\'s authors as text', () => {
    const value = {
      ...emptyCaseForm(),
      authors: [
        { authorFirstname: 'Ada', authorLastname: 'Lovelace', authorEmail: 'ada@example.com' },
        { authorFirstname: 'Ana', authorLastname: 'Rojas', authorEmail: 'ana@example.com' }
      ]
    };
    renderSection(AuthorsSection, { value, locked: true });

    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(screen.getByText('Ada Lovelace')).toBeInTheDocument();
    expect(screen.getByText('· ana@example.com')).toBeInTheDocument();
  });
});
