// A teacher API client over a fake fetch, for the designs area's API tests
// (#1552): each call takes the next queued answer and records its request.
import { vi } from 'vitest';
import { createApiClient } from '../../../api/apiClient.js';

export function jsonResponse(status, body) {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' }
  });
}

/**
 * @param {...Array<[number, unknown]>} answers - `[status, body]` pairs,
 *     answered in order.
 */
export function fakeServer(...answers) {
  const queue = [...answers];
  const fetch = vi.fn(async () => {
    const next = queue.shift();
    if (!next) {
      throw new Error('No answer queued for this request.');
    }
    return jsonResponse(next[0], next[1]);
  });
  const client = createApiClient({ fetch });

  return {
    client,
    fetch,
    /** The requests sent, as `{ method, url, body }` with the body parsed. */
    requests() {
      return fetch.mock.calls.map(([url, init]) => ({
        method: init.method,
        url,
        body: init.body === undefined ? undefined : JSON.parse(init.body)
      }));
    }
  };
}

export async function rejectionOf(promise) {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error('The call did not fail.');
}
