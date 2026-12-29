import { describe, expect, it, vi } from 'vitest';
import { fetchProfileLocale } from '../profileLocale.js';

function jsonResponse(status, body) {
  return { ok: status >= 200 && status < 300, status, json: async () => body };
}

describe('fetchProfileLocale', () => {
  it('reads preferred_locale from GET /users/profile with the session cookie', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(200, { success: true, data: { id: 3, preferred_locale: 'es_CL' } }));

    await expect(fetchProfileLocale({ fetchImpl })).resolves.toBe('es_CL');
    expect(fetchImpl).toHaveBeenCalledWith('/users/profile', expect.objectContaining({ credentials: 'same-origin' }));
  });

  it('answers null for a profile without a locale', async () => {
    const fetchImpl = async () => jsonResponse(200, { success: true, data: { id: 3 } });

    await expect(fetchProfileLocale({ fetchImpl })).resolves.toBeNull();
  });

  it('rejects when the profile cannot be read', async () => {
    const fetchImpl = async () => jsonResponse(401, { success: false });

    await expect(fetchProfileLocale({ fetchImpl })).rejects.toThrow('401');
  });
});
