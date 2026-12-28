import { describe, expect, it, vi } from 'vitest';
import { ACCEPT_HEADER, JSON_CONTENT_TYPE, createApiClient, isAuthEndpoint } from '../apiClient.js';
import { API_ERROR_KINDS, ApiError, classifyApiError } from '../apiError.js';

function jsonResponse(status, body, headers = {}) {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', ...headers }
  });
}

function htmlResponse(status = 200) {
  return new Response('<!DOCTYPE html><html><body>Sign in</body></html>', {
    status,
    headers: { 'content-type': 'text/html; charset=utf-8' }
  });
}

function clientAnswering(response) {
  const fetch = vi.fn(async () => (typeof response === 'function' ? response() : response));
  const onExpired = vi.fn();
  const client = createApiClient({ fetch, onExpired });
  return { client, fetch, onExpired };
}

async function rejectionOf(promise) {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error('The call did not fail.');
}

describe('createApiClient requests', () => {
  it('sends the session cookie and $http\'s Accept header, and resolves to the JSON body', async () => {
    const { client, fetch } = clientAnswering(jsonResponse(200, { success: true, data: { id: 7 } }));

    await expect(client.get('/users/profile')).resolves.toEqual({ success: true, data: { id: 7 } });

    expect(fetch).toHaveBeenCalledWith('/users/profile', {
      method: 'GET',
      headers: { Accept: ACCEPT_HEADER },
      body: undefined,
      credentials: 'same-origin',
      signal: undefined
    });
  });

  it('sends a plain body as JSON, and FormData as it is', async () => {
    const { client, fetch } = clientAnswering(() => jsonResponse(200, { ok: true }));
    const form = new FormData();

    await client.post('/activities/3/phases/next', { expectedPhaseNumber: 2 });
    await client.put('/cases/4/pdf', form);

    expect(fetch.mock.calls[0][1]).toMatchObject({
      method: 'POST',
      headers: { Accept: ACCEPT_HEADER, 'Content-Type': JSON_CONTENT_TYPE },
      body: '{"expectedPhaseNumber":2}'
    });
    expect(fetch.mock.calls[1][1].body).toBe(form);
    expect(fetch.mock.calls[1][1].headers).toEqual({ Accept: ACCEPT_HEADER });
  });

  it('adds the query to the URL, leaving out empty values', async () => {
    const { client, fetch } = clientAnswering(jsonResponse(200, []));

    await client.get('/activities', { query: { page: 2, status: 'open', search: undefined, owner: null } });

    expect(fetch.mock.calls[0][0]).toBe('/activities?page=2&status=open');
  });

  it('resolves to null for an empty answer and to text for a non-JSON one', async () => {
    const empty = clientAnswering(new Response(null, { status: 204 }));
    const text = clientAnswering(new Response('done', { status: 200, headers: { 'content-type': 'text/plain' } }));

    await expect(empty.client.delete('/designs/2')).resolves.toBeNull();
    await expect(text.client.get('/ping')).resolves.toBe('done');
  });
});

describe('createApiClient errors', () => {
  it('turns an application error into an ApiError with its code and fields', async () => {
    const { client, onExpired } = clientAnswering(jsonResponse(409, {
      error: 'The activity is no longer at the expected phase.',
      code: 'PHASE_CHANGED',
      currentPhaseNumber: 3
    }, { 'x-request-id': 'req-123' }));

    const error = await rejectionOf(client.post('/activities/5/phases/next', { expectedPhaseNumber: 2 }));

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      name: 'ApiError',
      kind: API_ERROR_KINDS.APPLICATION,
      status: 409,
      code: 'PHASE_CHANGED',
      requestId: 'req-123',
      method: 'POST',
      url: '/activities/5/phases/next',
      message: 'The activity is no longer at the expected phase.'
    });
    expect(error.body.currentPhaseNumber).toBe(3);
    expect(onExpired).not.toHaveBeenCalled();
  });

  it('reads the legacy `message` field and has no code when the body has none', async () => {
    const { client } = clientAnswering(jsonResponse(404, { status: 'err', message: 'Case not found.' }));

    const error = await rejectionOf(client.get('/cases/9'));

    expect(error).toMatchObject({ kind: API_ERROR_KINDS.APPLICATION, code: null, message: 'Case not found.' });
  });

  it.each([
    [403, { error: 'Forbidden' }, API_ERROR_KINDS.FORBIDDEN],
    [502, { status: 'unavailable' }, API_ERROR_KINDS.UNAVAILABLE],
    [503, null, API_ERROR_KINDS.UNAVAILABLE],
    [504, undefined, API_ERROR_KINDS.UNAVAILABLE],
    [500, { error: 'Internal server error' }, API_ERROR_KINDS.APPLICATION]
  ])('classifies status %i as %s', async (status, body, kind) => {
    const { client, onExpired } = clientAnswering(jsonResponse(status, body));

    const error = await rejectionOf(client.get('/activities'));

    expect(error.kind).toBe(kind);
    expect(onExpired).not.toHaveBeenCalled();
  });

  it('keeps a body that is not valid JSON as text', async () => {
    const { client } = clientAnswering(new Response('oops', {
      status: 500,
      headers: { 'content-type': 'application/json' }
    }));

    const error = await rejectionOf(client.get('/activities'));

    expect(error).toMatchObject({ kind: API_ERROR_KINDS.APPLICATION, body: 'oops', code: null });
  });

  it('turns a failed fetch into a network error', async () => {
    const fetch = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    });
    const client = createApiClient({ fetch });

    const error = await rejectionOf(client.get('/activities'));

    expect(error).toMatchObject({ kind: API_ERROR_KINDS.NETWORK, status: null, requestId: null });
    expect(error.cause).toBeInstanceOf(TypeError);
  });

  it('rethrows an aborted call as it is', async () => {
    const abort = new DOMException('The operation was aborted.', 'AbortError');
    const fetch = vi.fn(async () => {
      throw abort;
    });
    const onExpired = vi.fn();
    const client = createApiClient({ fetch, onExpired });

    await expect(client.get('/activities')).rejects.toBe(abort);
    expect(onExpired).not.toHaveBeenCalled();
  });
});

describe('createApiClient session expiry', () => {
  it('reports a 401 as expired, whatever its body', async () => {
    const { client, onExpired } = clientAnswering(jsonResponse(401, { status: 'expired' }, { 'x-request-id': 'req-1' }));

    const error = await rejectionOf(client.get('/designs'));

    expect(error.kind).toBe(API_ERROR_KINDS.EXPIRED);
    expect(onExpired).toHaveBeenCalledTimes(1);
    expect(onExpired).toHaveBeenCalledWith({ requestId: 'req-1', error });
  });

  it('reports a backend 401 without the edge\'s body as expired', async () => {
    const { client, onExpired } = clientAnswering(jsonResponse(401, { status: 'err', message: 'Unauthorized' }));

    await rejectionOf(client.get('/cases'));

    expect(onExpired).toHaveBeenCalledTimes(1);
  });

  it('reports an HTML page delivered to an API call as expired', async () => {
    const { client, onExpired } = clientAnswering(htmlResponse(200));

    const error = await rejectionOf(client.get('/activities'));

    expect(error).toMatchObject({ kind: API_ERROR_KINDS.EXPIRED, status: 200 });
    expect(onExpired).toHaveBeenCalledTimes(1);
  });

  it('leaves the auth endpoints\' 401s and pages to their callers', async () => {
    const unauthorized = clientAnswering(jsonResponse(401, { message: 'Invalid credentials' }));
    const page = clientAnswering(htmlResponse(200));

    const error = await rejectionOf(unauthorized.client.post('/api/auth/login', {}));
    await expect(page.client.get('/auth/login')).resolves.toContain('Sign in');

    expect(error.kind).toBe(API_ERROR_KINDS.EXPIRED);
    expect(unauthorized.onExpired).not.toHaveBeenCalled();
    expect(page.onExpired).not.toHaveBeenCalled();
  });
});

describe('isAuthEndpoint', () => {
  it.each([
    ['/auth/login', true],
    ['/api/auth/logout', true],
    ['/api/auth', true],
    ['/authors', false],
    ['/api/authorization', false],
    ['/users/profile', false]
  ])('%s -> %s', (url, expected) => {
    expect(isAuthEndpoint(url)).toBe(expected);
  });
});

describe('classifyApiError', () => {
  it('reads an ApiError and treats anything else as the application\'s', () => {
    const apiError = new ApiError({ kind: API_ERROR_KINDS.UNAVAILABLE, status: 502, requestId: 'req-5' });

    expect(classifyApiError(apiError)).toEqual({ kind: 'unavailable', requestId: 'req-5' });
    expect(classifyApiError(new Error('bug'))).toEqual({ kind: 'application', requestId: null });
  });
});
