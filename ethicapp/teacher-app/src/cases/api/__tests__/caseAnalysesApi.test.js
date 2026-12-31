// @vitest-environment node
// The case analyses client (#1602): the requests the AngularJS
// CaseAnalysesService sends, with the same bodies, and the refusals it
// resolves instead of rejecting.
import { describe, expect, it } from 'vitest';
import { ApiError } from '../../../api/apiError.js';
import { fakeServer, rejectionOf } from '../../../designs/api/__tests__/apiTestSupport.js';
import { CASE_ANALYSIS_GENERATE_OUTCOMES, createCaseAnalysesApi } from '../caseAnalysesApi.js';

const ok = (result, status = 200) => [status, { status: 'ok', result }];
const ANALYSIS = { serviceId: 'case-evaluation', status: 'ready', usable: true };

describe('list', () => {
  it('reads the case\'s analyses', async () => {
    const server = fakeServer(ok([ANALYSIS]));

    await expect(createCaseAnalysesApi(server.client).list(7)).resolves.toEqual([ANALYSIS]);
    expect(server.requests()).toEqual([{ method: 'GET', url: '/cases/7/analyses', body: undefined }]);
  });

  it.each([403, 404])('resolves no analyses when the teacher may not read them (%i)', async (status) => {
    const server = fakeServer([status, { status: 'err', message: 'Case not found.' }]);

    await expect(createCaseAnalysesApi(server.client).list(7)).resolves.toEqual([]);
  });

  it('rejects any other failure with the client\'s ApiError', async () => {
    const server = fakeServer([500, { status: 'err', message: 'Failed to load the case analyses.' }]);

    const error = await rejectionOf(createCaseAnalysesApi(server.client).list(7));

    expect(error).toBeInstanceOf(ApiError);
    expect(error.status).toBe(500);
  });

  it('rejects an answer it does not expect', async () => {
    const server = fakeServer([200, { status: 'ok' }]);

    const error = await rejectionOf(createCaseAnalysesApi(server.client).list(7));

    expect(error).not.toBeInstanceOf(ApiError);
    expect(error.message).toBe('Unexpected answer from /cases/7/analyses.');
  });
});

describe('add, get, save and remove', () => {
  it('sends the AngularJS requests and bodies', async () => {
    const reserved = { ...ANALYSIS, status: 'processing' };
    const server = fakeServer(
      ok([ANALYSIS, reserved]),
      ok({ ...ANALYSIS, document: { facts: [] } }),
      ok({ ...ANALYSIS, document: { facts: [{ id: 'F1' }] } }),
      [204, undefined]
    );
    const api = createCaseAnalysesApi(server.client);

    await expect(api.add(7, ['case-topic-listing'])).resolves.toEqual([ANALYSIS, reserved]);
    await expect(api.get(7, 'case-evaluation')).resolves.toMatchObject({ document: { facts: [] } });
    await expect(api.save(7, 'case-evaluation', { facts: [{ id: 'F1' }] })).resolves.toMatchObject({ serviceId: 'case-evaluation' });
    await expect(api.remove(7, 'case-evaluation')).resolves.toBeUndefined();
    expect(server.requests()).toEqual([
      { method: 'POST', url: '/cases/7/analyses', body: { serviceIds: ['case-topic-listing'] } },
      { method: 'GET', url: '/cases/7/analyses/case-evaluation', body: undefined },
      { method: 'PUT', url: '/cases/7/analyses/case-evaluation', body: { document: { facts: [{ id: 'F1' }] } } },
      { method: 'DELETE', url: '/cases/7/analyses/case-evaluation', body: undefined }
    ]);
  });

  it('rejects an add the server refuses with its code', async () => {
    const server = fakeServer([400, { status: 'err', code: 'CASE_ANALYSIS_SERVICE_INVALID', message: 'Invalid.' }]);

    const error = await rejectionOf(createCaseAnalysesApi(server.client).add(7, ['gone']));

    expect(error).toMatchObject({ status: 400, code: 'CASE_ANALYSIS_SERVICE_INVALID' });
  });

  it('resolves the removal of an analysis removed already', async () => {
    const server = fakeServer([404, { status: 'err', code: 'CASE_ANALYSIS_NOT_FOUND', message: 'Not found.' }]);

    await expect(createCaseAnalysesApi(server.client).remove(7, 'case-evaluation')).resolves.toBeUndefined();
  });

  it('rejects the removal from a case the teacher does not own', async () => {
    const server = fakeServer([404, { status: 'err', message: 'Case not found.', code: 'CASE_NOT_FOUND' }]);

    const error = await rejectionOf(createCaseAnalysesApi(server.client).remove(7, 'case-evaluation'));

    expect(error).toMatchObject({ status: 404, code: 'CASE_NOT_FOUND' });
  });

  it('rejects an edit the service refuses, with its details', async () => {
    const server = fakeServer([400, { status: 'err', code: 'CASE_ANALYSIS_DOCUMENT_INVALID', details: [{ path: '/facts' }] }]);

    const error = await rejectionOf(createCaseAnalysesApi(server.client).save(7, 'case-evaluation', {}));

    expect(error.status).toBe(400);
    expect(error.body.details).toEqual([{ path: '/facts' }]);
  });

  it('encodes the service id and refuses one that is none', async () => {
    const server = fakeServer(ok(ANALYSIS));
    const api = createCaseAnalysesApi(server.client);

    await api.get(7, 'a/b');
    await expect(api.get(7, '')).rejects.toThrow(TypeError);
    expect(server.requests().map((request) => request.url)).toEqual(['/cases/7/analyses/a%2Fb']);
  });
});

describe('generate', () => {
  it('resolves the reserved analysis of an accepted request', async () => {
    const reserved = { ...ANALYSIS, status: 'processing' };
    const server = fakeServer(ok(reserved, 202));

    await expect(createCaseAnalysesApi(server.client).generate(7, 'case-evaluation'))
      .resolves.toEqual({ outcome: CASE_ANALYSIS_GENERATE_OUTCOMES.ACCEPTED, analysis: reserved });
    expect(server.requests()).toEqual([{ method: 'POST', url: '/cases/7/analyses/case-evaluation/generate', body: undefined }]);
  });

  it('resolves "busy" while a generation is in flight', async () => {
    const server = fakeServer([409, { status: 'err', code: 'CASE_ANALYSIS_PROCESSING' }]);

    await expect(createCaseAnalysesApi(server.client).generate(7, 'case-evaluation'))
      .resolves.toEqual({ outcome: 'busy', analysis: null });
  });

  it('resolves "disabled" when the service is not usable', async () => {
    const server = fakeServer([503, { status: 'err', code: 'CASE_ANALYSIS_SERVICE_DISABLED' }]);

    await expect(createCaseAnalysesApi(server.client).generate(7, 'case-evaluation'))
      .resolves.toEqual({ outcome: 'disabled', analysis: null });
  });

  it('rejects an outage of the edge, which is not a disabled service', async () => {
    const server = fakeServer([503, { status: 'unavailable' }]);

    const error = await rejectionOf(createCaseAnalysesApi(server.client).generate(7, 'case-evaluation'));

    expect(error).toBeInstanceOf(ApiError);
    expect(error.kind).toBe('unavailable');
  });

  it('rejects an accepted answer it does not expect', async () => {
    const server = fakeServer([202, { status: 'ok', result: [] }]);

    const error = await rejectionOf(createCaseAnalysesApi(server.client).generate(7, 'case-evaluation'));

    expect(error.message).toBe('Unexpected answer from /cases/7/analyses/case-evaluation/generate.');
  });
});
