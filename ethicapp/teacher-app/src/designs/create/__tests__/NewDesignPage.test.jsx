import { I18nContext } from '@ethicapp/shared/i18n/i18nContext.js';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ShellDataContext } from '../../../shell/ShellDataContext.js';
import LocationProbe from '../../library/__tests__/LocationProbe.jsx';
import {
  createFakeClient,
  ok,
  refusal,
  servicesOver,
  testTranslate
} from '../../library/__tests__/designsTestSupport.jsx';
import NewDesignPage from '../NewDesignPage.jsx';

const TEACHER_ID = 4;
const LANGUAGES = [
  { code: 'en_US', name: 'English', native_name: 'English' },
  { code: 'es_CL', name: 'Spanish', native_name: 'Español' }
];
const OWN_CASE = Object.freeze({
  id: 5,
  title: 'Own case',
  creator: TEACHER_ID,
  visibility: 'private',
  archived: false,
  languageCode: 'es_CL',
  pdfPath: '/uploads/cases/5.pdf',
  documentProcessing: { status: 'completed', pageCount: 3 }
});
const ENGLISH_CASE = Object.freeze({
  id: 8,
  title: 'Whistleblower',
  creator: 9,
  visibility: 'public',
  languageCode: 'en_US',
  authors: [{ authorFirstname: 'Ana', authorLastname: 'Pérez' }]
});

/**
 * The page at `path` in a data router (CaseLeaveGuard needs one), after the
 * entries of `before`, with the routes it leads to.
 */
function renderPage({ path = '/designs/new', before = [], handlers = {}, locale = 'es_CL', localeSettled } = {}) {
  const fake = createFakeClient({
    'GET /languages': () => ok(LANGUAGES),
    'POST /designs': () => ({ status: 'ok', id: 77 }),
    'GET /cases/5': () => ok(OWN_CASE),
    'GET /cases': () => ok([]),
    ...handlers
  });
  const shellData = {
    loadProfile: async () => ({ id: TEACHER_ID }),
    loadSession: async () => null,
    loadProfileLocale: async () => null
  };
  const router = createMemoryRouter([
    { path: '/designs/new', element: <><NewDesignPage services={servicesOver(fake.client)} /><LocationProbe /></> },
    { path: '*', element: <LocationProbe /> }
  ], { initialEntries: [...before, path], initialIndex: before.length });
  const tree = (i18n) => (
    <I18nContext.Provider value={{ t: testTranslate, ...i18n }}>
      <ShellDataContext.Provider value={shellData}>
        <RouterProvider router={router} />
      </ShellDataContext.Provider>
    </I18nContext.Provider>
  );
  const view = render(tree({ locale, localeSettled }));
  // The i18n provider settling on a locale, as TeacherI18nProvider does once
  // the profile answers.
  const settleLocale = (settledLocale) => view.rerender(tree({ locale: settledLocale, localeSettled: true }));
  return { ...view, fake, router, settleLocale };
}

const titleField = () => screen.getByRole('textbox', { name: 'design_title_input_label' });
const languageField = () => screen.getByRole('combobox', { name: 'language' });
const caseField = () => screen.getByRole('textbox', { name: 'design_associated_case_label' });
const bar = () => screen.getByRole('banner');
const createButtons = () => screen.getAllByRole('button', { name: 'design_create_submit' });
const location = () => screen.getByTestId('location').textContent;
const preview = () => screen.getByRole('region', { name: /^design_create_case_(chosen|from_view) / });
// A result of the case search by its text: the match in bold splits the
// title into elements, which the test DOM names with spaces between them.
const findOption = (text) => waitFor(() => {
  const option = screen.getAllByRole('option').find((candidate) => candidate.textContent.includes(text));
  expect(option).toBeDefined();
  return option;
});
const leaveDialog = () => screen.getByRole('dialog', { name: 'design_editor_saving_leave_title' });

describe('NewDesignPage', () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
    window.history.replaceState(null, '');
  });

  it('draws the bar, the two cards, the actions again and "Después de crear"', async () => {
    renderPage();
    await waitFor(() => expect(languageField()).toHaveValue('es_CL'));

    expect(within(bar()).getByRole('heading', { level: 1, name: 'design_create_page_title' })).toBeInTheDocument();
    expect(within(bar()).getByRole('link', { name: 'designs_page_title' })).toHaveAttribute('href', '/designs');
    expect(createButtons()).toHaveLength(2);
    expect(screen.getAllByRole('button', { name: 'cancel' })).toHaveLength(2);
    expect(screen.getByRole('group', { name: 'design_create_case_section' })).toHaveTextContent('case_editor_section_optional');
    expect(screen.getByRole('group', { name: 'case_editor_section_content' })).toBeInTheDocument();
    expect(screen.getByText('design_create_language_help')).toBeInTheDocument();
    expect(screen.getByText('design_create_tags_hint[5]')).toBeInTheDocument();

    const after = screen.getByRole('complementary', { name: 'design_create_after_heading' });
    expect(within(after).getByText('design_create_after_change_later[design_editor_design_data]')).toBeInTheDocument();
    expect(within(after).getByRole('link', { name: 'designs_tab_mine' })).toHaveAttribute('href', '/designs');
    expect(within(after).getByRole('link', { name: 'designs_tab_shared' })).toHaveAttribute('href', '/designs?tab=shared');
    // Nothing changed yet: the bar shows no state.
    expect(within(bar()).queryByText('design_editor_save_state_unsaved')).not.toBeInTheDocument();
  });

  it.each(['es_CL', 'en_US'])('shows no language in %s while the languages load, then the UI\'s (#1654)', async (locale) => {
    let answer;
    renderPage({ locale, handlers: { 'GET /languages': () => new Promise((resolve) => { answer = resolve; }) } });

    expect(languageField()).toBeDisabled();
    expect(languageField()).toHaveValue('');
    expect(within(languageField()).getAllByRole('option').map((option) => option.textContent)).toEqual(['loading']);
    expect(createButtons()[0]).toBeDisabled();

    answer(ok(LANGUAGES));
    await waitFor(() => expect(languageField()).toHaveValue(locale));
    expect(languageField()).toBeEnabled();
    expect(createButtons()[0]).toBeEnabled();
    // The language's default is not a change of the teacher's.
    expect(within(bar()).queryByText('design_editor_save_state_unsaved')).not.toBeInTheDocument();
  });

  it.each([['en_US', 'es_CL'], ['es_CL', 'en_US']])(
    'waits for the profile\'s locale when the browser\'s is %s and the profile\'s %s (#1654)',
    async (browserLocale, profileLocale) => {
      const { settleLocale } = renderPage({ locale: browserLocale, localeSettled: false });
      await waitFor(() => expect(within(languageField()).getAllByRole('option')).toHaveLength(3));

      expect(languageField()).toBeDisabled();
      expect(languageField()).toHaveValue('');
      expect(createButtons()[0]).toBeDisabled();

      settleLocale(profileLocale);
      await waitFor(() => expect(languageField()).toHaveValue(profileLocale));
      expect(languageField()).toBeEnabled();
      expect(within(languageField()).getAllByRole('option')).toHaveLength(2);
    }
  );

  it.each(['es_CL', 'en_US'])('starts in the UI language %s when the languages cannot be loaded', async (locale) => {
    const { fake } = renderPage({ locale, handlers: { 'GET /languages': () => { throw refusal(500, null); } } });

    await waitFor(() => expect(languageField()).toBeEnabled());
    expect(languageField()).toHaveValue(locale);
    fireEvent.change(titleField(), { target: { value: 'Offline list' } });
    fireEvent.click(createButtons()[0]);
    await waitFor(() => expect(fake.callsTo('POST', '/designs')).toHaveLength(1));
    expect(fake.callsTo('POST', '/designs')[0].body).toMatchObject({ languageCode: locale });
  });

  it('lists the missing title before creating, and creates nothing', async () => {
    const { fake } = renderPage();
    await waitFor(() => expect(languageField()).toHaveValue('es_CL'));

    fireEvent.click(createButtons()[0]);
    const summary = screen.getByRole('region', { name: 'design_create_problems_heading_one' });
    await waitFor(() => expect(summary).toHaveFocus());
    expect(within(summary).getByRole('link', { name: 'design_title_input_label' })).toHaveAttribute('href', '#new-design-title');
    expect(within(bar()).getByRole('button', { name: 'case_editor_problems_one' })).toBeInTheDocument();
    expect(titleField()).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByText('design_title_required_error', { selector: '.invalid-feedback div' })).toBeInTheDocument();
    expect(fake.callsTo('POST', '/designs')).toHaveLength(0);

    fireEvent.change(titleField(), { target: { value: 'Named' } });
    expect(screen.queryByRole('region', { name: 'design_create_problems_heading_one' })).not.toBeInTheDocument();
  });

  it('creates a design without a case and opens its editor in place of the page', async () => {
    const { fake, router } = renderPage({ before: ['/designs'] });
    await waitFor(() => expect(languageField()).toHaveValue('es_CL'));

    fireEvent.change(titleField(), { target: { value: '  Truth and friendship ' } });
    fireEvent.change(languageField(), { target: { value: 'en_US' } });
    fireEvent.click(createButtons()[1]);

    await waitFor(() => expect(location()).toBe('/designs/77/edit'));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    const [creation] = fake.callsTo('POST', '/designs');
    expect(creation.body).toMatchObject({ caseId: null, tagIds: [], languageCode: 'en_US' });
    expect(creation.body.design).toMatchObject({ schemaVersion: 'ethicapp-design/v2', title: 'Truth and friendship' });

    // Back from the editor returns to the library, not to this page.
    await router.navigate(-1);
    await waitFor(() => expect(location()).toBe('/designs'));
  });

  it('previews the case of the URL, drops the parameter and focuses the title', async () => {
    const { fake } = renderPage({ path: '/designs/new?caseId=5' });

    expect(screen.getByText('design_new_from_case_loading')).toHaveAttribute('role', 'status');
    expect(createButtons()[0]).toBeDisabled();
    await waitFor(() => expect(preview()).toHaveAccessibleName('design_create_case_from_view Own case'));
    expect(location()).toBe('/designs/new');
    await waitFor(() => expect(titleField()).toHaveFocus());
    expect(within(preview()).getByText('case_editor_pdf_pages_other[3]')).toBeInTheDocument();
    expect(within(preview()).getByText('design_create_case_private_note')).toBeInTheDocument();
    // The case of the address is not a change of the teacher's.
    expect(within(bar()).queryByText('design_editor_save_state_unsaved')).not.toBeInTheDocument();

    fireEvent.change(titleField(), { target: { value: 'From a case' } });
    fireEvent.click(createButtons()[0]);
    await waitFor(() => expect(fake.callsTo('POST', '/designs')).toHaveLength(1));
    expect(fake.callsTo('POST', '/designs')[0].body).toMatchObject({ caseId: 5, languageCode: 'es_CL' });
  });

  it.each([
    ['another teacher\'s private case', { 'GET /cases/5': () => ok({ ...OWN_CASE, creator: 9 }) }, '5', 'design_new_from_case_not_available'],
    ['an archived case of the teacher\'s', { 'GET /cases/5': () => ok({ ...OWN_CASE, archived: true }) }, '5', 'design_new_from_case_archived'],
    ['a case that cannot be read', { 'GET /cases/5': () => { throw refusal(404, null); } }, '5', 'design_new_from_case_not_available'],
    ['a failed load', { 'GET /cases/5': () => { throw refusal(500, null); } }, '5', 'design_new_from_case_load_failed'],
    ['an id that is not one', {}, 'abc', 'design_new_from_case_not_available']
  ])('does not preselect %s, and says why in a warning', async (_label, handlers, caseId, key) => {
    renderPage({ path: `/designs/new?caseId=${caseId}`, handlers });

    const notice = await screen.findByRole('alert');
    expect(notice).toHaveTextContent(key);
    expect(notice).toHaveClass('alert-warning');
    expect(caseField()).toHaveValue('');
    expect(screen.queryByRole('region', { name: /^design_create_case_/ })).not.toBeInTheDocument();
  });

  it('offers the archived cases for the teacher\'s own archived case', async () => {
    renderPage({ path: '/designs/new?caseId=5', handlers: { 'GET /cases/5': () => ok({ ...OWN_CASE, archived: true }) } });

    const notice = await screen.findByRole('alert');
    expect(within(notice).getByRole('link', { name: 'design_create_case_view_archived' })).toHaveAttribute('href', '/cases?tab=archived');
  });

  it('loads the case again after a failed load', async () => {
    let answers = 0;
    renderPage({
      path: '/designs/new?caseId=5',
      handlers: {
        'GET /cases/5': () => {
          answers += 1;
          if (answers === 1) {
            throw refusal(500, null);
          }
          return ok(OWN_CASE);
        }
      }
    });

    const notice = await screen.findByRole('alert');
    fireEvent.click(within(notice).getByRole('button', { name: 'design_create_case_retry' }));
    await waitFor(() => expect(preview()).toHaveAccessibleName('design_create_case_from_view Own case'));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('follows the chosen case\'s language until the teacher picks one', async () => {
    const { fake } = renderPage({ handlers: { 'GET /cases/search': () => ok([ENGLISH_CASE]) } });
    await waitFor(() => expect(languageField()).toHaveValue('es_CL'));

    fireEvent.change(caseField(), { target: { value: 'wh' } });
    fireEvent.mouseDown(await findOption('Whistleblower'));
    expect(preview()).toHaveAccessibleName('design_create_case_chosen Whistleblower');
    expect(languageField()).toHaveValue('en_US');
    expect(screen.getByText('design_create_language_from_case')).toBeInTheDocument();
    expect(within(bar()).getByText('design_editor_save_state_unsaved')).toBeInTheDocument();

    // Removing the case returns to the profile's language.
    fireEvent.click(within(preview()).getByRole('button', { name: 'remove' }));
    expect(languageField()).toHaveValue('es_CL');
    expect(screen.getByText('design_create_language_help')).toBeInTheDocument();

    // A language picked by hand stays when a case is chosen.
    fireEvent.change(languageField(), { target: { value: 'es_CL' } });
    fireEvent.change(caseField(), { target: { value: 'wh' } });
    fireEvent.mouseDown(await findOption('Whistleblower'));
    expect(languageField()).toHaveValue('es_CL');
    expect(screen.getByText('design_create_language_help')).toBeInTheDocument();

    fireEvent.change(titleField(), { target: { value: 'Chosen' } });
    fireEvent.click(createButtons()[0]);
    await waitFor(() => expect(fake.callsTo('POST', '/designs')).toHaveLength(1));
    expect(fake.callsTo('POST', '/designs')[0].body).toMatchObject({ caseId: 8, languageCode: 'es_CL' });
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
    fireEvent.click(createButtons()[0]);
    await waitFor(() => expect(fake.callsTo('POST', '/designs')).toHaveLength(1));
    expect(fake.callsTo('POST', '/designs')[0].body.tagIds).toEqual([21]);
  });

  it('clears a case the server no longer lets the design use, and says so', async () => {
    renderPage({
      path: '/designs/new?caseId=5',
      handlers: { 'POST /designs': () => { throw refusal(404, 'CASE_NOT_AVAILABLE'); } }
    });
    await waitFor(() => expect(preview()).toBeInTheDocument());

    fireEvent.change(titleField(), { target: { value: 'Late' } });
    fireEvent.click(createButtons()[0]);
    const notice = await screen.findByRole('alert');
    expect(notice).toHaveTextContent('save_design_case_not_available');
    expect(notice).toHaveClass('alert-warning');
    expect(caseField()).toHaveValue('');
  });

  it('says when the design could not be created', async () => {
    renderPage({ handlers: { 'POST /designs': () => { throw refusal(500, null); } } });
    await waitFor(() => expect(languageField()).toHaveValue('es_CL'));

    fireEvent.change(titleField(), { target: { value: 'Unlucky' } });
    fireEvent.click(createButtons()[0]);
    expect(await screen.findByRole('alert')).toHaveTextContent('designs_create_failed');
    expect(createButtons()[0]).toBeEnabled();
  });

  it('cancels to the library when the page has no earlier entry', async () => {
    renderPage();
    await waitFor(() => expect(languageField()).toHaveValue('es_CL'));

    fireEvent.click(screen.getAllByRole('button', { name: 'cancel' })[0]);
    await waitFor(() => expect(location()).toBe('/designs'));
  });

  it('cancels back to where the teacher came from', async () => {
    window.history.replaceState({ idx: 1 }, '');
    renderPage({ path: '/designs/new?caseId=5', before: ['/cases/5'] });
    await waitFor(() => expect(preview()).toBeInTheDocument());

    fireEvent.click(screen.getAllByRole('button', { name: 'cancel' })[1]);
    await waitFor(() => expect(location()).toBe('/cases/5'));
  });

  it('asks before leaving with unsaved changes: "Quedarme" stays, "Salir sin guardar" leaves', async () => {
    const user = userEvent.setup();
    renderPage();
    await waitFor(() => expect(languageField()).toHaveValue('es_CL'));
    await user.type(titleField(), 'Half a design');

    await user.click(within(bar()).getByRole('link', { name: 'designs_page_title' }));
    let dialog = leaveDialog();
    expect(dialog).toHaveTextContent('design_create_leave_body');
    await user.click(within(dialog).getByRole('button', { name: 'design_editor_saving_leave_stay' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(location()).toBe('/designs/new');
    expect(titleField()).toHaveValue('Half a design');

    await user.click(screen.getAllByRole('button', { name: 'cancel' })[1]);
    dialog = leaveDialog();
    await user.click(within(dialog).getByRole('button', { name: 'design_editor_saving_leave_confirm' }));
    await waitFor(() => expect(location()).toBe('/designs'));
  });

  it('leaves at once when nothing changed, the language\'s default included', async () => {
    renderPage({ path: '/designs/new?caseId=5' });
    await waitFor(() => expect(preview()).toBeInTheDocument());

    fireEvent.click(within(bar()).getByRole('link', { name: 'designs_page_title' }));
    await waitFor(() => expect(location()).toBe('/designs'));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
