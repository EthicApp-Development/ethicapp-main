import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { emptyCaseForm } from '../caseForm.js';
import SharingSection from '../sections/SharingSection.jsx';
import { LICENSES } from './editorFixtures.js';
import { renderSection } from './editorTestSupport.jsx';

describe('SharingSection', () => {
  it('edits the visibility, with its help, and the rights through CaseRightsFields', async () => {
    const user = userEvent.setup();
    const { latest } = renderSection(SharingSection, { licenses: LICENSES });

    expect(screen.getByRole('group', { name: 'case_editor_section_sharing' })).toBeInTheDocument();
    const visibility = screen.getByRole('combobox', { name: 'visibility' });
    expect(visibility).toHaveAccessibleDescription('case_visibility_public_help');
    await user.selectOptions(visibility, 'visibility_public');
    await user.selectOptions(screen.getByRole('combobox', { name: 'rights_status' }), 'rights_status_commercial_license');
    await user.type(screen.getByRole('textbox', { name: 'commercial_source' }), 'Publisher');

    await waitFor(() => expect(latest.value).toMatchObject({
      visibility: 'public',
      rightsStatus: 'commercial_license',
      licenseCode: 'COMMERCIAL_LICENSE',
      commercialSource: 'Publisher'
    }));
    expect(screen.getByRole('combobox', { name: 'license' })).toHaveValue('COMMERCIAL_LICENSE');
  });

  it('lists, before saving, the public designs a public case made private takes with it', async () => {
    const user = userEvent.setup();
    const publicDesigns = [{ id: 1, title: 'Three phases' }, { id: 2, title: 'In the classroom' }];
    renderSection(SharingSection, {
      value: { ...emptyCaseForm(), visibility: 'public' },
      licenses: LICENSES,
      initialVisibility: 'public',
      publicDesigns
    });

    expect(screen.queryByText('case_editor_private_warning_other')).not.toBeInTheDocument();
    await user.selectOptions(screen.getByRole('combobox', { name: 'visibility' }), 'visibility_private');
    expect(screen.getByRole('status')).toHaveTextContent('case_editor_private_warning_other');
    expect(screen.getByText('Three phases')).toBeInTheDocument();
    expect(screen.getByText('In the classroom')).toBeInTheDocument();
  });

  it('says nothing for a case that was private, or has no public design', async () => {
    const user = userEvent.setup();
    renderSection(SharingSection, { value: { ...emptyCaseForm(), visibility: 'public' }, licenses: LICENSES, initialVisibility: 'public' });

    await user.selectOptions(screen.getByRole('combobox', { name: 'visibility' }), 'visibility_private');
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('requires a license after a refused save', () => {
    renderSection(SharingSection, {
      value: { ...emptyCaseForm(), licenseCode: '' },
      licenses: LICENSES,
      showProblems: true
    });

    expect(screen.getByText('ethical_cases_validation_required')).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'license' })).toHaveClass('is-invalid');
  });
});
