import { describe, expect, it } from 'vitest';
import { API_ERROR_KINDS, ApiError } from '../../api/apiError.js';
import {
  AVATAR_MAX_BYTES,
  appLocaleOf,
  avatarFileProblem,
  formFromProfile,
  isExpiredSession,
  languageOptions,
  profileDisplayName,
  saveErrorKey,
  savedProfile,
  selectedLanguage,
  withCacheToken
} from '../profileForm.js';

const LANGUAGES = [
  { code: 'es_CL', name: 'Spanish (Chile)', native_name: 'Español (Chile)' },
  { code: 'en_US', name: 'English (US)', native_name: '' },
  { code: 'pt_BR', name: '', native_name: '' }
];

describe('formFromProfile', () => {
  it('takes the fields the form edits, with "O" for an unknown gender', () => {
    expect(formFromProfile({ firstname: 'Ana', lastname: 'Pérez', sex: 'f', preferred_locale: 'es_CL', email: 'x' }))
      .toEqual({ firstname: 'Ana', lastname: 'Pérez', sex: 'F', preferred_locale: 'es_CL' });
    expect(formFromProfile({ sex: null })).toEqual({ firstname: '', lastname: '', sex: 'O', preferred_locale: '' });
    expect(formFromProfile(null).sex).toBe('O');
  });
});

describe('profileDisplayName', () => {
  it('prefers the first and last name, else the account name', () => {
    expect(profileDisplayName({ firstname: 'Ana', lastname: 'Pérez', name: 'apz' })).toBe('Ana Pérez');
    expect(profileDisplayName({ firstname: '', lastname: ' ', name: 'apz' })).toBe('apz');
    expect(profileDisplayName(null)).toBe('');
  });
});

describe('languageOptions and selectedLanguage', () => {
  const options = languageOptions(LANGUAGES);

  it('labels each language by its native name, then its name, then its code', () => {
    expect(options).toEqual([
      { value: 'es_CL', label: 'Español (Chile)' },
      { value: 'en_US', label: 'English (US)' },
      { value: 'pt_BR', label: 'pt_BR' }
    ]);
    expect(languageOptions(null)).toEqual([]);
  });

  it('shows the profile\'s language, else the page\'s, else the first', () => {
    expect(selectedLanguage('pt_BR', options, 'es_CL')).toBe('pt_BR');
    expect(selectedLanguage('fr_FR', options, 'en_US')).toBe('en_US');
    expect(selectedLanguage('', options.slice(2), 'en_US')).toBe('pt_BR');
    expect(selectedLanguage('es_CL', [], 'es_CL')).toBe('');
  });
});

describe('avatarFileProblem', () => {
  it('accepts a JPG or PNG up to 500 KB, as the server does', () => {
    expect(avatarFileProblem({ type: 'image/png', size: AVATAR_MAX_BYTES })).toBeNull();
    expect(avatarFileProblem({ type: 'image/jpeg', size: 10 })).toBeNull();
    expect(avatarFileProblem({ type: 'image/gif', size: 10 })).toBe('profile_avatar_invalid_type_error');
    expect(avatarFileProblem({ type: 'image/png', size: AVATAR_MAX_BYTES + 1 })).toBe('profile_avatar_size_limit_error');
  });
});

describe('saveErrorKey and isExpiredSession', () => {
  const refused = (error) => new ApiError({
    kind: API_ERROR_KINDS.APPLICATION, status: 400, body: { success: false, error }
  });

  it('names the picture\'s refusals and gives the generic message otherwise', () => {
    expect(saveErrorKey(refused('avatar_size_limit_exceeded'))).toBe('profile_avatar_size_limit_error');
    expect(saveErrorKey(refused('invalid_avatar_type'))).toBe('profile_avatar_invalid_type_error');
    expect(saveErrorKey(refused('avatar_upload_failed'))).toBe('profile_avatar_upload_error');
    expect(saveErrorKey(refused('invalid_sex'))).toBe('profile_update_error');
    expect(saveErrorKey(new Error('boom'))).toBe('profile_update_error');
  });

  it('leaves an expired session to the app\'s notice', () => {
    expect(isExpiredSession(new ApiError({ kind: API_ERROR_KINDS.EXPIRED, status: 401 }))).toBe(true);
    expect(isExpiredSession(refused('x'))).toBe(false);
  });
});

describe('savedProfile', () => {
  it('keeps the profile, takes the trimmed form and the server\'s answer', () => {
    const profile = { id: 7, email: 'a@b.c', name: 'old', profile_image_path: '/old.jpg', preferred_locale: 'en_US' };
    const form = { firstname: ' Ana ', lastname: 'Pérez', sex: 'F', preferred_locale: 'es-CL' };

    expect(savedProfile(profile, form, { preferred_locale: 'es_CL', profile_image_path: '/new.jpg' })).toEqual({
      id: 7,
      email: 'a@b.c',
      firstname: 'Ana',
      lastname: 'Pérez',
      name: 'Ana Pérez',
      sex: 'F',
      preferred_locale: 'es_CL',
      profile_image_path: '/new.jpg'
    });
  });
});

describe('appLocaleOf and withCacheToken', () => {
  it('maps a saved language to the app\'s locale', () => {
    expect(appLocaleOf('es_CL')).toBe('es_CL');
    expect(appLocaleOf('pt_BR')).toBe('en_US');
    expect(appLocaleOf('')).toBeNull();
  });

  it('adds the token to the URL', () => {
    expect(withCacheToken('/a.jpg', 5)).toBe('/a.jpg?v=5');
    expect(withCacheToken('/a.jpg?x=1', 5)).toBe('/a.jpg?x=1&v=5');
  });
});
