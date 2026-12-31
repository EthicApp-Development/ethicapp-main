import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { browserLocation } from '../../../designs/designLinks.js';
import { ok } from '../../../designs/library/__tests__/designsTestSupport.jsx';
import { apiRefusal, caseFixture, testFile } from './editorFixtures.js';
import { formFields, location, notice, renderCasePage, saveButtons, sharingRegion } from './pageTestSupport.jsx';

const SAVE = 'case_editor_save_changes';

const formShown = (title = caseFixture().title) => screen.findByRole('heading', { level: 1, name: title });
const bar = () => screen.getByRole('banner');

describe('EditCasePage', () => {
  beforeEach(() => {
    vi.spyOn(browserLocation, 'assign').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('shows the stored case, saves its changes and stays on the form with "Caso actualizado"', async () => {
    const user = userEvent.setup();
    const { fake } = renderCasePage({ path: '/cases/42/edit', cases: [caseFixture()] });
    await formShown();

    expect(screen.getByRole('textbox', { name: 'title' })).toHaveValue(caseFixture().title);
    expect(bar()).toHaveTextContent('case_editor_state_clean');
    expect(screen.getByRole('link', { name: 'case_view_open_pdf' })).toHaveAttribute('href', '/uploads/cases/42/case.pdf');
    expect(screen.getByText('cases_status_ready')).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'case_analysis_section' })).not.toBeInTheDocument();
    // "Yo soy el primer autor": the first author's email is the profile's.
    expect(screen.getByRole('switch', { name: 'ethical_cases_i_am_primary_author' })).toBeChecked();

    const title = screen.getByRole('textbox', { name: 'title' });
    await user.clear(title);
    await user.type(title, 'Edited title');
    expect(bar()).toHaveTextContent('design_editor_save_state_unsaved');
    await user.click(saveButtons(SAVE)[0]);

    await waitFor(() => expect(notice()).toHaveTextContent('ethical_cases_update_success'));
    const [request] = fake.callsTo('PATCH', '/cases/42');
    expect(formFields(request.body)).toMatchObject({ title: 'Edited title' });
    // Nothing that did not change is sent: no PDF, videos or documents.
    expect(formFields(request.body)).not.toHaveProperty('pdf');
    expect(formFields(request.body)).not.toHaveProperty('videos');
    expect(location()).toBe('/cases/42/edit');
    expect(bar()).toHaveTextContent('case_editor_state_clean');
    // The case is read again, and the bar shows its saved title.
    await waitFor(() => expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Edited title'));
    expect(fake.callsTo('GET', '/cases/42')).toHaveLength(2);
  });

  it('replaces the PDF, then follows its rendering until its pages are ready', async () => {
    const user = userEvent.setup();
    const { fake, store } = renderCasePage({
      path: '/cases/42/edit',
      cases: [caseFixture()],
      handlers: {
        'PATCH /cases/42': ({ body }) => {
          store.set(42, { ...store.get(42), documentProcessing: { status: 'pending', pageCount: null } });
          return ok({ id: 42, title: formFields(body).title, visibility: 'private' });
        }
      }
    });
    await formShown();

    await user.upload(screen.getByLabelText('ethical_cases_attach_file'), testFile('replacement.pdf'));
    await user.click(saveButtons(SAVE)[0]);
    await waitFor(() => expect(notice()).toHaveTextContent('ethical_cases_update_success'));
    expect(formFields(fake.callsTo('PATCH', '/cases/42')[0].body).pdf).toBe('replacement.pdf');
    expect(await screen.findByText('cases_status_processing')).toBeInTheDocument();
    expect(screen.getByText('case_editor_pdf_processing_note')).toBeInTheDocument();

    store.set(42, { ...store.get(42), documentProcessing: { status: 'completed', pageCount: 3 } });
    expect(await screen.findByText('cases_status_ready')).toBeInTheDocument();
    expect(fake.callsTo('GET', '/cases/42/document-processing').length).toBeGreaterThan(0);
    // The case is read again for its page images.
    await waitFor(() => expect(fake.callsTo('GET', '/cases/42')).toHaveLength(3));
    expect(screen.getAllByRole('img', { name: /ethical_cases_document_page_alt/u })).toHaveLength(3);
  });

  it('asks before making the case public, and says what making it private did to its designs', async () => {
    const user = userEvent.setup();
    const designs = [{ id: 5, title: 'Public design' }];
    const { fake, store } = renderCasePage({
      path: '/cases/42/edit',
      cases: [caseFixture({ visibility: 'public', publicDesigns: designs })],
      handlers: {
        'PATCH /cases/42': ({ body }) => {
          const { visibility } = formFields(body);
          store.set(42, { ...store.get(42), visibility, publicDesigns: [] });
          return ok({ id: 42, visibility, affectedDesignIds: [5], designsKeepingAccess: 2 });
        }
      }
    });
    await formShown();
    const visibility = screen.getByRole('combobox', { name: 'visibility' });

    // Making it private warns before saving, with the designs (frame H).
    await user.selectOptions(visibility, 'visibility_private');
    expect(screen.getByText('case_editor_private_warning_one')).toBeInTheDocument();
    expect(screen.getByText('Public design')).toBeInTheDocument();
    await user.click(saveButtons(SAVE)[0]);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await waitFor(() => expect(sharingRegion()).toHaveTextContent('ethical_cases_designs_made_private_one[1]'));
    expect(sharingRegion()).toHaveTextContent('ethical_cases_designs_keeping_access_other[2]');

    // Public again: the case was saved private, so the save asks first.
    await user.selectOptions(visibility, 'visibility_public');
    await user.click(saveButtons(SAVE)[0]);
    const dialog = screen.getByRole('dialog', { name: 'case_publication_notice_title' });
    await user.click(within(dialog).getByRole('button', { name: 'case_publication_notice_confirm' }));
    await waitFor(() => expect(fake.callsTo('PATCH', '/cases/42')).toHaveLength(2));
    expect(formFields(fake.callsTo('PATCH', '/cases/42')[1].body).visibility).toBe('public');
  });

  it('saves only the sharing of a case an activity has used, and duplicates it to edit a copy', async () => {
    const user = userEvent.setup();
    const { fake } = renderCasePage({ path: '/cases/42/edit', cases: [caseFixture({ hasLaunchedDesignActivity: true })] });
    await formShown();

    expect(screen.getByText('case_editor_locked_title')).toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: 'title' })).not.toBeInTheDocument();
    await user.type(screen.getByRole('textbox', { name: 'attribution_text' }), ' Again.');
    await user.click(saveButtons(SAVE)[1]);

    await waitFor(() => expect(notice()).toHaveTextContent('ethical_cases_update_success'));
    expect(fake.callsTo('PATCH', '/cases/42')).toEqual([]);
    const [request] = fake.callsTo('PATCH', '/cases/42/sharing');
    expect(request.body).toEqual({
      visibility: 'private',
      licenseCode: 'CC-BY-4.0',
      attributionText: 'Written for the course. Again.',
      rightsStatus: 'own_work',
      licenseNotes: '',
      permissionStatement: '',
      commercialSource: ''
    });

    await user.click(screen.getByRole('button', { name: 'cases_action_duplicate_to_edit' }));
    await waitFor(() => expect(location()).toBe('/cases/101/edit'));
    // The copy is a new form, not locked.
    expect(await screen.findByRole('textbox', { name: 'title' })).toHaveValue(caseFixture().title);
    expect(screen.queryByText('case_editor_locked_title')).not.toBeInTheDocument();
  });

  it('says why a save was refused and keeps the changes', async () => {
    const user = userEvent.setup();
    renderCasePage({
      path: '/cases/42/edit',
      cases: [caseFixture()],
      handlers: { 'PATCH /cases/42': () => { throw apiRefusal(409, 'CASE_USED_BY_LAUNCHED_ACTIVITY'); } }
    });
    await formShown();
    await user.type(screen.getByRole('textbox', { name: 'title' }), '!');

    await user.click(saveButtons(SAVE)[0]);
    await waitFor(() => expect(notice()).toHaveTextContent('case_cannot_delete_used_by_activity'));
    expect(bar()).toHaveTextContent('design_editor_save_state_unsaved');
    expect(screen.getByRole('textbox', { name: 'title' })).toHaveValue(`${caseFixture().title}!`);
  });

  it('shows the not-found page for an unknown case or id', async () => {
    const { unmount } = renderCasePage({
      path: '/cases/42/edit',
      handlers: { 'GET /cases/42': () => { throw apiRefusal(404, 'CASE_NOT_FOUND'); } }
    });
    expect(await screen.findByRole('heading', { name: 'resource_not_found' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'cases_page_title' })).toHaveAttribute('href', '/cases');
    unmount();

    renderCasePage({ path: '/cases/abc/edit' });
    expect(screen.getByRole('heading', { name: 'resource_not_found' })).toBeInTheDocument();
  });

  it('says when the case could not be loaded', async () => {
    renderCasePage({
      path: '/cases/42/edit',
      handlers: { 'GET /cases/42': () => { throw apiRefusal(500, 'INTERNAL'); } }
    });
    expect(await screen.findByRole('alert')).toHaveTextContent('case_editor_load_failed');
  });

  it('asks before leaving with unsaved changes, and not once they are saved', async () => {
    const user = userEvent.setup();
    renderCasePage({ path: '/cases/42/edit', cases: [caseFixture()] });
    await formShown();
    await user.type(screen.getByRole('textbox', { name: 'title' }), '!');

    await user.click(screen.getAllByRole('button', { name: 'cancel' })[0]);
    const dialog = screen.getByRole('dialog', { name: 'design_editor_saving_leave_title' });
    await user.click(within(dialog).getByRole('button', { name: 'design_editor_saving_leave_stay' }));
    expect(location()).toBe('/cases/42/edit');

    await user.click(saveButtons(SAVE)[0]);
    await waitFor(() => expect(bar()).toHaveTextContent('case_editor_state_clean'));
    await user.click(within(bar()).getByRole('link', { name: 'cases_page_title' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await waitFor(() => expect(location()).toBe('/cases'));
  });
});
