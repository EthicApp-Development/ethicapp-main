import { StrictMode } from 'react';
import { act, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TAKEOUT_POLL_INTERVAL_MS } from '@ethicapp/teacher-helpers/takeout.js';
import TakeoutExportSection from '../TakeoutExportSection.jsx';
import { createTakeoutApi } from '../takeoutApi.js';
import { answers, createFakeClient, deferred, refusal, renderSection } from './takeoutTestSupport.jsx';

const REQUESTED_AT = '2026-12-30T10:00:00Z';

function renderExport(handlers) {
  const fake = createFakeClient(handlers);
  const view = renderSection(<TakeoutExportSection api={createTakeoutApi(fake.client)} />);
  return { ...fake, ...view };
}

const region = () => screen.getByRole('region', { name: 'takeout_title' });
const status = () => within(region()).getByRole('status');
const button = (name) => within(region()).queryByRole('button', { name, exact: true });
const downloadLink = () => within(region()).queryByRole('link', { name: 'takeout_download' });

async function poll() {
  await act(() => vi.advanceTimersByTimeAsync(TAKEOUT_POLL_INTERVAL_MS));
}

describe('TakeoutExportSection', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date('2026-12-30T12:00:00Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('shows the notice and the loading status, then offers the first request', async () => {
    const latest = deferred();
    renderExport({ 'GET /takeout': () => latest.promise });

    for (const key of ['takeout_notice_contents', 'takeout_notice_participants', 'takeout_notice_responsibility', 'takeout_notice_retention']) {
      expect(within(region()).getByText(key)).toBeInTheDocument();
    }
    expect(status()).toHaveTextContent('takeout_loading');
    expect(button('takeout_request')).not.toBeInTheDocument();

    await act(async () => latest.resolve({ request: null }));
    expect(status()).not.toHaveTextContent('takeout_loading');
    expect(button('takeout_request')).toBeEnabled();
    expect(downloadLink()).not.toBeInTheDocument();
  });

  it('offers to try again when the first read fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { callsTo } = renderExport({ 'GET /takeout': answers(refusal(500), { request: null }) });

    expect(await within(region()).findByText('takeout_load_error')).toBeInTheDocument();
    expect(button('takeout_request')).not.toBeInTheDocument();
    fireEvent.click(button('takeout_reload'));

    expect(await within(region()).findByRole('button', { name: 'takeout_request' })).toBeEnabled();
    expect(button('takeout_reload')).not.toBeInTheDocument();
    expect(callsTo('GET', '/takeout')).toHaveLength(2);
  });

  it('requests a package, shows it in preparation and polls until it is ready', async () => {
    const { callsTo } = renderExport({
      'GET /takeout': answers(
        { request: null },
        { request: { id: 7, status: 'processing', requestedAt: REQUESTED_AT } },
        { request: { id: 7, status: 'ready', requestedAt: REQUESTED_AT, expiresAt: '2027-01-06T12:00:00Z', sizeBytes: 12_300_000 } }
      ),
      'POST /takeout': () => ({ created: true, request: { id: 7, status: 'requested', requestedAt: REQUESTED_AT } })
    });

    fireEvent.click(await within(region()).findByRole('button', { name: 'takeout_request' }));

    expect(await within(status()).findByText(/takeout_in_progress/)).toBeInTheDocument();
    expect(status()).toHaveTextContent('takeout_requested_on');
    expect(status()).toHaveTextContent('30 de diciembre de 2026');
    expect(button('takeout_request')).not.toBeInTheDocument();
    expect(downloadLink()).not.toBeInTheDocument();

    await poll();
    expect(callsTo('GET', '/takeout')).toHaveLength(2);
    expect(status()).toHaveTextContent('takeout_in_progress');

    await poll();
    expect(status()).toHaveTextContent('takeout_ready');
    expect(status()).toHaveTextContent('takeout_available_until');
    expect(status()).toHaveTextContent('6 de enero de 2027');
    expect(status()).toHaveTextContent('takeout_size 12,3 MB');
    expect(downloadLink()).toHaveAttribute('href', '/takeout/7/download');
    expect(downloadLink()).toHaveAttribute('download');
    expect(button('takeout_request')).not.toBeInTheDocument();

    await poll();
    expect(callsTo('GET', '/takeout')).toHaveLength(3);
  });

  it('keeps the request shown when a poll fails, and polls again', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const inProgress = { request: { id: 3, status: 'requested', requestedAt: REQUESTED_AT } };
    const { callsTo } = renderExport({
      'GET /takeout': answers(inProgress, refusal(502), { request: { id: 3, status: 'failed', errorCode: 'REQUEST_TIMED_OUT' } })
    });
    expect(await within(status()).findByText(/takeout_in_progress/)).toBeInTheDocument();

    await poll();
    expect(status()).toHaveTextContent('takeout_in_progress');
    expect(within(region()).queryByText('takeout_load_error')).not.toBeInTheDocument();

    await poll();
    expect(status()).toHaveTextContent('takeout_failed takeout_error_timed_out');
    expect(callsTo('GET', '/takeout')).toHaveLength(3);
  });

  it('stops offering the download once a ready package expires while the page is open', async () => {
    renderExport({
      'GET /takeout': () => ({ request: { id: 5, status: 'ready', expiresAt: '2026-12-30T12:01:00Z', sizeBytes: 22 } })
    });
    expect(await within(region()).findByRole('link', { name: 'takeout_download' })).toBeInTheDocument();
    expect(status()).toHaveTextContent('takeout_size 22 bytes');

    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(status()).toHaveTextContent('takeout_expired');
    expect(downloadLink()).not.toBeInTheDocument();
    expect(button('takeout_request_new')).toBeEnabled();
  });

  it.each([
    ['PACKAGE_BUILD_FAILED', 'takeout_error_build_failed'],
    ['REQUEST_TIMED_OUT', 'takeout_error_timed_out'],
    ['FS_ENOSPC', 'takeout_error_storage'],
    [null, 'takeout_error_unknown']
  ])('explains a failed package (%s) and offers to request again', async (errorCode, key) => {
    renderExport({ 'GET /takeout': () => ({ request: { id: 2, status: 'failed', errorCode } }) });

    expect(await within(region()).findByRole('button', { name: 'takeout_retry' })).toBeEnabled();
    expect(status()).toHaveTextContent(`takeout_failed ${key}`);
  });

  it('offers a new package once the previous one expired', async () => {
    renderExport({ 'GET /takeout': () => ({ request: { id: 2, status: 'expired' } }) });

    expect(await within(region()).findByRole('button', { name: 'takeout_request_new' })).toBeEnabled();
    expect(status()).toHaveTextContent('takeout_expired');
  });

  it('shows the package already being built when the request finds one', async () => {
    renderExport({
      'GET /takeout': answers({ request: null }, { request: { id: 9, status: 'processing' } }),
      'POST /takeout': () => ({ created: false, request: { id: 9, status: 'processing' } })
    });
    fireEvent.click(await within(region()).findByRole('button', { name: 'takeout_request' }));

    expect(await within(status()).findByText(/takeout_in_progress/)).toBeInTheDocument();
    expect(status()).not.toHaveTextContent('takeout_requested_on');
  });

  it('disables the request button while the request is sent', async () => {
    const sent = deferred();
    renderExport({
      'GET /takeout': () => ({ request: null }),
      'POST /takeout': () => sent.promise
    });
    fireEvent.click(await within(region()).findByRole('button', { name: 'takeout_request' }));
    expect(button('takeout_request')).toBeDisabled();

    await act(async () => sent.resolve({ created: true, request: { id: 1, status: 'requested' } }));
    expect(status()).toHaveTextContent('takeout_in_progress');
  });

  it('says an administrator viewing the account cannot request a package', async () => {
    renderExport({
      'GET /takeout': () => ({ request: null }),
      'POST /takeout': answers(refusal(403, { status: 'err', code: 'IMPERSONATION_NOT_ALLOWED' }))
    });
    fireEvent.click(await within(region()).findByRole('button', { name: 'takeout_request' }));

    const notice = await within(status()).findByText('takeout_impersonation_not_allowed');
    expect(notice).toHaveClass('alert-warning');
    expect(button('takeout_request')).toBeEnabled();
  });

  it('says when the request fails, and clears the notice on the next one', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    renderExport({
      'GET /takeout': () => ({ request: null }),
      'POST /takeout': answers(refusal(500), { created: true, request: { id: 1, status: 'requested' } })
    });
    fireEvent.click(await within(region()).findByRole('button', { name: 'takeout_request' }));

    const notice = await within(status()).findByText('takeout_request_error');
    expect(notice).toHaveClass('alert-danger');

    fireEvent.click(button('takeout_request'));
    expect(await within(status()).findByText(/takeout_in_progress/)).toBeInTheDocument();
    expect(within(status()).queryByText('takeout_request_error')).not.toBeInTheDocument();
  });

  it('sends one first read and keeps one poll under StrictMode, which starts the section twice', async () => {
    const fake = createFakeClient({ 'GET /takeout': () => ({ request: { id: 3, status: 'processing' } }) });
    renderSection(<StrictMode><TakeoutExportSection api={createTakeoutApi(fake.client)} /></StrictMode>);
    expect(await within(status()).findByText(/takeout_in_progress/)).toBeInTheDocument();
    // The first read, sent once although the section starts twice.
    expect(fake.callsTo('GET', '/takeout')).toHaveLength(1);

    await poll();
    expect(fake.callsTo('GET', '/takeout')).toHaveLength(2);
    await poll();
    expect(fake.callsTo('GET', '/takeout')).toHaveLength(3);
  });

  it('polls nothing once the section is gone', async () => {
    const { callsTo, unmount } = renderExport({
      'GET /takeout': () => ({ request: { id: 3, status: 'requested' } })
    });
    expect(await within(status()).findByText(/takeout_in_progress/)).toBeInTheDocument();
    const reads = callsTo('GET', '/takeout').length;

    unmount();
    await act(() => vi.advanceTimersByTimeAsync(TAKEOUT_POLL_INTERVAL_MS * 3));
    expect(callsTo('GET', '/takeout')).toHaveLength(reads);
  });
});
