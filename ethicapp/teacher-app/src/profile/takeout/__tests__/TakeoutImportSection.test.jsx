import { StrictMode } from 'react';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TAKEOUT_POLL_INTERVAL_MS } from '../takeoutRequest.js';
import TakeoutImportSection from '../TakeoutImportSection.jsx';
import {
  answers,
  createFakeClient,
  deferred,
  expiredError,
  networkError,
  refusal,
  renderSection,
  servicesOver
} from './takeoutTestSupport.jsx';

const LIMIT = 104_857_600;

function renderImport(handlers, options) {
  const fake = createFakeClient(handlers);
  const view = renderSection(<TakeoutImportSection services={servicesOver(fake.client)} />, options);
  return { ...fake, ...view };
}

const latest = (item, maxBytes = LIMIT) => ({ import: item, maxBytes });
const region = (name = 'takeout_import_title') => screen.getByRole('region', { name });
const status = () => within(region()).getByRole('status');
const button = (name) => within(region()).queryByRole('button', { name, exact: true });
// The notice of a refused upload, whose message takes the size values.
const notice = (key) => within(region()).findByText((text, element) =>
  element?.getAttribute('role') === 'alert' && text.startsWith(key));
const startButton = () => button('takeout_import_start');
const fileInput = () => region().querySelector('input[type="file"]');
const zip = (name = 'takeout.zip', size = 2048) => new File([new Uint8Array(size)], name, { type: 'application/zip' });

async function choose(file) {
  const user = userEvent.setup({ applyAccept: false, advanceTimers: vi.advanceTimersByTime });
  await user.upload(fileInput(), file);
}

async function loaded() {
  expect(await within(region()).findByRole('button', { name: 'takeout_import_choose_file' })).toBeInTheDocument();
}

async function poll() {
  await act(() => vi.advanceTimersByTimeAsync(TAKEOUT_POLL_INTERVAL_MS));
}

const COMPLETED_SUMMARY = {
  outcomeCounts: {
    cases: { imported: 1, 'already-present': 1 },
    designs: { imported: 1, 'imported-as-copy': 1, failed: 1 },
    activities: { 'not-imported': 2 }
  },
  cases: [
    { uuid: 'case-1', title: 'Caso nuevo', outcome: 'imported', reasons: ['tags-dropped'], droppedTags: [{ taxonomyCode: 'tx', categoryCode: 'cat', tagCode: 'tag', reason: 'tag-unknown' }] },
    { uuid: 'case-2', title: 'Caso repetido', outcome: 'already-present', reasons: [] }
  ],
  designs: [
    { uuid: 'design-1', title: 'Diseño activo', outcome: 'imported', reasons: [] },
    { uuid: 'design-2', title: 'Diseño archivado', outcome: 'imported-as-copy', reasons: ['upgrade-warnings'], upgradeWarnings: [{ code: 'w-1' }, { code: 'w-1' }], unregisteredServiceIds: ['svc-a'] },
    { uuid: 'design-3', title: '', outcome: 'failed', reasons: ['case-missing'], missingCase: { title: 'Caso perdido' } }
  ]
};

// A design with two unregistered AI services and three findings of two codes.
const SEPARATED_SUMMARY = {
  outcomeCounts: { designs: { 'imported-as-copy': 1 } },
  cases: [],
  designs: [{
    uuid: 'design-9',
    title: 'Diseño con servicios',
    outcome: 'imported-as-copy',
    reasons: ['upgrade-warnings'],
    upgradeWarnings: [{ code: 'field-defaulted' }, { code: 'empty-text' }, { code: 'field-defaulted' }],
    unregisteredServiceIds: ['mock-ai-response-review', 'mock-chat-agent']
  }]
};

// The detail line of a summary row that starts with `key`, whose text content
// is what a copy of it gives.
function detail(row, key) {
  return within(row).getAllByRole('listitem').find((item) => item.textContent.startsWith(key));
}

function completed(summary = COMPLETED_SUMMARY) {
  return { id: 11, status: 'completed', finishedAt: '2026-12-30T11:00:00Z', summary };
}

describe('TakeoutImportSection', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date('2026-12-30T12:00:00Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('shows the notice and the loading status, then the limit and the upload', async () => {
    const answer = deferred();
    renderImport({ 'GET /takeout/imports/latest': () => answer.promise });

    expect(within(region()).getByText('takeout_import_notice_contents')).toBeInTheDocument();
    expect(within(region()).getByText('takeout_import_notice_activities')).toBeInTheDocument();
    expect(status()).toHaveTextContent('takeout_import_loading');
    expect(button('takeout_import_choose_file')).not.toBeInTheDocument();

    await act(async () => answer.resolve(latest(null)));
    expect(within(region()).getByText('takeout_import_notice_limit[takeout_import_size_mib[100],]')).toBeInTheDocument();
    expect(button('takeout_import_choose_file')).toBeEnabled();
    expect(startButton()).toBeDisabled();
  });

  it('names the limit in the unit the server enforces, in both locales', async () => {
    renderImport({ 'GET /takeout/imports/latest': () => latest(null) }, { catalogs: true, locale: 'en_US' });
    expect(await within(region('Import my data')).findByText('The package must be a .zip file of at most 100 MiB.')).toBeInTheDocument();
  });

  it('names the limit in Spanish with the same unit', async () => {
    renderImport({ 'GET /takeout/imports/latest': () => latest(null, 1.5 * 2 ** 20) }, { catalogs: true, locale: 'es_CL' });
    expect(await within(region('Importar mis datos')).findByText('El paquete debe ser un archivo .zip de hasta 1,5 MiB.')).toBeInTheDocument();
  });

  it('offers to try again when the first read fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { callsTo } = renderImport({ 'GET /takeout/imports/latest': answers(refusal(500), latest(null)) });

    expect(await within(region()).findByText('takeout_import_load_error')).toBeInTheDocument();
    expect(button('takeout_import_choose_file')).not.toBeInTheDocument();
    fireEvent.click(button('takeout_import_reload'));

    await loaded();
    expect(callsTo('GET', '/takeout/imports/latest')).toHaveLength(2);
  });

  it('refuses a file that is not a zip, or larger than the limit, before the upload', async () => {
    renderImport({ 'GET /takeout/imports/latest': () => latest(null, 1000) });
    await loaded();

    await choose(new File(['notes'], 'notes.txt', { type: 'text/plain' }));
    expect(within(region()).getByRole('alert')).toHaveTextContent('takeout_import_file_not_zip');
    expect(startButton()).toBeDisabled();

    await choose(zip('big.zip', 2048));
    expect(within(region()).getByRole('alert'))
      .toHaveTextContent('takeout_import_file_too_large[takeout_import_size_bytes[1.000],takeout_import_size_kib[2]]');
    expect(startButton()).toBeDisabled();

    await choose(zip('small.ZIP', 10));
    expect(within(region()).queryByRole('alert')).not.toBeInTheDocument();
    expect(within(region()).getByText(/takeout_import_selected_file/)).toHaveTextContent('takeout_import_selected_file small.ZIP (takeout_import_size_bytes[10])');
    expect(startButton()).toBeEnabled();
  });

  it('uploads a package with its progress, follows its processing and shows the summary with its links', async () => {
    const upload = deferred();
    let progress;
    const { calls, callsTo } = renderImport({
      'GET /takeout/imports/latest': answers(
        latest(null),
        latest({ id: 11, status: 'processing', stage: 'designs', processedItems: 3, totalItems: 4, uploadedAt: '2026-12-30T10:00:00Z' }),
        latest(completed())
      ),
      'UPLOAD /takeout/imports': ({ options }) => {
        progress = options.onProgress;
        return upload.promise;
      },
      'GET /cases?scope=archived': () => ({ status: 'ok', result: [] }),
      'GET /designs': () => ({ status: 'ok', result: [{ id: 2, uuid: 'design-2', archived: true }, { id: 1, uuid: 'design-1', archived: false }] })
    });
    await loaded();
    const file = zip();
    await choose(file);
    fireEvent.click(startButton());

    expect(status()).toHaveTextContent('takeout_import_uploading[0]');
    expect(button('takeout_import_choose_file')).not.toBeInTheDocument();
    const bar = () => within(status()).getByRole('progressbar');
    expect(bar()).toHaveAttribute('aria-valuenow', '0');

    act(() => progress({ loaded: 512, total: 2048, lengthComputable: true }));
    expect(status()).toHaveTextContent('takeout_import_uploading[25]');
    expect(bar()).toHaveAttribute('aria-valuenow', '25');
    act(() => progress({ loaded: 0, total: 0, lengthComputable: false }));
    expect(status()).toHaveTextContent('takeout_import_uploading_unknown');
    expect(bar()).not.toHaveAttribute('aria-valuenow');
    act(() => progress({ loaded: 2048, total: 2048, lengthComputable: true }));
    expect(status()).toHaveTextContent('takeout_import_upload_finishing');

    const sent = calls.find((call) => call.method === 'UPLOAD');
    expect(sent.body.get('package')).toBeInstanceOf(File);
    expect(sent.body.get('package').name).toBe('takeout.zip');

    await act(async () => upload.resolve({ import: { id: 11, status: 'uploaded', uploadedAt: '2026-12-30T10:00:00Z' } }));
    expect(status()).toHaveTextContent('takeout_import_in_progress');
    expect(status()).toHaveTextContent('takeout_import_stage_waiting');
    expect(status()).toHaveTextContent('takeout_import_uploaded_on 30 de diciembre de 2026');
    expect(within(status()).getByRole('progressbar')).not.toHaveAttribute('aria-valuenow');
    expect(within(region()).queryByText(/takeout_import_selected_file/)).not.toBeInTheDocument();
    expect(button('takeout_import_choose_file')).not.toBeInTheDocument();

    await poll();
    expect(status()).toHaveTextContent('takeout_import_stage_designs · takeout_import_items_progress[3,4,75]');
    expect(within(status()).getByRole('progressbar')).toHaveAttribute('aria-valuenow', '75');

    await poll();
    expect(status()).toHaveTextContent('takeout_import_completed takeout_import_finished_on 30 de diciembre de 2026');
    const summary = within(region()).getByRole('heading', { name: 'takeout_import_summary_title' }).parentElement;
    expect(summary).toHaveTextContent('takeout_import_kind_cases: takeout_import_total_imported: 1 · takeout_import_total_already_present: 1');
    expect(summary).toHaveTextContent('takeout_import_kind_designs: takeout_import_total_imported: 1 · takeout_import_total_imported_as_copy: 1 · takeout_import_total_failed: 1');
    expect(summary).toHaveTextContent('takeout_import_activities_note');

    const row = (title) => within(summary).getByText(title).closest('li');
    expect(await within(row('Caso nuevo')).findByRole('link', { name: 'takeout_import_see_cases' })).toHaveAttribute('href', '/cases');
    expect(row('Caso nuevo')).toHaveTextContent('takeout_import_reason_tags_dropped');
    expect(row('Caso nuevo')).toHaveTextContent('takeout_import_dropped_tag tx / cat / tag (takeout_import_reason_tag_unknown)');
    expect(within(row('Caso repetido')).queryByRole('link')).not.toBeInTheDocument();
    expect(row('Caso repetido')).toHaveTextContent('takeout_import_outcome_already_present');
    expect(within(row('Diseño activo')).getByRole('link', { name: 'takeout_import_see_designs' })).toHaveAttribute('href', '/designs');
    expect(within(row('Diseño archivado')).getByRole('link', { name: 'takeout_import_see_designs' })).toHaveAttribute('href', '/designs?tab=archived');
    expect(detail(row('Diseño archivado'), 'takeout_import_unregistered_services').textContent)
      .toBe('takeout_import_unregistered_services svc-a');
    expect(detail(row('Diseño archivado'), 'takeout_import_findings').textContent).toBe('takeout_import_findings[2] (w-1)');
    const failedRow = within(summary).getByText('takeout_import_missing_case').closest('li').parentElement.closest('li');
    expect(failedRow).toHaveClass('text-danger');
    expect(failedRow).toHaveTextContent('takeout_import_untitled — takeout_import_outcome_failed');
    expect(failedRow).toHaveTextContent('takeout_import_missing_case Caso perdido');
    expect(button('takeout_import_choose_file')).toBeEnabled();

    await poll();
    expect(callsTo('GET', '/takeout/imports/latest')).toHaveLength(3);
    expect(callsTo('GET', '/designs')).toHaveLength(1);
  });

  it('links nothing while the archived items are unknown, nor when they cannot be read', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const designs = deferred();
    renderImport({
      'GET /takeout/imports/latest': () => latest(completed()),
      'GET /cases?scope=archived': answers(refusal(500)),
      'GET /designs': () => designs.promise
    });
    const summary = (await within(region()).findByRole('heading', { name: 'takeout_import_summary_title' })).parentElement;
    expect(within(summary).queryByRole('link')).not.toBeInTheDocument();

    await act(async () => designs.resolve({ status: 'ok', result: [] }));
    expect(within(summary).getAllByRole('link', { name: 'takeout_import_see_designs' })).toHaveLength(2);
    expect(within(summary).queryByRole('link', { name: 'takeout_import_see_cases' })).not.toBeInTheDocument();
  });

  it('says when a completed import brought nothing', async () => {
    renderImport({ 'GET /takeout/imports/latest': () => latest(completed({ outcomeCounts: {}, cases: [], designs: [] })) });
    expect(await within(region()).findByText('takeout_import_summary_empty')).toBeInTheDocument();
  });

  it('separates the AI service ids and the finding codes with a comma', async () => {
    renderImport({
      'GET /takeout/imports/latest': () => latest(completed(SEPARATED_SUMMARY)),
      'GET /cases?scope=archived': () => ({ status: 'ok', result: [] }),
      'GET /designs': () => ({ status: 'ok', result: [] })
    });
    const row = (await within(region()).findByText('Diseño con servicios')).closest('li');

    const services = detail(row, 'takeout_import_unregistered_services');
    expect(services.textContent).toBe('takeout_import_unregistered_services mock-ai-response-review, mock-chat-agent');
    expect(within(services).getAllByText(/^mock-/).map((code) => code.tagName)).toEqual(['CODE', 'CODE']);
    const findings = detail(row, 'takeout_import_findings');
    expect(findings.textContent).toBe('takeout_import_findings[3] (field-defaulted, empty-text)');
    expect(within(findings).getByText('field-defaulted').tagName).toBe('CODE');
  });

  it('reads the separated lists in both locales', async () => {
    const handlers = {
      'GET /takeout/imports/latest': () => latest(completed(SEPARATED_SUMMARY)),
      'GET /cases?scope=archived': () => ({ status: 'ok', result: [] }),
      'GET /designs': () => ({ status: 'ok', result: [] })
    };
    const { unmount } = renderImport(handlers, { catalogs: true, locale: 'en_US' });
    let row = (await within(region('Import my data')).findByText('Diseño con servicios')).closest('li');
    expect(detail(row, 'AI services').textContent).toBe('AI services not available here: mock-ai-response-review, mock-chat-agent');
    expect(detail(row, 'Validation').textContent).toBe('Validation findings: 3 (field-defaulted, empty-text)');
    unmount();

    renderImport(handlers, { catalogs: true, locale: 'es_CL' });
    row = (await within(region('Importar mis datos')).findByText('Diseño con servicios')).closest('li');
    expect(detail(row, 'Servicios').textContent).toBe('Servicios de IA no disponibles aquí: mock-ai-response-review, mock-chat-agent');
    expect(detail(row, 'Observaciones').textContent).toBe('Observaciones de validación: 3 (field-defaulted, empty-text)');
  });

  it('explains a failed import, with the package entry at fault', async () => {
    renderImport({
      'GET /takeout/imports/latest': () => latest({ id: 4, status: 'failed', errorCode: 'ENTRY_CHECKSUM_MISMATCH', errorEntryPath: 'designs/a.json' })
    });
    await loaded();
    expect(status()).toHaveTextContent('takeout_import_failed takeout_import_error_entry_checksum_mismatch');
    expect(status()).toHaveTextContent('takeout_import_error_entry designs/a.json');
    expect(within(region()).queryByRole('heading', { name: 'takeout_import_summary_title' })).not.toBeInTheDocument();
  });

  it('offers no upload while an import runs, as after a reload during one', async () => {
    renderImport({ 'GET /takeout/imports/latest': () => latest({ id: 4, status: 'uploaded' }) });
    expect(await within(status()).findByText(/takeout_import_in_progress/)).toBeInTheDocument();
    expect(button('takeout_import_choose_file')).not.toBeInTheDocument();
  });

  it.each([
    [
      'a package over the limit',
      refusal(413, { code: 'PACKAGE_TOO_LARGE', maxBytes: 2 ** 20 }),
      'takeout_import_error_package_too_large[takeout_import_size_mib[1],]',
      'alert-danger'
    ],
    ['a body refused by the edge', refusal(413, { status: 'err' }), 'takeout_import_upload_refused_too_large[', 'alert-danger'],
    ['an administrator viewing the account', refusal(403, { code: 'IMPERSONATION_NOT_ALLOWED' }), 'takeout_import_error_impersonation_not_allowed[', 'alert-warning'],
    ['a file of another type', refusal(400, { code: 'INVALID_FILE_TYPE' }), 'takeout_import_error_invalid_file_type[', 'alert-danger']
  ])('says why it refused %s and drops the file', async (what, error, text, tone) => {
    renderImport({
      'GET /takeout/imports/latest': () => latest(null),
      'UPLOAD /takeout/imports': answers(error)
    });
    await loaded();
    await choose(zip());
    fireEvent.click(startButton());

    const shown = await notice(text);
    expect(shown).toHaveClass(tone);
    expect(within(region()).queryByText(/takeout_import_selected_file/)).not.toBeInTheDocument();
    expect(startButton()).toBeDisabled();
  });

  it('keeps the file after an interrupted upload, so it can be sent again', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    renderImport({
      'GET /takeout/imports/latest': () => latest(null),
      'UPLOAD /takeout/imports': answers(networkError())
    });
    await loaded();
    await choose(zip());
    fireEvent.click(startButton());

    expect(await within(region()).findByText('takeout_import_upload_network_error[takeout_import_size_mib[100],takeout_import_size_kib[2]]'))
      .toHaveClass('alert-danger');
    expect(startButton()).toBeEnabled();
    expect(consoleError).toHaveBeenCalled();
  });

  it('shows the import already running when the upload finds one', async () => {
    const { callsTo } = renderImport({
      'GET /takeout/imports/latest': answers(latest(null), latest({ id: 8, status: 'processing', stage: 'cases' })),
      'UPLOAD /takeout/imports': answers(refusal(409, { code: 'IMPORT_IN_PROGRESS', import: { id: 8, status: 'processing', stage: 'validating' } }))
    });
    await loaded();
    await choose(zip());
    fireEvent.click(startButton());

    expect(await notice('takeout_import_error_import_in_progress[')).toHaveClass('alert-warning');
    expect(status()).toHaveTextContent('takeout_import_stage_validating');
    expect(button('takeout_import_choose_file')).not.toBeInTheDocument();

    await poll();
    expect(status()).toHaveTextContent('takeout_import_stage_cases');
    expect(callsTo('GET', '/takeout/imports/latest')).toHaveLength(2);
  });

  it('keeps the import shown when a poll fails, and polls again', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    renderImport({
      'GET /takeout/imports/latest': answers(
        latest({ id: 4, status: 'processing', stage: 'cases' }),
        refusal(502),
        latest({ id: 4, status: 'failed', errorCode: 'NOT_A_KNOWN_CODE' })
      )
    });
    expect(await within(status()).findByText(/takeout_import_in_progress/)).toBeInTheDocument();

    await poll();
    expect(status()).toHaveTextContent('takeout_import_stage_cases');
    expect(within(region()).queryByText('takeout_import_load_error')).not.toBeInTheDocument();

    await poll();
    expect(status()).toHaveTextContent('takeout_import_failed takeout_import_error_unknown');
  });

  it('stops polling and offers no upload once the session expired', async () => {
    const { callsTo } = renderImport({
      'GET /takeout/imports/latest': answers(latest({ id: 4, status: 'processing' }), expiredError())
    });
    expect(await within(status()).findByText(/takeout_import_in_progress/)).toBeInTheDocument();

    await poll();
    await poll();
    expect(callsTo('GET', '/takeout/imports/latest')).toHaveLength(2);
    expect(within(region()).queryByText('takeout_import_load_error')).not.toBeInTheDocument();
    expect(button('takeout_import_choose_file')).not.toBeInTheDocument();
  });

  it('adds nothing when the session expired during the upload', async () => {
    renderImport({
      'GET /takeout/imports/latest': () => latest(null),
      'UPLOAD /takeout/imports': answers(expiredError())
    });
    await loaded();
    await choose(zip());
    fireEvent.click(startButton());

    await waitFor(() => expect(status()).not.toHaveTextContent('takeout_import_uploading'));
    expect(within(region()).queryByRole('alert')).not.toBeInTheDocument();
    expect(button('takeout_import_choose_file')).not.toBeInTheDocument();
    expect(button('takeout_import_reload')).not.toBeInTheDocument();
  });

  it('sends one first read and keeps one poll under StrictMode, which starts the section twice', async () => {
    const fake = createFakeClient({ 'GET /takeout/imports/latest': () => latest({ id: 4, status: 'processing' }) });
    renderSection(<StrictMode><TakeoutImportSection services={servicesOver(fake.client)} /></StrictMode>);
    expect(await within(status()).findByText(/takeout_import_in_progress/)).toBeInTheDocument();
    expect(fake.callsTo('GET', '/takeout/imports/latest')).toHaveLength(1);

    await poll();
    expect(fake.callsTo('GET', '/takeout/imports/latest')).toHaveLength(2);
  });

  it('polls nothing once the section is gone', async () => {
    const { callsTo, unmount } = renderImport({
      'GET /takeout/imports/latest': () => latest({ id: 4, status: 'processing' })
    });
    expect(await within(status()).findByText(/takeout_import_in_progress/)).toBeInTheDocument();
    const reads = callsTo('GET', '/takeout/imports/latest').length;

    unmount();
    await act(() => vi.advanceTimersByTimeAsync(TAKEOUT_POLL_INTERVAL_MS * 3));
    expect(callsTo('GET', '/takeout/imports/latest')).toHaveLength(reads);
  });
});
