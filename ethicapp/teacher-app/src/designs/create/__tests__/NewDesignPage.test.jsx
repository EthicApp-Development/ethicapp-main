import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ShellDataContext } from '../../../shell/ShellDataContext.js';
import { browserLocation } from '../../designLinks.js';
import {
  createFakeClient,
  ok,
  refusal,
  renderAt,
  servicesOver
} from '../../library/__tests__/designsTestSupport.jsx';
import NewDesignPage from '../NewDesignPage.jsx';
import { defaultLanguageCode } from '../newDesignForm.js';

const TEACHER_ID = 4;
const LANGUAGES = [
  { code: 'en_US', name: 'English', native_name: 'English' },
  { code: 'es_CL', name: 'Spanish', native_name: 'Español' }
];
const OWN_CASE = Object.freeze({ id: 5, title: 'Own case', creator: TEACHER_ID, visibility: 'private', archived: false });

function renderPage({ path = '/designs/new', handlers = {}, locale = 'es_CL' } = {}) {
  const fake = createFakeClient({
    'GET /languages': () => ok(LANGUAGES),
    'POST /designs': () => ({ status: 'ok', id: 77 }),
    'GET /cases/5': () => ok(OWN_CASE),
    ...handlers
  });
  const shellData = {
    loadProfile: async () => ({ id: TEACHER_ID }),
    loadSession: async () => null,
    loadProfileLocale: async () => null
  };
  const view = renderAt(<NewDesignPage services={servicesOver(fake.client)} />, {
    path,
    routePath: '/designs/new',
    locale,
    wrap: (tree) => <ShellDataContext.Provider value={shellData}>{tree}</ShellDataContext.Provider>
  });
  return { ...view, fake };
}

const titleField = () => screen.getByRole('textbox', { name: 'design_title_input_label' });
const submit = () => fireEvent.click(screen.getByRole('button', { name: 'next', exact: true }));
const location = () => screen.getByTestId('location').textContent;
const selectedCaseLink = () => screen.getByText('design_associated_case_current').parentElement.querySelector('a');

describe('NewDesignPage', () => {
  beforeEach(() => {
    vi.spyOn(browserLocation, 'assign').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('requires a title, creates a design without a case, and opens its editor', async () => {
    const { fake } = renderPage();
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'language' })).toHaveValue('es_CL'));
    expect(screen.getByText('design_no_case_associated')).toBeInTheDocument();

    submit();
    expect(screen.getByText('design_title_required_error')).toBeInTheDocument();
    expect(titleField()).toHaveAttribute('aria-invalid', 'true');
    expect(fake.callsTo('POST', '/designs')).toHaveLength(0);

    fireEvent.change(titleField(), { target: { value: '  Truth and friendship ' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'language' }), { target: { value: 'en_US' } });
    submit();

    await waitFor(() => expect(location()).toBe('/designs/77/edit'));
    expect(browserLocation.assign).not.toHaveBeenCalled();
    const [creation] = fake.callsTo('POST', '/designs');
    expect(creation.body).toMatchObject({ caseId: null, tagIds: [], languageCode: 'en_US' });
    expect(creation.body.design).toMatchObject({ schemaVersion: 'ethicapp-design/v2', title: 'Truth and friendship' });
    expect(creation.body.design.phases).toHaveLength(1);
  });

  it('preselects the case of the URL, and drops the parameter', async () => {
    const { fake } = renderPage({ path: '/designs/new?caseId=5' });

    await waitFor(() => expect(selectedCaseLink()).toHaveTextContent('Own case'));
    expect(selectedCaseLink()).toHaveAttribute('href', '/teacher/cases/5');
    expect(location()).toBe('/designs/new');
    expect(screen.getByRole('textbox', { name: 'design_associated_case_label' })).toHaveValue('Own case');

    fireEvent.change(titleField(), { target: { value: 'From a case' } });
    submit();
    await waitFor(() => expect(fake.callsTo('POST', '/designs')).toHaveLength(1));
    expect(fake.callsTo('POST', '/designs')[0].body.caseId).toBe(5);
  });

  it.each([
    ['another teacher\'s private case', { 'GET /cases/5': () => ok({ ...OWN_CASE, creator: 9 }) }, '5', 'design_new_from_case_not_available'],
    ['an archived case of the teacher\'s', { 'GET /cases/5': () => ok({ ...OWN_CASE, archived: true }) }, '5', 'design_new_from_case_archived'],
    ['a case that cannot be read', { 'GET /cases/5': () => { throw refusal(404, null); } }, '5', 'design_new_from_case_not_available'],
    ['a failed load', { 'GET /cases/5': () => { throw refusal(500, null); } }, '5', 'design_new_from_case_load_failed'],
    ['an id that is not one', {}, 'abc', 'design_new_from_case_not_available']
  ])('does not preselect %s, and says why', async (_label, handlers, caseId, key) => {
    renderPage({ path: `/designs/new?caseId=${caseId}`, handlers });

    expect(await screen.findByRole('alert')).toHaveTextContent(key);
    expect(screen.getByText('design_no_case_associated')).toBeInTheDocument();
  });

  it('searches cases from two characters, picks one and removes it', async () => {
    const { fake } = renderPage({
      handlers: { 'GET /cases/search': () => ok([{ id: 8, title: 'Whistleblower', authorFirstname: 'Ana', authorLastname: 'Pérez' }]) }
    });
    const field = screen.getByRole('textbox', { name: 'design_associated_case_label' });

    fireEvent.change(field, { target: { value: 'w' } });
    fireEvent.change(field, { target: { value: 'wh' } });
    const option = await screen.findByRole('option', { name: 'Whistleblower (Ana Pérez)' });
    expect(fake.callsTo('GET', '/cases/search')).toHaveLength(1);
    expect(fake.callsTo('GET', '/cases/search')[0].query).toEqual({ q: 'wh' });

    fireEvent.mouseDown(option);
    expect(selectedCaseLink()).toHaveTextContent('Whistleblower (Ana Pérez)');
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'remove' }));
    expect(screen.getByText('design_no_case_associated')).toBeInTheDocument();
    expect(field).toHaveValue('');
  });

  it('picks a case with the keyboard', async () => {
    renderPage({
      handlers: { 'GET /cases/search': () => ok([{ id: 8, title: 'First' }, { id: 9, title: 'Second' }]) }
    });
    const field = screen.getByRole('textbox', { name: 'design_associated_case_label' });

    fireEvent.change(field, { target: { value: 'ca' } });
    await screen.findByRole('option', { name: 'Second' });
    fireEvent.keyDown(field, { key: 'ArrowDown' });
    fireEvent.keyDown(field, { key: 'ArrowDown' });
    expect(screen.getByRole('option', { name: 'Second' })).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(selectedCaseLink()).toHaveTextContent('Second');
  });

  it('adds tags from the search and sends their ids', async () => {
    const { fake } = renderPage({
      handlers: {
        'GET /tags/search': () => ok([{ id: 21, label: 'Honesty', categoryLabel: 'Values' }, { id: 22, label: 'Loyalty', categoryLabel: 'Values' }])
      }
    });

    fireEvent.change(screen.getByRole('textbox', { name: 'semantic_tags' }), { target: { value: 'va' } });
    fireEvent.click(await screen.findByRole('button', { name: /Honesty/ }));
    expect(screen.getByRole('button', { name: 'remove_tag: Honesty' })).toBeInTheDocument();
    expect(fake.callsTo('GET', '/tags/search')[0].query).toEqual({ q: 'va', scope: 'design', locale: 'es_CL' });

    fireEvent.change(titleField(), { target: { value: 'Tagged' } });
    submit();
    await waitFor(() => expect(fake.callsTo('POST', '/designs')).toHaveLength(1));
    expect(fake.callsTo('POST', '/designs')[0].body.tagIds).toEqual([21]);
  });

  it('clears a case the server no longer lets the design use, and says so', async () => {
    renderPage({
      path: '/designs/new?caseId=5',
      handlers: { 'POST /designs': () => { throw refusal(404, 'CASE_NOT_AVAILABLE'); } }
    });
    await waitFor(() => expect(selectedCaseLink()).toHaveTextContent('Own case'));

    fireEvent.change(titleField(), { target: { value: 'Late' } });
    submit();
    expect(await screen.findByRole('alert')).toHaveTextContent('save_design_case_not_available');
    expect(screen.getByText('design_no_case_associated')).toBeInTheDocument();
    expect(browserLocation.assign).not.toHaveBeenCalled();
  });

  it('says when the design could not be created', async () => {
    renderPage({ handlers: { 'POST /designs': () => { throw refusal(500, null); } } });

    fireEvent.change(titleField(), { target: { value: 'Unlucky' } });
    submit();
    expect(await screen.findByRole('alert')).toHaveTextContent('designs_create_failed');
    expect(screen.getByRole('button', { name: 'next', exact: true })).toBeEnabled();
  });

  it('starts in the UI language when the list has it', () => {
    expect(defaultLanguageCode(LANGUAGES, 'es_CL')).toBe('es_CL');
    expect(defaultLanguageCode([{ code: 'pt_BR' }, { code: 'en_US' }], 'es_CL')).toBe('en_US');
    expect(defaultLanguageCode([{ code: 'pt_BR' }], 'es_CL')).toBe('pt_BR');
    expect(defaultLanguageCode([], 'es_CL')).toBe('en_US');
  });

  it('goes back to the library from the back button when there is no history', async () => {
    renderPage();
    await act(async () => {});
    const back = within(document.body).getByRole('button', { name: 'go_back' });
    Object.defineProperty(window.history, 'length', { configurable: true, value: 1 });
    fireEvent.click(back);
    expect(location()).toBe('/designs');
    delete window.history.length;
  });
});
