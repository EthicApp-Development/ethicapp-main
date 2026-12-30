import { describe, expect, it, vi } from 'vitest';
import { createProfileApi } from '../profileApi.js';

function fakeClient(answers = {}) {
  return {
    get: vi.fn(async (url) => answers[`GET ${url}`]),
    post: vi.fn(async (url) => answers[`POST ${url}`])
  };
}

describe('createProfileApi', () => {
  it('loads the profile, and refuses an answer without one', async () => {
    const api = createProfileApi(fakeClient({ 'GET /users/profile': { success: true, data: { id: 7 } } }));
    await expect(api.load()).resolves.toEqual({ id: 7 });

    const empty = createProfileApi(fakeClient({ 'GET /users/profile': { success: true } }));
    await expect(empty.load()).rejects.toThrow('without a profile');
  });

  it('saves the fields as JSON without a token, and answers the server\'s changes', async () => {
    const client = fakeClient({ 'POST /users/profile': { success: true, data: { preferred_locale: 'es_CL' } } });
    const api = createProfileApi(client);

    await expect(api.save({
      firstname: 'Ana', lastname: 'Pérez', sex: 'F', preferred_locale: 'es_CL', email: 'ignored', avatar: null
    })).resolves.toEqual({ preferred_locale: 'es_CL' });
    expect(client.post).toHaveBeenCalledWith('/users/profile', {
      firstname: 'Ana', lastname: 'Pérez', sex: 'F', preferred_locale: 'es_CL'
    });
  });

  it('leaves out an empty language, so the server keeps the saved one', async () => {
    const client = fakeClient({ 'POST /users/profile': { success: true, data: {} } });
    await createProfileApi(client).save({ firstname: 'Ana', lastname: '', sex: 'O', preferred_locale: '' });

    expect(client.post.mock.calls[0][1]).toEqual({ firstname: 'Ana', lastname: '', sex: 'O' });
  });

  it('sends a picture with the fields as multipart', async () => {
    const client = fakeClient({ 'POST /users/profile': { success: true, data: { profile_image_path: '/p.jpg' } } });
    const avatar = new File(['x'], 'me.png', { type: 'image/png' });

    await expect(createProfileApi(client).save({
      firstname: 'Ana', lastname: 'Pérez', sex: 'F', preferred_locale: 'en_US', avatar
    })).resolves.toEqual({ profile_image_path: '/p.jpg' });
    const body = client.post.mock.calls[0][1];
    expect(body).toBeInstanceOf(FormData);
    expect([...body.keys()]).toEqual(['firstname', 'lastname', 'sex', 'preferred_locale', 'avatar']);
    expect(body.get('avatar').name).toBe('me.png');
    expect(body.has('g_recaptcha_response')).toBe(false);
  });

  it('asks for the password reset email with auth-backend\'s CSRF token', async () => {
    const client = fakeClient({
      'GET /api/auth/csrf-token': { csrfToken: 'token-1' },
      'POST /api/auth/forgot': { message: 'sent' }
    });

    await expect(createProfileApi(client).requestPasswordReset('a@b.c')).resolves.toEqual({ message: 'sent' });
    expect(client.post).toHaveBeenCalledWith('/api/auth/forgot', { email: 'a@b.c' }, {
      headers: { 'X-CSRF-Token': 'token-1' }
    });
  });
});
