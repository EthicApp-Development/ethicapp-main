// The case view's analysis tabs (#1605), as the AngularJS `case-view-tabs`
// (#651, #1039, #1040) shows them: one tab per analysis between the case
// view's fixed tabs, the polling while a generation runs, "Add analysis"
// and "Remove analysis".
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import CaseAnalysisTabs from '../CaseAnalysisTabs.jsx';
import { CASE_TAB_MATERIAL, CASE_TAB_RIGHTS, CASE_TAB_TEXT } from '../caseTabs.js';
import {
  advance,
  analysis,
  deferred,
  ENGLISH,
  fakeCaseAnalysesApi,
  fakeExternalServicesApi,
  quietLogger,
  refusal,
  renderIn,
  SERVICES,
  SPANISH,
  summaryOf
} from './analysesTestSupport.jsx';

const t = SPANISH.t;

function fixedTabs(language = SPANISH, { material = false } = {}) {
  return {
    leadingTabs: [
      {
        key: CASE_TAB_TEXT,
        label: language.t('case_analysis_tab_case_text'),
        icon: 'fa-solid fa-book',
        content: <p>Las páginas del caso</p>,
        keepMounted: true
      },
      ...(material ? [{ key: CASE_TAB_MATERIAL, label: language.t('case_view_tab_material'), count: 2, content: <p>Videos</p> }] : [])
    ],
    trailingTabs: [{ key: CASE_TAB_RIGHTS, label: language.t('case_view_tab_rights'), content: <p>Licencia del caso</p> }]
  };
}

function renderTabs({
  analyses = [],
  services = [],
  isCreator = true,
  language = SPANISH,
  material = false,
  props = {}
} = {}) {
  const caseAnalysesApi = fakeCaseAnalysesApi(analyses);
  const externalServicesApi = fakeExternalServicesApi(services);
  const onAnalysisRemoved = vi.fn();
  const view = renderIn(
    <CaseAnalysisTabs
      caseId={7}
      isCreator={isCreator}
      {...fixedTabs(language, { material })}
      onAnalysisRemoved={onAnalysisRemoved}
      apis={{ caseAnalysesApi, externalServicesApi }}
      logger={quietLogger}
      {...props}
    />,
    language
  );
  return { ...view, caseAnalysesApi, externalServicesApi, onAnalysisRemoved };
}

const tabNames = () => screen.getAllByRole('tab').map((tab) => tab.textContent.trim());
const tab = (name) => screen.getByRole('tab', { name: new RegExp(`^${name}`) });
const visiblePanel = () => screen.getAllByRole('tabpanel').filter((panel) => !panel.hidden);
const addButton = () => screen.queryByRole('button', { name: t('case_analysis_add_action') });

async function waitForTabs(count) {
  await waitFor(() => expect(screen.getAllByRole('tab')).toHaveLength(count));
}

describe('the analysis tabs', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('shows a tab per analysis between the fixed tabs, each with its status, the case text open', async () => {
    renderTabs({
      material: true,
      analyses: [
        analysis(SERVICES.evaluation),
        analysis(SERVICES.mock, { status: 'processing' }),
        analysis(SERVICES.topicListing, { status: 'failed', errorCode: 'timeout' })
      ],
      services: [SERVICES.evaluation, SERVICES.mock, SERVICES.topicListing]
    });

    await waitForTabs(6);
    expect(screen.getByRole('tablist', { name: t('case_analysis_tabs_label') })).toBeInTheDocument();
    expect(tabNames()).toEqual([
      'Texto del caso',
      'Material 2',
      'Evaluación del caso (Listo)',
      'Análisis de prueba (En proceso)',
      'Temas del caso (Falló)',
      'Derechos'
    ]);
    expect(tab('Evaluación del caso')).toHaveAccessibleName('Evaluación del caso (Listo)');
    expect(tab('Texto del caso')).toHaveAttribute('aria-selected', 'true');
    expect(tab('Texto del caso')).toHaveAttribute('tabindex', '0');
    expect(tab('Derechos')).toHaveAttribute('tabindex', '-1');
    expect(visiblePanel()).toHaveLength(1);
    expect(visiblePanel()[0]).toHaveTextContent('Las páginas del caso');
    // Every service is chosen already: nothing to add.
    expect(addButton()).toBeNull();
  });

  it('shows no tab bar for a case with only its text and nothing to add', async () => {
    const { caseAnalysesApi } = renderTabs({ isCreator: false, props: { trailingTabs: [] } });

    await waitFor(() => expect(caseAnalysesApi.list).toHaveBeenCalledWith(7));
    expect(screen.queryByRole('tablist')).toBeNull();
    expect(screen.queryByRole('tabpanel')).toBeNull();
    expect(screen.getByText('Las páginas del caso')).toBeVisible();
  });

  it('opens a tab on click: the case text stays rendered, an analysis panel exists only while open', async () => {
    const { caseAnalysesApi } = renderTabs({ analyses: [analysis(SERVICES.mock)] });
    await waitForTabs(3);

    fireEvent.click(tab('Análisis de prueba'));
    expect(tab('Análisis de prueba')).toHaveAttribute('aria-selected', 'true');
    expect(await screen.findByText(t('case_analysis_mock_note'))).toBeInTheDocument();
    expect(screen.getByText('Las páginas del caso')).not.toBeVisible();
    expect(visiblePanel()).toHaveLength(1);
    expect(visiblePanel()[0]).toHaveAttribute('aria-labelledby', tab('Análisis de prueba').id);
    expect(caseAnalysesApi.get).toHaveBeenCalledTimes(1);

    fireEvent.click(tab('Derechos'));
    expect(screen.queryByText(t('case_analysis_mock_note'))).toBeNull();
    expect(visiblePanel()[0]).toHaveTextContent('Licencia del caso');

    fireEvent.click(tab('Análisis de prueba'));
    await screen.findByText(t('case_analysis_mock_note'));
    expect(caseAnalysesApi.get).toHaveBeenCalledTimes(2);
  });

  it('moves between the tabs with the arrow keys, Home and End', async () => {
    renderTabs({ analyses: [analysis(SERVICES.evaluation)] });
    await waitForTabs(3);
    const list = screen.getByRole('tablist');

    fireEvent.keyDown(list, { key: 'ArrowLeft' });
    expect(tab('Derechos')).toHaveAttribute('aria-selected', 'true');
    expect(tab('Derechos')).toHaveFocus();
    fireEvent.keyDown(list, { key: 'ArrowRight' });
    expect(tab('Texto del caso')).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(list, { key: 'End' });
    expect(tab('Derechos')).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(list, { key: 'Home' });
    expect(tab('Texto del caso')).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(list, { key: 'ArrowRight' });
    expect(tab('Evaluación del caso')).toHaveAttribute('aria-selected', 'true');
  });

  it('follows the open tab the view keeps, showing the case text for a tab not listed yet', async () => {
    const onActiveTabChange = vi.fn();
    const { rerender } = renderTabs({
      analyses: [analysis(SERVICES.mock)],
      props: { activeTab: SERVICES.mock.id, onActiveTabChange }
    });

    expect(await screen.findByText(t('case_analysis_mock_note'))).toBeInTheDocument();
    fireEvent.click(tab('Derechos'));
    expect(onActiveTabChange).toHaveBeenCalledWith(CASE_TAB_RIGHTS);
    // The view did not change it: the analysis stays open.
    expect(tab('Análisis de prueba')).toHaveAttribute('aria-selected', 'true');

    rerender(
      <CaseAnalysisTabs
        caseId={7}
        {...fixedTabs()}
        activeTab="not-chosen-service"
        apis={{ caseAnalysesApi: fakeCaseAnalysesApi([]), externalServicesApi: fakeExternalServicesApi() }}
        logger={quietLogger}
      />
    );
    await waitForTabs(2);
    expect(tab('Texto del caso')).toHaveAttribute('aria-selected', 'true');
  });

  it('polls while a generation runs and shows the result once it is ready', async () => {
    vi.useFakeTimers();
    const { caseAnalysesApi } = renderTabs({ analyses: [analysis(SERVICES.topicListing, { status: 'processing' })] });
    await advance();

    fireEvent.click(tab('Temas del caso'));
    await advance();
    expect(visiblePanel()[0]).toHaveTextContent(t('case_analysis_pending_message'));
    expect(caseAnalysesApi.list).toHaveBeenCalledTimes(1);

    await advance(5_000);
    expect(caseAnalysesApi.list).toHaveBeenCalledTimes(2);
    expect(tab('Temas del caso')).toHaveAccessibleName('Temas del caso (En proceso)');

    caseAnalysesApi.finish(SERVICES.topicListing);
    await advance(5_000);
    expect(caseAnalysesApi.list).toHaveBeenCalledTimes(3);
    expect(tab('Temas del caso')).toHaveAccessibleName('Temas del caso (Listo)');
    expect(visiblePanel()[0]).toHaveTextContent('Informed consent');
    expect(visiblePanel()[0]).not.toHaveTextContent(t('case_analysis_pending_message'));

    await advance(20_000);
    expect(caseAnalysesApi.list).toHaveBeenCalledTimes(3);
  });

  it('says when the list cannot be read, and reads it again on "Retry"', async () => {
    const caseAnalysesApi = fakeCaseAnalysesApi([analysis(SERVICES.evaluation)]);
    caseAnalysesApi.list.mockRejectedValueOnce(refusal(500));
    renderIn(
      <CaseAnalysisTabs
        caseId={7}
        isCreator
        {...fixedTabs()}
        apis={{ caseAnalysesApi, externalServicesApi: fakeExternalServicesApi([SERVICES.topicListing]) }}
        logger={quietLogger}
      />
    );

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(t('case_analysis_list_failed'));
    expect(addButton()).toBeNull();

    fireEvent.click(within(alert).getByRole('button', { name: t('case_analysis_retry') }));
    await waitForTabs(3);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(addButton()).toBeVisible();
  });

  it('shows titles and statuses in English', async () => {
    renderTabs({ language: ENGLISH, analyses: [analysis(SERVICES.mock, { status: 'requested' })] });

    await waitForTabs(3);
    expect(tabNames()).toEqual(['Case text', 'Mock analysis (Requested)', 'Rights']);
  });
});

describe('"Add analysis"', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('shows only for the creator, once a usable service is not chosen yet', async () => {
    const { externalServicesApi } = renderTabs({
      isCreator: false,
      analyses: [analysis(SERVICES.evaluation)],
      services: [SERVICES.evaluation, SERVICES.topicListing]
    });

    await waitForTabs(3);
    expect(externalServicesApi.catalog).not.toHaveBeenCalled();
    expect(addButton()).toBeNull();
  });

  it('offers the services not chosen yet, adds the chosen ones and opens the first new tab', async () => {
    vi.useFakeTimers();
    const { caseAnalysesApi, externalServicesApi } = renderTabs({
      analyses: [analysis(SERVICES.evaluation)],
      services: [SERVICES.evaluation, SERVICES.topicListing, SERVICES.mock]
    });
    await advance();
    expect(externalServicesApi.catalog).toHaveBeenCalledWith({ scopes: ['case'], locale: 'es_CL' });

    fireEvent.click(addButton());
    await advance();
    const dialog = screen.getByRole('dialog', { name: t('case_analysis_add_title') });
    expect(externalServicesApi.catalog).toHaveBeenCalledTimes(2);
    expect(dialog).toHaveTextContent(t('case_analysis_add_intro'));
    const boxes = within(dialog).getAllByRole('checkbox');
    expect(boxes).toHaveLength(2);
    expect(boxes[0]).toHaveAccessibleName('Temas del caso - Descripción de Temas del caso.');
    expect(boxes[1]).toHaveAccessibleName('Análisis de prueba - Descripción de Análisis de prueba.');
    expect(dialog).toHaveTextContent(t('case_analysis_llm_notice'));
    expect(dialog).toHaveTextContent(t('case_analysis_data_notice'));

    // Nothing chosen: the dialog asks for a tool and sends nothing.
    fireEvent.click(within(dialog).getByRole('button', { name: t('case_analysis_add_confirm') }));
    expect(within(dialog).getByRole('alert')).toHaveTextContent(t('case_analysis_add_select_tool'));
    expect(boxes[0]).toHaveAttribute('aria-invalid', 'true');
    expect(caseAnalysesApi.add).not.toHaveBeenCalled();

    fireEvent.click(boxes[0]);
    fireEvent.click(within(dialog).getByRole('button', { name: t('case_analysis_add_confirm') }));
    await advance();

    expect(caseAnalysesApi.add).toHaveBeenCalledWith(7, [SERVICES.topicListing.id]);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(tab('Temas del caso')).toHaveAttribute('aria-selected', 'true');
    expect(tab('Temas del caso')).toHaveAccessibleName('Temas del caso (Solicitado)');
    expect(visiblePanel()[0]).toHaveTextContent(t('case_analysis_pending_message'));
    expect(addButton()).toBeVisible();

    // The new analysis is followed like any generation in flight.
    caseAnalysesApi.finish(SERVICES.topicListing);
    await advance(5_000);
    expect(visiblePanel()[0]).toHaveTextContent('Informed consent');
  });

  it('keeps the added tab when a list requested before the addition answers after it', async () => {
    vi.useFakeTimers();
    const caseAnalysesApi = fakeCaseAnalysesApi([analysis(SERVICES.evaluation, { status: 'processing' })]);
    renderIn(
      <CaseAnalysisTabs
        caseId={7}
        isCreator
        {...fixedTabs()}
        apis={{
          caseAnalysesApi,
          externalServicesApi: fakeExternalServicesApi([SERVICES.evaluation, SERVICES.topicListing])
        }}
        logger={quietLogger}
      />
    );
    await advance();
    const old = deferred();
    caseAnalysesApi.list.mockImplementationOnce(() => old.promise);
    // The poll leaves; its answer will not have the new analysis.
    await advance(5_000);
    expect(caseAnalysesApi.list).toHaveBeenCalledTimes(2);

    fireEvent.click(addButton());
    await advance();
    const dialog = screen.getByRole('dialog', { name: t('case_analysis_add_title') });
    fireEvent.click(within(dialog).getByRole('checkbox'));
    fireEvent.click(within(dialog).getByRole('button', { name: t('case_analysis_add_confirm') }));
    await advance();
    expect(tab('Temas del caso')).toHaveAttribute('aria-selected', 'true');

    old.resolve([summaryOf(analysis(SERVICES.evaluation, { status: 'processing' }))]);
    await advance();

    expect(caseAnalysesApi.list).toHaveBeenCalledTimes(3);
    expect(tabNames()).toEqual(['Texto del caso', 'Evaluación del caso (En proceso)', 'Temas del caso (Solicitado)', 'Derechos']);
    expect(tab('Temas del caso')).toHaveAttribute('aria-selected', 'true');
  });

  it('keeps the dialog open and says why when the request is refused', async () => {
    const { caseAnalysesApi } = renderTabs({
      analyses: [analysis(SERVICES.evaluation)],
      services: [SERVICES.evaluation, SERVICES.topicListing]
    });
    caseAnalysesApi.add.mockRejectedValueOnce(refusal(400, 'CASE_ANALYSIS_SERVICE_INVALID'));

    fireEvent.click(await screen.findByRole('button', { name: t('case_analysis_add_action') }));
    const dialog = await screen.findByRole('dialog', { name: t('case_analysis_add_title') });
    fireEvent.click(await within(dialog).findByRole('checkbox'));
    fireEvent.click(within(dialog).getByRole('button', { name: t('case_analysis_add_confirm') }));

    expect(await within(dialog).findByRole('alert')).toHaveTextContent(t('case_analysis_save_invalid'));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(tabNames()).toHaveLength(3);

    fireEvent.click(within(dialog).getAllByRole('button', { name: t('cancel') }).at(-1));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('says when no service is left to add once the dialog read them again', async () => {
    const { externalServicesApi } = renderTabs({
      analyses: [analysis(SERVICES.evaluation)],
      services: [SERVICES.evaluation, SERVICES.topicListing]
    });
    const add = await screen.findByRole('button', { name: t('case_analysis_add_action') });
    externalServicesApi.catalog.mockResolvedValueOnce([]);
    fireEvent.click(add);

    const dialog = await screen.findByRole('dialog', { name: t('case_analysis_add_title') });
    expect(await within(dialog).findByText(t('case_analysis_add_none'))).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: t('case_analysis_add_confirm') })).toBeDisabled();
  });
});

describe('"Remove analysis"', () => {
  it('asks first, removes the tab, opens the case text and lets the view say so', async () => {
    const { caseAnalysesApi, onAnalysisRemoved } = renderTabs({
      analyses: [analysis(SERVICES.evaluation)],
      services: [SERVICES.evaluation]
    });
    await waitForTabs(3);
    expect(addButton()).toBeNull();

    fireEvent.click(tab('Evaluación del caso'));
    fireEvent.click(await screen.findByRole('button', { name: t('case_analysis_remove_action') }));
    const dialog = screen.getByRole('dialog', { name: t('case_analysis_remove_title', { title: 'Evaluación del caso' }) });
    expect(dialog).toHaveTextContent(t('case_analysis_remove_body'));
    expect(dialog).not.toHaveTextContent(t('case_analysis_remove_in_flight'));
    expect(within(dialog).getAllByRole('button', { name: t('cancel') }).at(-1)).toHaveFocus();

    fireEvent.click(within(dialog).getByRole('button', { name: t('case_analysis_remove_confirm') }));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(caseAnalysesApi.remove).toHaveBeenCalledWith(7, SERVICES.evaluation.id);
    expect(screen.queryByRole('tab', { name: /^Evaluación del caso/ })).toBeNull();
    expect(tab('Texto del caso')).toHaveAttribute('aria-selected', 'true');
    expect(onAnalysisRemoved).toHaveBeenCalledWith({ serviceId: SERVICES.evaluation.id, title: 'Evaluación del caso' });
    // The service can be added again.
    expect(await screen.findByRole('button', { name: t('case_analysis_add_action') })).toBeVisible();
  });

  it('warns that a generation in flight will be discarded, and keeps the dialog open when it fails', async () => {
    const { caseAnalysesApi, onAnalysisRemoved } = renderTabs({
      analyses: [analysis(SERVICES.topicListing, { status: 'processing', stale: true })]
    });
    caseAnalysesApi.remove.mockRejectedValueOnce(refusal(500));
    await waitForTabs(3);

    fireEvent.click(tab('Temas del caso'));
    fireEvent.click(await screen.findByRole('button', { name: t('case_analysis_remove_action') }));
    const dialog = screen.getByRole('dialog', { name: t('case_analysis_remove_title', { title: 'Temas del caso' }) });
    expect(dialog).toHaveTextContent(t('case_analysis_remove_in_flight'));
    const panelRemove = within(visiblePanel()[0]).getByRole('button', { name: t('case_analysis_remove_action') });
    expect(panelRemove).toBeDisabled();

    fireEvent.click(within(dialog).getByRole('button', { name: t('case_analysis_remove_confirm') }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(t('case_analysis_remove_failed'));
    expect(tab('Temas del caso')).toBeInTheDocument();
    expect(onAnalysisRemoved).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getAllByRole('button', { name: t('cancel') }).at(-1));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(panelRemove).toBeEnabled();
  });

  it('is not offered to a teacher who did not create the case', async () => {
    renderTabs({ isCreator: false, analyses: [analysis(SERVICES.mock)] });
    await waitForTabs(3);

    fireEvent.click(tab('Análisis de prueba'));
    await screen.findByText(t('case_analysis_mock_note'));
    expect(screen.queryByRole('button', { name: t('case_analysis_remove_action') })).toBeNull();
  });
});
