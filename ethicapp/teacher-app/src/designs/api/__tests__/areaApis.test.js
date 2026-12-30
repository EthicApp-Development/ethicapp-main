// @vitest-environment node
// The other endpoints the designs area reads (#1552): design analyses, the
// AI services catalog, cases, tags and activities.
import { describe, expect, it } from 'vitest';
import { createActivitiesApi } from '../activitiesApi.js';
import { createCasesApi } from '../casesApi.js';
import { createDesignAnalysesApi } from '../designAnalysesApi.js';
import { DESIGN_REFUSAL_CODES, designRefusalOf } from '../designRefusals.js';
import { createExternalServicesApi } from '../externalServicesApi.js';
import { createTagsApi } from '../tagsApi.js';
import { fakeServer, rejectionOf } from './apiTestSupport.js';

describe('createDesignAnalysesApi', () => {
  it('lists, reads, saves and generates analyses', async () => {
    const analysis = { serviceId: 'claims', status: 'ready' };
    const server = fakeServer(
      [200, { status: 'ok', result: [analysis] }],
      [200, { status: 'ok', result: { analysis, units: [] } }],
      [200, { status: 'ok', result: { ...analysis, document: { a: 1 } } }],
      [202, { status: 'ok', result: { ...analysis, status: 'processing' } }]
    );
    const api = createDesignAnalysesApi(server.client);

    await expect(api.list(9)).resolves.toEqual([analysis]);
    await expect(api.get(9, 'case-analyst/claims')).resolves.toEqual({ analysis, units: [] });
    await expect(api.save(9, 'claims', { a: 1 })).resolves.toMatchObject({ document: { a: 1 } });
    await expect(api.generate(9, 'claims')).resolves.toMatchObject({ status: 'processing' });
    expect(server.requests()).toEqual([
      { method: 'GET', url: '/designs/9/analyses', body: undefined },
      { method: 'GET', url: '/designs/9/analyses/case-analyst%2Fclaims', body: undefined },
      { method: 'PUT', url: '/designs/9/analyses/claims', body: { document: { a: 1 } } },
      { method: 'POST', url: '/designs/9/analyses/claims/generate', body: undefined }
    ]);
  });

  it('gives null for an analysis the teacher may not read', async () => {
    const server = fakeServer([404, { status: 'err', code: 'DESIGN_ANALYSIS_SERVICE_NOT_FOUND' }]);

    await expect(createDesignAnalysesApi(server.client).get(9, 'claims')).resolves.toBeNull();
  });

  it.each([
    [409, 'DESIGN_ANALYSIS_PROCESSING'],
    [409, 'DESIGN_ANALYSIS_NOT_APPLICABLE'],
    [409, 'DESIGN_CHANGED'],
    [503, 'DESIGN_ANALYSIS_SERVICE_DISABLED']
  ])('rejects a generation refused with %i %s', async (status, code) => {
    const server = fakeServer([status, { status: 'err', message: 'Refused.', code }]);

    const error = await rejectionOf(createDesignAnalysesApi(server.client).generate(9, 'claims'));

    expect(designRefusalOf(error)).toMatchObject({ code, status });
  });

  it('reads the errors of a review the service refuses', async () => {
    const server = fakeServer([400, {
      status: 'err', message: 'The analysis document is invalid.', code: 'DESIGN_ANALYSIS_DOCUMENT_INVALID',
      details: [{ path: '/units/0' }]
    }]);

    const error = await rejectionOf(createDesignAnalysesApi(server.client).save(9, 'claims', {}));

    expect(designRefusalOf(error)).toMatchObject({
      code: DESIGN_REFUSAL_CODES.DESIGN_ANALYSIS_DOCUMENT_INVALID, errors: [{ path: '/units/0' }]
    });
  });
});

describe('createExternalServicesApi', () => {
  it('reads the catalog by scope in the page\'s language, one scope parameter each', async () => {
    const server = fakeServer(
      [200, { status: 'ok', result: [{ id: 'polyadic' }] }],
      [200, { status: 'ok', result: [] }]
    );
    const api = createExternalServicesApi(server.client);

    await expect(api.catalog({ scopes: ['chat', 'response'], locale: 'es_CL' })).resolves.toEqual([{ id: 'polyadic' }]);
    await expect(api.catalog()).resolves.toEqual([]);
    expect(server.requests().map((request) => request.url)).toEqual([
      '/external-services?scope=chat&scope=response&locale=es_CL',
      '/external-services'
    ]);
  });

  it('refuses a scope the server does not know', async () => {
    const server = fakeServer();

    await expect(createExternalServicesApi(server.client).catalog({ scopes: ['phase'] })).rejects.toThrow(TypeError);
    expect(server.fetch).not.toHaveBeenCalled();
  });

  it('reads the registered ids and a service\'s instance configuration', async () => {
    const configuration = { serviceId: 'polyadic', available: true, fields: [] };
    const server = fakeServer(
      [200, { status: 'ok', result: ['polyadic', 'mock'] }],
      [200, { status: 'ok', result: configuration }]
    );
    const api = createExternalServicesApi(server.client);

    await expect(api.registeredIds()).resolves.toEqual(['polyadic', 'mock']);
    await expect(api.instanceConfiguration('polyadic', { locale: 'en_US' })).resolves.toEqual(configuration);
    expect(server.requests().map((request) => request.url)).toEqual([
      '/external-services/registered-ids',
      '/external-services/polyadic/instance-configuration?locale=en_US'
    ]);
  });
});

describe('createCasesApi', () => {
  it('searches cases from two characters on', async () => {
    const server = fakeServer([200, { status: 'ok', result: [{ id: 4 }] }]);
    const api = createCasesApi(server.client);

    await expect(api.search(' a ')).resolves.toEqual([]);
    await expect(api.search(' ana ')).resolves.toEqual([{ id: 4 }]);
    expect(server.requests().map((request) => request.url)).toEqual(['/cases/search?q=ana']);
  });

  it('reads a case and saves only the sharing fields given', async () => {
    const server = fakeServer(
      [200, { status: 'ok', result: { id: 4, title: 'Caso' } }],
      [200, { status: 'ok', result: { id: 4, visibility: 'public', affectedDesignIds: [] } }]
    );
    const api = createCasesApi(server.client);

    await expect(api.byId(4)).resolves.toEqual({ id: 4, title: 'Caso' });
    await expect(api.updateSharing(4, { visibility: 'public', licenseCode: 'CC-BY-4.0', other: 'x' }))
      .resolves.toMatchObject({ visibility: 'public' });
    expect(server.requests()).toEqual([
      { method: 'GET', url: '/cases/4', body: undefined },
      { method: 'PATCH', url: '/cases/4/sharing', body: { visibility: 'public', licenseCode: 'CC-BY-4.0' } }
    ]);
  });

  it('lists the teacher\'s archived cases', async () => {
    const server = fakeServer([200, { status: 'ok', result: [{ id: 5, caseUuid: 'c-5' }] }]);
    const api = createCasesApi(server.client);

    await expect(api.archived()).resolves.toEqual([{ id: 5, caseUuid: 'c-5' }]);
    expect(server.requests()).toEqual([{ method: 'GET', url: '/cases?scope=archived', body: undefined }]);
  });
});

describe('createTagsApi', () => {
  it('searches design tags in the page\'s language', async () => {
    const tags = [{ id: 2, code: 'privacy', label: 'Privacidad' }];
    const server = fakeServer([200, { status: 'ok', result: tags }]);
    const api = createTagsApi(server.client);

    await expect(api.search('p')).resolves.toEqual([]);
    await expect(api.search('priv', { locale: 'es_CL' })).resolves.toEqual(tags);
    expect(server.requests().map((request) => request.url)).toEqual(['/tags/search?q=priv&scope=design&locale=es_CL']);
  });
});

describe('createActivitiesApi', () => {
  it('lists the teacher\'s activities', async () => {
    const activities = [{ id: 3, designId: 9, time: '2026-12-01T10:00:00Z' }];
    const server = fakeServer(
      [200, { status: 'ok', activities }],
      [200, { status: 'ok' }]
    );
    const api = createActivitiesApi(server.client);

    await expect(api.list()).resolves.toEqual(activities);
    await expect(api.list()).rejects.toThrow('Unexpected answer from /activities.');
  });
});
