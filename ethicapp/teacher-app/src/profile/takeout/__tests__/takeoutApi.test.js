import { describe, expect, it, vi } from 'vitest';
import { createTakeoutApi, TAKEOUT_IMPORT_FIELD } from '../takeoutApi.js';
import { refusal } from './takeoutTestSupport.jsx';

function clientAnswering(answer) {
  return {
    get: vi.fn(async () => answer),
    post: vi.fn(async () => (answer instanceof Error ? Promise.reject(answer) : answer)),
    upload: vi.fn(async () => answer)
  };
}

describe('createTakeoutApi', () => {
  it('reads the latest request, null when there is none, and refuses another answer', async () => {
    const api = createTakeoutApi(clientAnswering({ request: { id: 3, status: 'ready' } }));
    await expect(api.getLatest()).resolves.toEqual({ id: 3, status: 'ready' });

    await expect(createTakeoutApi(clientAnswering({ request: null })).getLatest()).resolves.toBeNull();
    await expect(createTakeoutApi(clientAnswering({ other: true })).getLatest()).rejects.toThrow('/takeout');
  });

  it('requests a package: created, already in progress, or refused to an administrator', async () => {
    const created = clientAnswering({ created: true, request: { id: 1 } });
    await expect(createTakeoutApi(created).requestPackage()).resolves.toEqual({ outcome: 'created', request: { id: 1 } });
    expect(created.post).toHaveBeenCalledWith('/takeout');

    await expect(createTakeoutApi(clientAnswering({ created: false, request: { id: 2 } })).requestPackage())
      .resolves.toEqual({ outcome: 'in_progress', request: { id: 2 } });
    await expect(createTakeoutApi(clientAnswering(refusal(403, { code: 'IMPERSONATION_NOT_ALLOWED' }))).requestPackage())
      .resolves.toEqual({ outcome: 'impersonation', request: null });

    const forbidden = refusal(403, { code: 'FORBIDDEN' });
    await expect(createTakeoutApi(clientAnswering(forbidden)).requestPackage()).rejects.toBe(forbidden);
  });

  it('builds the download URL of a package', () => {
    expect(createTakeoutApi(clientAnswering(null)).downloadUrl('a b')).toBe('/takeout/a%20b/download');
  });

  it('reads the latest import and the size limit, null when it is not a positive number', async () => {
    const client = clientAnswering({ import: { id: 4 }, maxBytes: 104857600 });
    await expect(createTakeoutApi(client).getLatestImport())
      .resolves.toEqual({ import: { id: 4 }, maxBytes: 104857600 });
    expect(client.get).toHaveBeenCalledWith('/takeout/imports/latest');

    await expect(createTakeoutApi(clientAnswering({ import: null, maxBytes: 0 })).getLatestImport())
      .resolves.toEqual({ import: null, maxBytes: null });
    await expect(createTakeoutApi(clientAnswering({ request: null })).getLatestImport()).rejects.toThrow('/takeout/imports/latest');
  });

  it('uploads the package in its multipart field with the progress callback', async () => {
    const client = clientAnswering({ import: { id: 5, status: 'uploaded' } });
    const file = new File(['zip'], 'takeout.zip', { type: 'application/zip' });
    const onProgress = vi.fn();

    await expect(createTakeoutApi(client).uploadImport(file, { onProgress })).resolves.toEqual({ id: 5, status: 'uploaded' });
    const [path, body, options] = client.upload.mock.calls[0];
    expect(path).toBe('/takeout/imports');
    expect(body.get(TAKEOUT_IMPORT_FIELD).name).toBe('takeout.zip');
    expect(options.onProgress).toBe(onProgress);

    await expect(createTakeoutApi(clientAnswering({})).uploadImport(file)).rejects.toThrow('/takeout/imports');
  });
});
