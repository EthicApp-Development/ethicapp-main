// The polling rules of the case view's analysis tabs (#1605), as the
// AngularJS `case-view-tabs` follows the list (helpers/case-analyses.js):
// every 5 s while a generation is in flight, one request at a time, and a
// local change wins over an older list response.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createCaseAnalysesPoller, NO_CASE_ANALYSES } from '../caseAnalysesPoller.js';
import { analysis, deferred, fakeCaseAnalysesApi, quietLogger, SERVICES, summaryOf } from './analysesTestSupport.jsx';

function pollerOver(api) {
  return createCaseAnalysesPoller({ caseId: 7, caseAnalysesApi: api, logger: quietLogger });
}

const ids = (poller) => poller.getState().analyses.map((entry) => entry.serviceId);
const statuses = (poller) => poller.getState().analyses.map((entry) => entry.status);

describe('the case analyses poller', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('reads the list when it starts, and polls no more when nothing is being generated', async () => {
    const api = fakeCaseAnalysesApi([analysis(SERVICES.evaluation)]);
    const poller = pollerOver(api);
    expect(poller.getState()).toBe(NO_CASE_ANALYSES);

    await poller.start();

    expect(api.list).toHaveBeenCalledWith(7);
    expect(poller.getState()).toMatchObject({ loaded: true, failed: false });
    expect(ids(poller)).toEqual([SERVICES.evaluation.id]);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(api.list).toHaveBeenCalledTimes(1);
  });

  it('polls every 5 s while a generation is in flight, until it finishes', async () => {
    const api = fakeCaseAnalysesApi([analysis(SERVICES.topicListing, { status: 'processing' })]);
    const poller = pollerOver(api);
    const listener = vi.fn();
    poller.subscribe(listener);

    await poller.start();
    await vi.advanceTimersByTimeAsync(4_999);
    expect(api.list).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(api.list).toHaveBeenCalledTimes(2);
    expect(statuses(poller)).toEqual(['processing']);

    api.finish(SERVICES.topicListing);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(api.list).toHaveBeenCalledTimes(3);
    expect(statuses(poller)).toEqual(['ready']);
    expect(listener).toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(20_000);
    expect(api.list).toHaveBeenCalledTimes(3);
  });

  it('does not poll a stale generation', async () => {
    const api = fakeCaseAnalysesApi([analysis(SERVICES.topicListing, { status: 'processing', stale: true })]);
    const poller = pollerOver(api);

    await poller.start();
    await vi.advanceTimersByTimeAsync(20_000);

    expect(api.list).toHaveBeenCalledTimes(1);
  });

  it('sends one list request at a time, and one more after it for refreshes asked meanwhile', async () => {
    const api = fakeCaseAnalysesApi([analysis(SERVICES.evaluation)]);
    const pending = deferred();
    api.list.mockImplementationOnce(() => pending.promise);
    const poller = pollerOver(api);

    const started = poller.start();
    poller.refresh();
    poller.refresh();
    expect(api.list).toHaveBeenCalledTimes(1);

    pending.resolve([]);
    await started;

    expect(api.list).toHaveBeenCalledTimes(2);
    expect(ids(poller)).toEqual([SERVICES.evaluation.id]);
  });

  it('keeps a local change over a list response requested before it, and reads the list again', async () => {
    const api = fakeCaseAnalysesApi([analysis(SERVICES.evaluation)]);
    const old = deferred();
    api.list.mockImplementationOnce(() => old.promise);
    const poller = pollerOver(api);

    const started = poller.start();
    // "Add analysis" answers while the first list request is in flight.
    const added = await api.add(7, [SERVICES.topicListing.id]);
    poller.replace(added);
    expect(ids(poller)).toEqual([SERVICES.evaluation.id, SERVICES.topicListing.id]);

    old.resolve([summaryOf(analysis(SERVICES.evaluation))]);
    await started;

    expect(api.list).toHaveBeenCalledTimes(2);
    expect(ids(poller)).toEqual([SERVICES.evaluation.id, SERVICES.topicListing.id]);
    expect(statuses(poller)).toEqual(['ready', 'requested']);
    // The new analysis is being generated: the poller follows it.
    api.finish(SERVICES.topicListing);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(statuses(poller)).toEqual(['ready', 'ready']);
  });

  it('does not bring back an analysis removed while an older list was on its way', async () => {
    const api = fakeCaseAnalysesApi([analysis(SERVICES.evaluation), analysis(SERVICES.mock)]);
    const poller = pollerOver(api);
    await poller.start();
    const old = deferred();
    api.list.mockImplementationOnce(() => old.promise);

    const refreshed = poller.refresh();
    await api.remove(7, SERVICES.mock.id);
    poller.remove(SERVICES.mock.id);
    old.resolve([summaryOf(analysis(SERVICES.evaluation)), summaryOf(analysis(SERVICES.mock))]);
    await refreshed;

    expect(ids(poller)).toEqual([SERVICES.evaluation.id]);
  });

  it('says when the list fails, keeps what it showed, and reads it again on refresh', async () => {
    const api = fakeCaseAnalysesApi([analysis(SERVICES.evaluation)]);
    const poller = pollerOver(api);
    await poller.start();
    api.list.mockRejectedValueOnce(new Error('offline'));

    await poller.refresh();
    expect(poller.getState()).toMatchObject({ loaded: true, failed: true });
    expect(ids(poller)).toEqual([SERVICES.evaluation.id]);

    await poller.refresh();
    expect(poller.getState().failed).toBe(false);
  });

  it('merges an accepted generation into the list and follows it; asks the list again otherwise', async () => {
    const api = fakeCaseAnalysesApi([analysis(SERVICES.evaluation)]);
    const poller = pollerOver(api);
    await poller.start();

    await expect(poller.generate(SERVICES.evaluation.id)).resolves.toBe('accepted');
    expect(api.generate).toHaveBeenCalledWith(7, SERVICES.evaluation.id);
    expect(poller.getState().analyses[0]).toMatchObject({ status: 'requested', usable: true });
    expect(poller.getState().analyses[0].ui.component).toBe('case-evaluation');
    expect(api.list).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(api.list).toHaveBeenCalledTimes(2);

    api.generate.mockResolvedValueOnce({ outcome: 'busy', analysis: null });
    await expect(poller.generate(SERVICES.evaluation.id)).resolves.toBe('busy');
    expect(api.list).toHaveBeenCalledTimes(3);
  });

  it('drops answers and stops polling once stopped', async () => {
    const api = fakeCaseAnalysesApi([analysis(SERVICES.topicListing, { status: 'processing' })]);
    const poller = pollerOver(api);
    await poller.start();
    const late = deferred();
    api.list.mockImplementationOnce(() => late.promise);
    const refreshed = poller.refresh();

    poller.stop();
    late.resolve([]);
    await refreshed;
    await vi.advanceTimersByTimeAsync(20_000);

    expect(ids(poller)).toEqual([SERVICES.topicListing.id]);
    expect(api.list).toHaveBeenCalledTimes(2);
  });
});
