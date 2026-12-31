// What the profile page (#1583, epic #1503) shows and sends, as plain
// functions: the form's values, the select options, the picture's checks
// and the keys of the save's refusals. The rules are the AngularJS
// ProfileController's, and the server's (backend/controllers/users/user-profile.js).
import { resolveSupportedLocale } from '@ethicapp/shared/i18n/locales.js';
import { API_ERROR_KINDS, isApiError } from '../api/apiError.js';
// The placeholder when the teacher has no picture (#1621): a file of the app,
// which Vite serves under /teacher/. `no-inline` keeps it a URL, not a data
// URI, so that the page can add its token.
import defaultProfileAvatar from '../assets/images/user-placeholder/incognito-user.svg?no-inline';

// The server keeps the picture as JPG and accepts JPG or PNG up to 500 KB.
export const AVATAR_MAX_BYTES = 500 * 1024;
export const AVATAR_TYPES = Object.freeze(['image/jpeg', 'image/jpg', 'image/png']);
export const AVATAR_ACCEPT = 'image/jpeg,image/png';

export const DEFAULT_PROFILE_AVATAR = defaultProfileAvatar;

// `sex` as the server stores it, with its catalog key, in the AngularJS order.
export const GENDER_OPTIONS = Object.freeze([
  Object.freeze({ value: 'F', labelKey: 'female' }),
  Object.freeze({ value: 'M', labelKey: 'male' }),
  Object.freeze({ value: 'O', labelKey: 'other' })
]);
const GENDER_VALUES = new Set(GENDER_OPTIONS.map((option) => option.value));

/** The form's values for a profile the server answered; an unknown gender is "O". */
export function formFromProfile(profile) {
  const sex = String(profile?.sex ?? '').toUpperCase();
  return {
    firstname: profile?.firstname ?? '',
    lastname: profile?.lastname ?? '',
    sex: GENDER_VALUES.has(sex) ? sex : 'O',
    preferred_locale: profile?.preferred_locale ?? ''
  };
}

/** The name beside the picture: first and last name, else the account's name. */
export function profileDisplayName(profile) {
  const fullName = `${profile?.firstname ?? ''} ${profile?.lastname ?? ''}`.trim();
  return fullName || profile?.name || '';
}

/** The language options of GET /languages: `{ value, label }`, in its order. */
export function languageOptions(languages) {
  return (Array.isArray(languages) ? languages : []).map((language) => ({
    value: language.code,
    label: language.native_name || language.name || language.code
  }));
}

/**
 * The language the select shows: the profile's when it is an option, else,
 * as the AngularJS page chose, the page's locale, then the first option.
 * Empty while there are no options.
 */
export function selectedLanguage(preferredLocale, options, pageLocale) {
  const codes = options.map((option) => option.value);
  if (codes.includes(preferredLocale)) {
    return preferredLocale;
  }
  if (codes.includes(pageLocale)) {
    return pageLocale;
  }
  return codes[0] ?? '';
}

/**
 * Why a chosen picture cannot be sent, as a catalog key, or null: the server
 * would refuse it with `invalid_avatar_type` or `avatar_size_limit_exceeded`.
 */
export function avatarFileProblem(file) {
  if (!AVATAR_TYPES.includes(file?.type)) {
    return 'profile_avatar_invalid_type_error';
  }
  if (file.size > AVATAR_MAX_BYTES) {
    return 'profile_avatar_size_limit_error';
  }
  return null;
}

// The save's refusals by the server's `error`, as the AngularJS page read them.
const SAVE_ERROR_KEYS = Object.freeze({
  avatar_size_limit_exceeded: 'profile_avatar_size_limit_error',
  invalid_avatar_type: 'profile_avatar_invalid_type_error',
  avatar_upload_failed: 'profile_avatar_upload_error'
});

/** The catalog key of a failed save. */
export function saveErrorKey(error) {
  const code = isApiError(error) ? error.body?.error : null;
  return SAVE_ERROR_KEYS[code] ?? 'profile_update_error';
}

/** Whether the app's session expiry notice takes care of a failure. */
export function isExpiredSession(error) {
  return isApiError(error) && error.kind === API_ERROR_KINDS.EXPIRED;
}

/**
 * The profile after a save: the saved form, the full name the server writes
 * into `name`, and what the server answered (the picture's paths, the
 * normalized locale).
 */
export function savedProfile(profile, form, answer) {
  return {
    ...profile,
    ...form,
    firstname: form.firstname.trim(),
    lastname: form.lastname.trim(),
    name: `${form.firstname.trim()} ${form.lastname.trim()}`.trim(),
    ...answer
  };
}

/** The app's locale for a saved `preferred_locale`, or null. */
export function appLocaleOf(preferredLocale) {
  return resolveSupportedLocale(preferredLocale);
}

/** A URL with `v=<token>`, so a new picture at the same URL shows. */
export function withCacheToken(url, token) {
  const separator = url.includes('?') ? '&' : '?';
  return `${url}${separator}v=${token}`;
}
