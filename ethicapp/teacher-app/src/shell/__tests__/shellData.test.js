import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_TOPBAR_AVATAR,
  createShellDataSource,
  displayNameOf,
  topbarAvatarOf
} from '../shellData.js';

function fakeApi(responses) {
  return {
    get: vi.fn(async (url) => {
      if (!(url in responses)) {
        throw new Error(`Unexpected GET ${url}`);
      }
      return responses[url];
    })
  };
}

describe('createShellDataSource', () => {
  it('reads the profile and the session flags once each per page', async () => {
    const api = fakeApi({
      '/users/profile': { success: true, data: { id: 7, preferred_locale: 'es_CL' } },
      '/users/session': { success: true, data: { role: 'P', impersonating: true } }
    });
    const source = createShellDataSource(api);

    await expect(source.loadProfileLocale()).resolves.toBe('es_CL');
    await expect(source.loadProfile()).resolves.toEqual({ id: 7, preferred_locale: 'es_CL' });
    await expect(source.loadSession()).resolves.toEqual({ role: 'P', impersonating: true });
    await source.loadSession();

    expect(api.get.mock.calls.map(([url]) => url)).toEqual(['/users/profile', '/users/session']);
  });

  it('gives null for a profile without a locale or a body without data', async () => {
    const source = createShellDataSource(fakeApi({
      '/users/profile': { success: true, data: { id: 7 } },
      '/users/session': null
    }));

    await expect(source.loadProfileLocale()).resolves.toBeNull();
    await expect(source.loadSession()).resolves.toBeNull();
  });

  it('answers a published profile and hands it to its subscribers (#1583)', async () => {
    const api = fakeApi({ '/users/profile': { success: true, data: { id: 7, firstname: 'Ana' } } });
    const source = createShellDataSource(api);
    const received = [];
    const unsubscribe = source.subscribeProfile((profile) => received.push(profile));

    await source.loadProfile();
    source.publishProfile({ id: 7, firstname: 'Eva', preferred_locale: 'en_US' });
    unsubscribe();
    source.publishProfile({ id: 7, firstname: 'Lía' });

    expect(received).toEqual([{ id: 7, firstname: 'Eva', preferred_locale: 'en_US' }]);
    await expect(source.loadProfile()).resolves.toEqual({ id: 7, firstname: 'Lía' });
    expect(api.get).toHaveBeenCalledTimes(1);
  });

  it('passes a failed read on to its callers', async () => {
    const failure = new Error('expired');
    const source = createShellDataSource({ get: vi.fn().mockRejectedValue(failure) });

    await expect(source.loadProfile()).rejects.toBe(failure);
    await expect(source.loadProfileLocale()).rejects.toBe(failure);
  });
});

describe('displayNameOf', () => {
  it('prefers the first and last name, as the AngularJS shell does', () => {
    expect(displayNameOf({ firstname: 'Ana', lastname: 'Pérez', name: 'apz' })).toBe('Ana Pérez');
    expect(displayNameOf({ firstname: ' ', lastname: '', name: 'apz' })).toBe('apz');
    expect(displayNameOf({ firstname: 'Ana' })).toBe('Ana');
    expect(displayNameOf(null)).toBe('');
  });
});

describe('topbarAvatarOf', () => {
  it('adds the page\'s token to the picture, or to the placeholder', () => {
    expect(topbarAvatarOf({ profile_image_topbar_path: '/uploads/u/7.jpg' }, 5)).toBe('/uploads/u/7.jpg?v=5');
    expect(topbarAvatarOf({ profile_image_topbar_path: '/a.jpg?x=1' }, 5)).toBe('/a.jpg?x=1&v=5');
    // The placeholder is the app's own file (#1621); under Vitest its URL is
    // the source path with `?no-inline`, so the token follows with `&`.
    expect(DEFAULT_TOPBAR_AVATAR).toBe('/src/assets/images/user-placeholder/avatar-placeholder-64.svg?no-inline');
    expect(topbarAvatarOf(null, 5)).toBe(`${DEFAULT_TOPBAR_AVATAR}&v=5`);
  });
});
