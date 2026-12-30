// @vitest-environment node
// The activities client (#1578): the requests the AngularJS
// ActivityCatalogService and ActivityReportsService send, with the same
// bodies, and the launch's error stages.
import { describe, expect, it, vi } from 'vitest';
import { API_ERROR_KINDS, ApiError } from '../../../api/apiError.js';
import { createApiClient } from '../../../api/apiClient.js';
import { fakeServer, rejectionOf } from '../../../designs/api/__tests__/apiTestSupport.js';
import {
  LAUNCH_STAGES,
  LaunchActivityError,
  activityLaunchBody,
  createActivitiesApi,
  isLaunchActivityError
} from '../activitiesApi.js';

// A design as GET /designs/:id answers it: the document under `design`.
const DESIGN = {
  id: 41,
  design: { title: '  Privacidad en apps de salud ', phases: [{ items: [{ type: 'semantic-differential' }] }] }
};
const RANKING_DESIGN = {
  id: 42,
  design: { title: 'Priorizar', phases: [{ items: [{ type: 'rankable-list' }] }] }
};
const LAUNCHED = { id: 300, sessionId: 77, name: 'Privacidad en apps de salud', status: 'initiated' };

describe('list', () => {
  it('reads GET /activities', async () => {
    const activities = [{ sessionId: 1 }, { sessionId: 2 }];
    const server = fakeServer([200, { status: 'ok', activities }]);

    await expect(createActivitiesApi(server.client).list()).resolves.toEqual(activities);
    expect(server.requests()).toEqual([{ method: 'GET', url: '/activities', body: undefined }]);
  });

  it.each([
    ['without activities', { status: 'ok' }],
    ['with another status', { status: 'err', activities: [] }],
    ['as text', 'Server error']
  ])('rejects an answer %s', async (_, body) => {
    const server = fakeServer([200, body]);

    const error = await rejectionOf(createActivitiesApi(server.client).list());

    expect(error).not.toBeInstanceOf(ApiError);
    expect(error.message).toBe('Unexpected answer from /activities.');
  });

  it('rejects a refusal with the client\'s ApiError', async () => {
    const server = fakeServer([500, { status: 'err', error: 'Error retrieving activities.' }]);

    const error = await rejectionOf(createActivitiesApi(server.client).list());

    expect(error).toBeInstanceOf(ApiError);
    expect(error.status).toBe(500);
  });
});

describe('launch', () => {
  it('creates the session, then the activity, with the AngularJS bodies', async () => {
    const server = fakeServer(
      [201, { status: 'ok', id: 77 }],
      [200, { status: 'ok', activity: LAUNCHED, servicesNotRunning: [] }]
    );

    const result = await createActivitiesApi(server.client).launch(DESIGN, 'Sección 2');

    expect(result).toEqual({ sessionId: 77, activity: LAUNCHED });
    expect(server.requests()).toEqual([
      {
        method: 'POST',
        url: '/sessions',
        body: { name: 'Privacidad en apps de salud', type: 'T', description: 'Sección 2', additionalConfig: {} }
      },
      { method: 'POST', url: '/activities', body: { sessionId: 77, designId: 41 } }
    ]);
  });

  it('sends the AI services switch only when off, and the time mode when given', async () => {
    const server = fakeServer(
      [201, { status: 'ok', id: 78 }],
      [200, { status: 'ok', activity: LAUNCHED }]
    );

    await createActivitiesApi(server.client).launch(RANKING_DESIGN, 'Grupo A', { aiServices: false, timeMode: 'hard' });

    expect(server.requests().map((request) => request.body)).toEqual([
      { name: 'Priorizar', type: 'R', description: 'Grupo A', additionalConfig: {} },
      { sessionId: 78, designId: 42, aiServices: false, timeMode: 'hard' }
    ]);
    expect(activityLaunchBody(1, 2, { aiServices: true })).toEqual({ sessionId: 1, designId: 2 });
    expect(activityLaunchBody(1, 2, { timeMode: 'none' })).toEqual({ sessionId: 1, designId: 2, timeMode: 'none' });
  });

  it('names the session request when it fails, and sends no activity request', async () => {
    const server = fakeServer([403, { status: 'err', message: 'The account cannot create activities.' }]);

    const error = await rejectionOf(createActivitiesApi(server.client).launch(DESIGN, 'Sección 2'));

    expect(isLaunchActivityError(error)).toBe(true);
    expect(error).toMatchObject({ stage: LAUNCH_STAGES.SESSION, status: 403, code: null, sessionId: null });
    expect(error.cause).toBeInstanceOf(ApiError);
    expect(error.cause.kind).toBe(API_ERROR_KINDS.FORBIDDEN);
    expect(server.requests()).toHaveLength(1);
  });

  it('carries the server\'s code of a refused session', async () => {
    const server = fakeServer([400, {
      status: 'err', message: 'The activity needs a description.', code: 'ACTIVITY_DESCRIPTION_REQUIRED'
    }]);

    const error = await rejectionOf(createActivitiesApi(server.client).launch(DESIGN, ''));

    expect(error).toMatchObject({ stage: 'session', status: 400, code: 'ACTIVITY_DESCRIPTION_REQUIRED' });
  });

  it('names the activity request when it fails, and the session left behind', async () => {
    const server = fakeServer(
      [201, { status: 'ok', id: 79 }],
      [409, { status: 'err', message: 'The design is incomplete.', code: 'DESIGN_INCOMPLETE' }]
    );

    const error = await rejectionOf(createActivitiesApi(server.client).launch(DESIGN, 'Sección 2'));

    expect(error).toBeInstanceOf(LaunchActivityError);
    expect(error).toMatchObject({ stage: LAUNCH_STAGES.ACTIVITY, status: 409, code: 'DESIGN_INCOMPLETE', sessionId: 79 });
    expect(error.message).toBe('Failed to launch the activity (activity).');
    expect(server.requests()).toHaveLength(2);
  });

  it.each([
    ['without an id', { status: 'ok' }],
    ['with an id that is none', { status: 'ok', id: '77' }],
    ['as a page of text', 'Moved']
  ])('fails the session stage on a session answer %s, without an activity request', async (_, body) => {
    const server = fakeServer([201, body]);

    const error = await rejectionOf(createActivitiesApi(server.client).launch(DESIGN, 'Sección 2'));

    expect(error).toMatchObject({ stage: 'session', status: null, code: null, sessionId: null });
    expect(error.cause.message).toBe('Unexpected answer from /sessions.');
    expect(server.requests()).toHaveLength(1);
  });

  it('fails the activity stage on an activity answer it does not expect', async () => {
    const server = fakeServer(
      [201, { status: 'ok', id: 80 }],
      [200, { status: 'ok' }]
    );

    const error = await rejectionOf(createActivitiesApi(server.client).launch(DESIGN, 'Sección 2'));

    expect(error).toMatchObject({ stage: 'activity', status: null, code: null, sessionId: 80 });
    expect(error.cause.message).toBe('Unexpected answer from /activities.');
  });

  it('has no status when no answer arrived', async () => {
    const fetch = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    });
    const api = createActivitiesApi(createApiClient({ fetch }));

    const error = await rejectionOf(api.launch(DESIGN, 'Sección 2'));

    expect(error).toMatchObject({ stage: 'session', status: null });
    expect(error.cause.kind).toBe(API_ERROR_KINDS.NETWORK);
  });

  it('lets an expired session start the page\'s expiry flow, and still names the stage', async () => {
    const onExpired = vi.fn();
    const fetch = vi.fn(async () => new Response(null, { status: 401 }));
    const api = createActivitiesApi(createApiClient({ fetch, onExpired }));

    const error = await rejectionOf(api.launch(DESIGN, 'Sección 2'));

    expect(onExpired).toHaveBeenCalledTimes(1);
    expect(error).toMatchObject({ stage: 'session', status: 401 });
    expect(error.cause.kind).toBe(API_ERROR_KINDS.EXPIRED);
  });
});

describe('archive', () => {
  it('archives and restores an activity, with the flag the server stored', async () => {
    const server = fakeServer(
      [200, { status: 'ok', result: { id: 12, archived: true } }],
      [200, { status: 'ok', result: { id: 12, archived: false } }]
    );
    const api = createActivitiesApi(server.client);

    await expect(api.archive(12, true)).resolves.toEqual({ id: 12, archived: true });
    await expect(api.archive('12', false)).resolves.toEqual({ id: 12, archived: false });
    expect(server.requests()).toEqual([
      { method: 'PATCH', url: '/activities/12/archive', body: { archived: true } },
      { method: 'PATCH', url: '/activities/12/archive', body: { archived: false } }
    ]);
  });

  it('sends archived: false for anything but true, as the AngularJS catalog does', async () => {
    const server = fakeServer([200, { status: 'ok', result: { id: 12, archived: false } }]);

    await createActivitiesApi(server.client).archive(12, 'yes');

    expect(server.requests()[0].body).toEqual({ archived: false });
  });

  it('rejects the refusal of an activity that is not finished with its code', async () => {
    const server = fakeServer([409, {
      status: 'err', message: 'Only a finished activity can be archived.', code: 'ACTIVITY_NOT_FINISHED'
    }]);

    const error = await rejectionOf(createActivitiesApi(server.client).archive(12, true));

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 409, code: 'ACTIVITY_NOT_FINISHED' });
  });

  it('rejects an answer without the stored flag', async () => {
    const server = fakeServer([200, { status: 'ok', result: { id: 12 } }]);

    const error = await rejectionOf(createActivitiesApi(server.client).archive(12, true));

    expect(error.message).toBe('Unexpected answer from /activities/12/archive.');
  });

  it('sends nothing for an id that is none', async () => {
    const server = fakeServer();
    const api = createActivitiesApi(server.client);

    await expect(api.archive('../designs', true)).rejects.toThrow(TypeError);
    await expect(api.archive(0, true)).rejects.toThrow(TypeError);
    expect(server.fetch).not.toHaveBeenCalled();
  });
});

describe('reports', () => {
  it('lists the item types once each, in order', async () => {
    const server = fakeServer([200, {
      sessionId: 12, itemTypes: ['semantic-differential', 'rankable-list', 'semantic-differential', '', 3]
    }]);

    await expect(createActivitiesApi(server.client).reports(12)).resolves.toEqual(['semantic-differential', 'rankable-list']);
    expect(server.requests()).toEqual([{ method: 'GET', url: '/activity/12/reports', body: undefined }]);
  });

  it('rejects an answer without item types', async () => {
    const server = fakeServer([200, { sessionId: 12 }]);

    const error = await rejectionOf(createActivitiesApi(server.client).reports(12));

    expect(error.message).toBe('Unexpected answer from /activity/12/reports.');
  });

  it('rejects another teacher\'s activity with the server\'s 404', async () => {
    const server = fakeServer([404, { error: 'Session not found.' }]);

    const error = await rejectionOf(createActivitiesApi(server.client).reports(12));

    expect(error).toMatchObject({ status: 404 });
  });
});
