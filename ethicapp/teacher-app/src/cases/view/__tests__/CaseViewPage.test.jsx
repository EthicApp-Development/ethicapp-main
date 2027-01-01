// The case view (#1606): its states (loading, not found, failed, ready), the
// head, facts, uses and tabs it draws from caseViewModel, and its actions,
// over a fake client whose store the actions change.
import { I18nContext } from '@ethicapp/shared/i18n/i18nContext.js';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDesignsApi } from '../../../designs/api/designsApi.js';
import { createFakeClient, ok, refusal, testTranslate } from '../../../designs/library/__tests__/designsTestSupport.jsx';
import LocationProbe from '../../../designs/library/__tests__/LocationProbe.jsx';
import {
  SERVICES, SPANISH, analysis, fakeCaseAnalysesApi, fakeExternalServicesApi
} from '../../analyses/__tests__/analysesTestSupport.jsx';
import { createCasesApi } from '../../api/casesApi.js';
import { CASES_LIST_NOTICE_STATE, forgetCasesList, rememberCasesList } from '../../library/casesListLocation.js';
import { LANGUAGES, TEACHER_ID, caseItem } from '../../model/__tests__/modelFixtures.js';
import CaseViewPage from '../CaseViewPage.jsx';

const KEYS = Object.freeze({ locale: 'es_CL', t: testTranslate });
const LICENSES = [{ code: 'CC-BY-NC-SA-4.0', name: 'Creative Commons BY-NC-SA 4.0', url: 'https://creativecommons.org/licenses/by-nc-sa/4.0/' }];

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

// A case as GET /cases/:id answers it: no `usage`, its rendered pages.
function viewedCase(overrides = {}) {
  const item = caseItem({
    id: 7,
    pdfPath: '/uploads/cases/7/case.pdf',
    representations: [
      { rel: 'content', href: '/uploads/cases/7/case.pdf', mediaType: 'application/pdf' },
      { rel: 'rendered-image', href: '/uploads/cases/7/pages/1.png', mediaType: 'image/png', pageNumber: 1 },
      { rel: 'rendered-image', href: '/uploads/cases/7/pages/2.png', mediaType: 'image/png', pageNumber: 2 }
    ],
    ...overrides
  });
  delete item.usage;
  return item;
}

const DOCUMENT_URL = 'https://docs.google.com/document/d/E2Edocument000000000001/preview';
const NO_USES = Object.freeze({
  ownDesigns: [], activityCount: 0, otherDesignCount: 0, otherTeacherCount: 0, designsKeepingAccess: 0
});

// Shows the router state's notice, where the library would show it.
function LibraryProbe() {
  const location = useLocation();
  const notice = location.state?.[CASES_LIST_NOTICE_STATE];
  return (
    <>
      <LocationProbe />
      <output data-testid="library-notice">{notice ? testTranslate(notice.messageKey, notice.params) : ''}</output>
    </>
  );
}

/**
 * The view at `/cases/:id` over a fake client holding `cases` (by id, the
 * teacher's own and others'), with `uses` by id; `handlers` replace answers.
 */
function renderView({
  path = '/cases/7',
  cases = [viewedCase()],
  uses = { 7: NO_USES },
  handlers = {},
  profile = { id: TEACHER_ID },
  analyses = [],
  services: catalog = [],
  language = KEYS,
  pollIntervalMs
} = {}) {
  const store = new Map(cases.map((item) => [item.id, clone(item)]));
  let nextId = 100;
  const own = (archived) => [...store.values()]
    .filter((item) => item.creator === TEACHER_ID && item.archived === archived);
  const perCase = {};
  for (const id of store.keys()) {
    Object.assign(perCase, {
      [`GET /cases/${id}`]: () => {
        if (!store.has(id)) {
          throw refusal(404, 'CASE_NOT_FOUND');
        }
        return ok(clone(store.get(id)));
      },
      [`GET /cases/${id}/uses`]: () => ok(uses[id] ?? NO_USES),
      [`GET /cases/${id}/document-processing`]: () => ok({ caseId: id, documentProcessing: store.get(id).documentProcessing }),
      [`POST /cases/${id}/duplicate`]: () => {
        const copy = { ...clone(store.get(id)), id: nextId++, title: `${store.get(id).title} (copia)` };
        store.set(copy.id, copy);
        return ok(copy);
      },
      [`POST /cases/${id}/import`]: () => {
        const copy = { ...clone(store.get(id)), id: nextId++, creator: TEACHER_ID, importedFromCaseId: id, visibility: 'private' };
        store.set(copy.id, copy);
        return ok(copy);
      },
      [`PATCH /cases/${id}/archive`]: ({ body }) => {
        store.get(id).archived = body.archived;
        return ok({ id, archived: body.archived });
      },
      [`DELETE /cases/${id}`]: () => {
        store.delete(id);
        return { status: 'ok' };
      }
    });
  }
  const fake = createFakeClient({
    'GET /cases': ({ query }) => ok(clone(own(query?.scope === 'archived'))),
    'GET /languages': () => ok(LANGUAGES),
    'GET /licenses': () => ok(LICENSES),
    ...perCase,
    ...handlers
  });
  // A copy made by an action is read through the same handlers.
  const client = {
    ...fake.client,
    get: (url, ...args) => {
      const match = /^\/cases\/(\d+)$/.exec(url);
      if (match && !fake.handlers[`GET ${url}`] && store.has(Number(match[1]))) {
        fake.calls.push({ method: 'GET', path: url });
        return Promise.resolve(ok(clone(store.get(Number(match[1])))));
      }
      if (/^\/cases\/\d+\/uses$/.test(url) && !fake.handlers[`GET ${url}`]) {
        return Promise.resolve(ok(NO_USES));
      }
      return fake.client.get(url, ...args);
    }
  };
  const caseAnalysesApi = fakeCaseAnalysesApi(analyses);
  const services = {
    casesApi: createCasesApi(client),
    languagesApi: createDesignsApi(client),
    loadProfile: vi.fn(async () => profile),
    analysisApis: { caseAnalysesApi, externalServicesApi: fakeExternalServicesApi(catalog) }
  };
  const view = render(
    <I18nContext.Provider value={language}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/cases" element={<LibraryProbe />} />
          <Route path="/cases/:id" element={<><CaseViewPage services={services} pollIntervalMs={pollIntervalMs} /><LocationProbe /></>} />
          <Route path="*" element={<LocationProbe />} />
        </Routes>
      </MemoryRouter>
    </I18nContext.Provider>
  );
  return { ...view, fake, store, services, caseAnalysesApi };
}

const location = () => screen.getByTestId('location').textContent;
const heading = () => screen.getByRole('heading', { level: 2 });
const loaded = (title = 'Privacidad en apps de salud') => screen.findByRole('heading', { level: 2, name: title });
const facts = () => within(screen.getByRole('list', { name: 'case_view_facts_label' })).getAllByRole('listitem').map((chip) => chip.textContent);
const uses = () => screen.getByRole('region', { name: 'case_view_uses_label' });
const tabs = () => within(screen.getByRole('tablist', { name: 'case_analysis_tabs_label' })).getAllByRole('tab');
const tab = (name) => within(screen.getByRole('tablist', { name: 'case_analysis_tabs_label' })).getByRole('tab', { name: new RegExp(`^${name}`) });
const menuButton = () => screen.getByRole('button', { name: 'cases_more_actions' });
const openMenu = () => {
  fireEvent.click(menuButton());
  return screen.getByRole('menu');
};
const entry = (key) => within(screen.getByRole('menu')).getByRole('menuitem', { name: new RegExp(`^${key}`) });
const notice = () => screen.getAllByRole('status').find((region) => region.classList.contains('cases-notice-region'));

describe('CaseViewPage', () => {
  beforeEach(() => {
    forgetCasesList();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('shows the author the head, the facts, the designs that use the case and the case text', async () => {
    renderView({
      uses: { 7: { ownDesigns: [{ id: 21, title: 'Debate', archived: false }], activityCount: 0, otherDesignCount: 0, otherTeacherCount: 0, designsKeepingAccess: 0 } }
    });

    expect(screen.getByText('loading')).toBeInTheDocument();
    await loaded();
    // The title is the only level-2 heading.
    expect(screen.getAllByRole('heading', { level: 2 })).toHaveLength(1);
    expect(heading().nextElementSibling).toHaveTextContent('Ana Rojas · case_view_created[1 de diciembre de 2026]');
    expect(screen.getByRole('link', { name: 'cases_page_title' })).toHaveAttribute('href', '/cases');
    expect(facts()).toEqual([
      'cases_status_ready',
      'case_view_chip_private',
      'Español',
      'CC BY-NC-SA 4.0',
      'rights_status_own_work',
      'cases_meta_pages_other[4]',
      'Salud'
    ]);
    expect(uses()).toHaveTextContent('case_view_uses_total_one[1]');
    expect(within(uses()).getByRole('link', { name: 'Debate' })).toHaveAttribute('href', '/designs/21');

    expect(screen.getByRole('link', { name: 'cases_new_design_action' })).toHaveAttribute('href', '/designs/new?caseId=7');
    expect(tabs().map((item) => item.textContent.trim())).toEqual(['case_analysis_tab_case_text', 'case_view_tab_rights']);
    expect(tab('case_analysis_tab_case_text')).toHaveAttribute('aria-selected', 'true');
    expect(screen.getAllByRole('img').map((image) => image.getAttribute('alt'))).toEqual([
      'ethical_cases_document_page_alt[1]', 'ethical_cases_document_page_alt[2]'
    ]);
    expect(screen.getByRole('link', { name: 'case_view_open_pdf' })).toHaveAttribute('href', '/uploads/cases/7/case.pdf');
    expect(document.querySelector('iframe')).toBeNull();

    // "Edit" opens the React editor (#1608).
    fireEvent.click(screen.getByRole('button', { name: 'cases_action_edit' }));
    expect(location()).toBe('/cases/7/edit');
  });

  it('returns to the library as the teacher left it', async () => {
    rememberCasesList('?tab=archived');
    renderView();
    await loaded();

    fireEvent.click(screen.getByRole('link', { name: 'cases_page_title' }));
    expect(location()).toBe('/cases?tab=archived');
  });

  it('shows the rights, and the material only for a case that has some', async () => {
    renderView({
      cases: [viewedCase({
        attributionText: 'Adaptado de un caso real.',
        videos: [{ youtubeVideoId: 'abcdefghijk', position: 1, metadata: { title: 'Entrevista', availability: 'available' } }],
        documents: [{ url: DOCUMENT_URL, position: 1, availability: { status: 'available', name: 'Anexo', mimeType: 'application/vnd.google-apps.document' } }]
      })]
    });
    await loaded();

    expect(tabs()).toHaveLength(3);
    expect(tab('case_view_tab_material')).toHaveAccessibleName('case_view_tab_material 2');
    fireEvent.click(tab('case_view_tab_material'));
    const material = screen.getByRole('tabpanel');
    expect(material).toHaveTextContent('Entrevista');
    expect(within(material).getByRole('link', { name: /Anexo/ })).toHaveAttribute('href', DOCUMENT_URL);
    expect(screen.getAllByRole('heading', { level: 2 })).toHaveLength(1);
    expect(within(material).getByRole('heading', { level: 3, name: 'sessionDetail.caseMaterialHeading' })).toBeInTheDocument();

    fireEvent.click(tab('case_view_tab_rights'));
    const rights = screen.getByRole('tabpanel');
    expect(rights).toHaveTextContent('ana@example.org');
    expect(within(rights).getByRole('link', { name: /Creative Commons BY-NC-SA 4.0/ })).toHaveAttribute('href', LICENSES[0].url);
    expect(rights).toHaveTextContent('attribution_text');
    expect(rights).toHaveTextContent('Adaptado de un caso real.');
    expect(screen.queryByText('case_view_rights_no_details')).not.toBeInTheDocument();
  });

  it('is not found for a 404 and for an id that is none, and says so when the case cannot be loaded', async () => {
    const { fake, unmount } = renderView({ handlers: { 'GET /cases/7': () => { throw refusal(404, 'CASE_NOT_FOUND'); } } });
    expect(await screen.findByRole('alert')).toHaveTextContent('case_view_not_found');
    expect(screen.queryByRole('heading', { level: 2 })).not.toBeInTheDocument();
    expect(fake.callsTo('GET', '/cases/7/uses')).toHaveLength(0);
    unmount();

    const missing = renderView({ path: '/cases/not-a-case' });
    expect(await screen.findByRole('alert')).toHaveTextContent('case_view_not_found');
    expect(missing.fake.calls).toHaveLength(0);
    expect(screen.getByRole('link', { name: 'cases_page_title' })).toHaveAttribute('href', '/cases');
    missing.unmount();

    renderView({ handlers: { 'GET /cases/7': () => { throw refusal(500, null); } } });
    expect(await screen.findByRole('alert')).toHaveTextContent('case_view_load_failed');
  });

  it('still shows the case when its uses cannot be loaded', async () => {
    renderView({ handlers: { 'GET /cases/7/uses': () => { throw refusal(500, null); } } });
    await loaded();

    expect(uses()).toHaveTextContent('case_view_uses_failed');
    expect(facts()[0]).toBe('cases_status_ready');
  });

  it('duplicates and archives, staying on the view, and opens the copy of a case in use in the editor', async () => {
    const { fake } = renderView();
    await loaded();

    openMenu();
    expect(within(screen.getByRole('menu')).getAllByRole('menuitem').map((item) => item.textContent))
      .toEqual(['case_view_open_pdf', 'cases_action_duplicate', 'cases_action_archive', 'cases_action_delete']);
    fireEvent.click(entry('cases_action_duplicate'));
    await waitFor(() => expect(notice()).toHaveTextContent('ethical_cases_duplicate_success'));
    expect(fake.callsTo('POST', '/cases/7/duplicate')).toHaveLength(1);
    expect(location()).toBe('/cases/7');

    openMenu();
    fireEvent.click(entry('cases_action_archive'));
    await waitFor(() => expect(notice()).toHaveTextContent('ethical_cases_archive_success'));
    expect(facts()).toContain('case_view_chip_archived');
    expect(screen.queryByRole('link', { name: 'cases_new_design_action' })).not.toBeInTheDocument();
    openMenu();
    fireEvent.click(entry('cases_action_restore'));
    await waitFor(() => expect(notice()).toHaveTextContent('ethical_cases_unarchive_success'));
    expect(facts()).not.toContain('case_view_chip_archived');
    expect(fake.callsTo('PATCH', '/cases/7/archive').map((call) => call.body)).toEqual([{ archived: true }, { archived: false }]);
  });

  it('offers Duplicate to edit for a case in use, which opens the copy in the editor, and cannot delete it', async () => {
    renderView({
      cases: [viewedCase({ hasLaunchedDesignActivity: true })],
      uses: { 7: { ...NO_USES, ownDesigns: [{ id: 21, title: 'Debate', archived: false }], activityCount: 2 } }
    });
    await loaded();

    expect(facts()[0]).toBe('cases_status_in_use_other[2]');
    openMenu();
    expect(entry('cases_action_delete')).toHaveAttribute('aria-disabled', 'true');
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'cases_action_duplicate_to_edit' }));
    await waitFor(() => expect(location()).toBe('/cases/100/edit'));
  });

  it('asks before deleting, then returns to the library as it was left, with the notice', async () => {
    rememberCasesList('?q=salud');
    const { fake } = renderView();
    await loaded();

    openMenu();
    fireEvent.click(entry('cases_action_delete'));
    const dialog = await screen.findByRole('dialog', { name: 'cases_delete_dialog_title[Privacidad en apps de salud]' });
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'cases_delete_dialog_confirm' })).toBeEnabled());
    fireEvent.click(within(dialog).getByRole('button', { name: 'cases_delete_dialog_confirm' }));

    await waitFor(() => expect(location()).toBe('/cases?q=salud'));
    expect(screen.getByTestId('library-notice')).toHaveTextContent('cases_notice_deleted[Privacidad en apps de salud]');
    expect(fake.callsTo('DELETE', '/cases/7')).toHaveLength(1);
  });

  it('archives instead of deleting when the dialog says so, and reloads after a coded refusal', async () => {
    const { fake } = renderView({ handlers: { 'DELETE /cases/7': () => { throw refusal(409, 'CASE_USED_BY_LAUNCHED_ACTIVITY'); } } });
    await loaded();

    openMenu();
    fireEvent.click(entry('cases_action_delete'));
    let dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'cases_delete_dialog_archive' }));
    await waitFor(() => expect(notice()).toHaveTextContent('ethical_cases_archive_success'));
    expect(facts()).toContain('case_view_chip_archived');

    openMenu();
    fireEvent.click(entry('cases_action_delete'));
    dialog = await screen.findByRole('dialog');
    // An archived case is not offered to be archived again.
    expect(within(dialog).queryByRole('button', { name: 'cases_delete_dialog_archive' })).not.toBeInTheDocument();
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'cases_delete_dialog_confirm' })).toBeEnabled());
    fireEvent.click(within(dialog).getByRole('button', { name: 'cases_delete_dialog_confirm' }));
    await waitFor(() => expect(notice()).toHaveTextContent('cases_notice_delete_used_by_activity'));
    await waitFor(() => expect(fake.calls.filter((call) => call.method === 'GET' && call.path === '/cases/7')).toHaveLength(2));
    expect(location()).toBe('/cases/7');
  });

  it('lets another teacher import a shared case, then opens their copy', async () => {
    renderView({
      cases: [viewedCase({ creator: 99, visibility: 'public', public: true, authors: [{ authorFirstname: 'Eva', authorLastname: 'Soto', authorEmail: 'eva@example.org' }] })],
      uses: { 7: { ownDesigns: [], activityCount: 0 } }
    });
    await loaded();

    expect(heading().nextElementSibling).toHaveTextContent('Eva Soto');
    expect(facts()).toContain('case_view_chip_shared');
    // Another teacher's menu holds only "Open PDF" (#1641).
    openMenu();
    expect(within(screen.getByRole('menu')).getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['case_view_open_pdf']);
    expect(entry('case_view_open_pdf')).toHaveAttribute('href', '/uploads/cases/7/case.pdf');
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
    expect(screen.queryByRole('button', { name: 'case_analysis_add_action' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'case_view_action_import' }));
    await waitFor(() => expect(notice()).toHaveTextContent('ethical_cases_import_success'));
    const viewCopy = screen.getByRole('link', { name: 'case_view_action_view_copy' });
    expect(viewCopy).toHaveAttribute('href', '/cases/100');
    expect(screen.queryByRole('button', { name: 'case_view_action_import' })).not.toBeInTheDocument();

    fireEvent.click(viewCopy);
    expect(await screen.findByRole('heading', { level: 2, name: 'Privacidad en apps de salud' })).toBeInTheDocument();
    expect(location()).toBe('/cases/100');
    await waitFor(() => expect(screen.getByRole('button', { name: 'cases_more_actions' })).toBeInTheDocument());
  });

  it('opens the PDF from the menu in a new tab, a link the keyboard reaches as the other entries (#1641)', async () => {
    renderView();
    await loaded();

    openMenu();
    const openPdf = entry('case_view_open_pdf');
    expect(openPdf.tagName).toBe('A');
    expect(openPdf).toHaveAttribute('href', '/uploads/cases/7/case.pdf');
    expect(openPdf).toHaveAttribute('target', '_blank');
    expect(openPdf).toHaveAttribute('rel', 'noreferrer');
    expect(openPdf).toHaveAttribute('tabindex', '-1');
    expect(openPdf.querySelector('i')).toHaveClass('fa-regular', 'fa-file-pdf');
    // The first entry takes the focus; the arrows, Home and End go through it.
    expect(openPdf).toHaveFocus();
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'ArrowDown' });
    expect(entry('cases_action_duplicate')).toHaveFocus();
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'ArrowUp' });
    expect(openPdf).toHaveFocus();
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'ArrowUp' });
    expect(entry('cases_action_delete')).toHaveFocus();
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Home' });
    expect(openPdf).toHaveFocus();

    // Space opens it as Enter does; the browser opens the link, and the menu closes.
    const opened = vi.fn((event) => event.preventDefault());
    openPdf.addEventListener('click', opened);
    fireEvent.keyDown(screen.getByRole('menu'), { key: ' ' });
    expect(opened).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(menuButton()).toHaveFocus();
  });

  it('offers Open PDF while the pages are rendered, and not for a case without a PDF (#1641)', async () => {
    const pending = renderView({
      cases: [viewedCase({
        documentProcessing: { status: 'pending' },
        representations: [{ rel: 'content', href: '/uploads/cases/7/case.pdf', mediaType: 'application/pdf' }]
      })]
    });
    await loaded();
    openMenu();
    expect(entry('case_view_open_pdf')).toHaveAttribute('href', '/uploads/cases/7/case.pdf');
    pending.unmount();

    const withoutPdf = renderView({ cases: [viewedCase({ pdfPath: null, representations: [] })] });
    await loaded();
    openMenu();
    expect(within(screen.getByRole('menu')).getAllByRole('menuitem').map((item) => item.textContent))
      .toEqual(['cases_action_duplicate', 'cases_action_archive', 'cases_action_delete']);
    withoutPdf.unmount();

    renderView({ cases: [viewedCase({ creator: 99, visibility: 'public', public: true, pdfPath: null, representations: [] })] });
    await loaded();
    expect(screen.getByRole('button', { name: 'case_view_action_import' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'cases_more_actions' })).not.toBeInTheDocument();
  });

  it('says why an import failed', async () => {
    renderView({
      cases: [viewedCase({ creator: 99, visibility: 'public', public: true })],
      handlers: { 'POST /cases/7/import': () => { throw refusal(403, 'CASE_NOT_IMPORTABLE'); } }
    });
    await loaded();

    fireEvent.click(screen.getByRole('button', { name: 'case_view_action_import' }));
    await waitFor(() => expect(notice()).toHaveTextContent('cases_notice_import_not_importable'));
  });

  it('falls back to the PDF while the pages are rendered, then shows them', async () => {
    const { store } = renderView({
      cases: [viewedCase({
        documentProcessing: { status: 'pending' },
        representations: [{ rel: 'content', href: '/uploads/cases/7/case.pdf', mediaType: 'application/pdf' }]
      })],
      pollIntervalMs: 20
    });
    await loaded();

    expect(facts()[0]).toBe('cases_status_processing');
    expect(screen.getByText('ethical_cases_document_processing_wait')).toBeInTheDocument();
    expect(screen.queryAllByRole('img')).toHaveLength(0);
    expect(document.querySelector('iframe')).toHaveAttribute('src', expect.stringMatching(/^\/uploads\/cases\/7\/case\.pdf(#|$)/));

    Object.assign(store.get(7), viewedCase());
    await waitFor(() => expect(screen.getAllByRole('img')).toHaveLength(2));
    expect(facts()[0]).toBe('cases_status_ready');
    expect(document.querySelector('iframe')).toBeNull();
  });

  it('says an analysis was removed', async () => {
    renderView({ analyses: [analysis(SERVICES.evaluation)], services: [SERVICES.evaluation] });
    await loaded();

    fireEvent.click(await screen.findByRole('tab', { name: /^Evaluación del caso/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'case_analysis_remove_action' }));
    const dialog = screen.getByRole('dialog', { name: 'case_analysis_remove_title[Evaluación del caso]' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'case_analysis_remove_confirm' }));

    await waitFor(() => expect(notice()).toHaveTextContent('case_analysis_remove_notice[Evaluación del caso]'));
    expect(tab('case_analysis_tab_case_text')).toHaveAttribute('aria-selected', 'true');
  });

  it('gives the case text the teacher catalogs\' words', async () => {
    renderView({
      language: SPANISH,
      cases: [viewedCase({
        documentProcessing: { status: 'processing' },
        representations: [{ rel: 'content', href: '/uploads/cases/7/case.pdf', mediaType: 'application/pdf' }]
      })]
    });
    await loaded();

    expect(screen.getByText(SPANISH.t('ethical_cases_document_processing_wait'))).toBeInTheDocument();
    expect(screen.getByRole('link', { name: SPANISH.t('case_view_open_pdf') })).toHaveAttribute('href', '/uploads/cases/7/case.pdf');
    expect(screen.getByTitle(SPANISH.t('ethical_cases_document_viewer_title'))).toBeInTheDocument();
  });
});
