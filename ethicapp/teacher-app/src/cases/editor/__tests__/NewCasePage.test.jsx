import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { browserLocation } from '../../../designs/designLinks.js';
import { casePageTarget } from '../../caseLinks.js';
import { apiRefusal, testFile } from './editorFixtures.js';
import { formFields, location, notice, renderCasePage, saveButtons } from './pageTestSupport.jsx';

async function fillRequired(user, title = 'A new case') {
  await user.type(screen.getByRole('textbox', { name: 'title' }), title);
  await user.upload(screen.getByLabelText('ethical_cases_attach_file'), testFile());
  await user.type(screen.getAllByRole('textbox', { name: 'author_firstname' })[0], 'Ada');
  await user.type(screen.getAllByRole('textbox', { name: 'author_lastname' })[0], 'Lovelace');
  await user.type(screen.getAllByRole('textbox', { name: 'case_editor_author_email' })[0], 'ada@example.com');
}

const formShown = () => screen.findByRole('heading', { level: 1, name: 'ethical_cases_new_title' });

// Whether leaving the page (a reload, closing the tab) would ask first.
function leavingAsks() {
  const event = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
}

// The new case's view was opened, by the router for a React target
// (caseLinks.js), else by a full navigation.
function expectCaseViewOpened(caseId) {
  const target = casePageTarget(caseId);
  if (target.kind === 'react') {
    expect(location()).toBe(target.to);
  } else {
    expect(browserLocation.assign).toHaveBeenCalledWith(target.href);
  }
}

describe('NewCasePage', () => {
  beforeEach(() => {
    vi.spyOn(browserLocation, 'assign').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('draws the create form in the page\'s language, private, with the analyses offered', async () => {
    const { services } = renderCasePage({ path: '/cases/new' });

    expect(screen.getByText('loading')).toBeInTheDocument();
    await formShown();
    expect(screen.getByRole('combobox', { name: 'language' })).toHaveValue('es_CL');
    expect(screen.getByRole('combobox', { name: 'visibility' })).toHaveValue('private');
    expect(await screen.findByRole('group', { name: 'case_analysis_section' })).toBeInTheDocument();
    expect(services.externalServicesApi.catalog).toHaveBeenCalledWith({ scopes: ['case'], locale: 'es_CL' });
    expect(saveButtons('save')).toHaveLength(2);
    expect(leavingAsks()).toBe(false);
  });

  it('sends nothing while the form has problems', async () => {
    const user = userEvent.setup();
    const { fake } = renderCasePage({ path: '/cases/new' });
    await formShown();

    await user.click(saveButtons('save')[0]);
    expect(screen.getByRole('region', { name: /^case_editor_problems_heading_other/u })).toBeInTheDocument();
    expect(fake.callsTo('POST', '/cases')).toEqual([]);
  });

  it('creates the case with its PDF and opens its view, without asking to leave', async () => {
    const user = userEvent.setup();
    const { fake } = renderCasePage({ path: '/cases/new' });
    await formShown();

    await fillRequired(user);
    expect(leavingAsks()).toBe(true);
    await user.click(saveButtons('save')[1]);

    await waitFor(() => expectCaseViewOpened(100));
    const [request] = fake.callsTo('POST', '/cases');
    expect(formFields(request.body)).toMatchObject({
      title: 'A new case',
      pdf: 'case.pdf',
      visibility: 'private',
      language_code: 'es_CL',
      authors: JSON.stringify([{ authorFirstname: 'Ada', authorLastname: 'Lovelace', authorEmail: 'ada@example.com' }])
    });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(leavingAsks()).toBe(false);
  });

  it('asks before creating a public case; "Cancel" keeps the form and saves nothing', async () => {
    const user = userEvent.setup();
    const { fake } = renderCasePage({ path: '/cases/new' });
    await formShown();
    await fillRequired(user);
    await user.selectOptions(screen.getByRole('combobox', { name: 'visibility' }), 'visibility_public');

    await user.click(saveButtons('save')[0]);
    let dialog = screen.getByRole('dialog', { name: 'case_publication_notice_title' });
    expect(dialog).toHaveTextContent('case_publication_notice_body');
    await user.click(within(dialog).getAllByRole('button', { name: 'cancel' }).at(-1));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(fake.callsTo('POST', '/cases')).toEqual([]);
    expect(screen.getByRole('combobox', { name: 'visibility' })).toHaveValue('public');

    await user.click(saveButtons('save')[0]);
    dialog = screen.getByRole('dialog', { name: 'case_publication_notice_title' });
    await user.click(within(dialog).getByRole('button', { name: 'case_publication_notice_confirm' }));
    await waitFor(() => expectCaseViewOpened(100));
    expect(formFields(fake.callsTo('POST', '/cases')[0].body).visibility).toBe('public');
  });

  it('runs the analyses chosen, and requires one once turned on', async () => {
    const user = userEvent.setup();
    const { fake } = renderCasePage({ path: '/cases/new' });
    await formShown();
    await fillRequired(user);

    await user.click(await screen.findByRole('switch', { name: 'case_analysis_enable' }));
    await user.click(saveButtons('save')[0]);
    expect(screen.getByRole('group', { name: 'case_analysis_section' })).toHaveTextContent('case_analysis_validation_select_tool');
    expect(fake.callsTo('POST', '/cases')).toEqual([]);

    await user.click(screen.getByRole('checkbox', { name: 'Topic listing' }));
    await user.click(saveButtons('save')[0]);
    await waitFor(() => expect(fake.callsTo('POST', '/cases')).toHaveLength(1));
    expect(formFields(fake.callsTo('POST', '/cases')[0].body).analysisServiceIds).toBe(JSON.stringify(['topic-listing']));
  });

  it('offers no analyses when no service can analyse cases', async () => {
    renderCasePage({ path: '/cases/new', analysisServices: [] });
    await formShown();
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'language' })).toBeInTheDocument());
    expect(screen.queryByRole('group', { name: 'case_analysis_section' })).not.toBeInTheDocument();
  });

  it('says why a save was refused, marks the PDF and stays on the form', async () => {
    const user = userEvent.setup();
    renderCasePage({
      path: '/cases/new',
      handlers: { 'POST /cases': () => { throw apiRefusal(400, 'FILE_TOO_LARGE'); } }
    });
    await formShown();
    await fillRequired(user);

    await user.click(saveButtons('save')[0]);
    await waitFor(() => expect(notice()).toHaveTextContent('ethical_cases_validation_pdf_too_large'));
    expect(screen.getByRole('group', { name: 'ethical_cases_file' })).toHaveTextContent('ethical_cases_validation_pdf_too_large');
    expect(location()).toBe('/cases/new');
    expect(browserLocation.assign).not.toHaveBeenCalled();
    expect(saveButtons('save')[0]).toBeEnabled();
  });

  it('goes back to the library at once when nothing changed', async () => {
    const user = userEvent.setup();
    renderCasePage({ path: '/cases/new' });
    await formShown();

    await user.click(screen.getAllByRole('button', { name: 'cancel' })[0]);
    expect(location()).toBe('/cases');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('asks before leaving with unsaved changes: "Quedarme" stays, "Salir sin guardar" leaves', async () => {
    const user = userEvent.setup();
    renderCasePage({ path: '/cases/new' });
    await formShown();
    await user.type(screen.getByRole('textbox', { name: 'title' }), 'Half a case');

    await user.click(within(screen.getByRole('banner')).getByRole('link', { name: 'cases_page_title' }));
    let dialog = screen.getByRole('dialog', { name: 'design_editor_saving_leave_title' });
    expect(dialog).toHaveTextContent('case_editor_leave_body');
    await user.click(within(dialog).getByRole('button', { name: 'design_editor_saving_leave_stay' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(location()).toBe('/cases/new');
    expect(screen.getByRole('textbox', { name: 'title' })).toHaveValue('Half a case');

    await user.click(screen.getAllByRole('button', { name: 'cancel' })[1]);
    dialog = screen.getByRole('dialog', { name: 'design_editor_saving_leave_title' });
    await user.click(within(dialog).getByRole('button', { name: 'design_editor_saving_leave_confirm' }));
    await waitFor(() => expect(location()).toBe('/cases'));
  });
});
