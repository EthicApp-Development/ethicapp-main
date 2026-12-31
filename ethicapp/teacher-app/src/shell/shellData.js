// What the teacher shell reads from the server (#1511, epic #1501):
//
// - the profile, `GET /users/profile`: the name, the top bar's avatar and the
//   preferred locale, as the AngularJS shell's ProfileController reads them;
// - the session flags, `GET /users/session`: the role, and whether an
//   administrator impersonates the teacher, which home.ejs reads from the
//   server-rendered page.
//
// Both go through the app's API client, so an expired session starts the
// expiry flow (src/api/sessionExpiry.js). Each is read once per page: the i18n
// provider's locale and the top bar share the profile request. The profile
// page (#1583) hands the saved profile back with `publishProfile`, so the top
// bar shows the new name and picture without another read.

// The placeholder when the teacher has no picture (#1621): a file of the app,
// which Vite serves under /teacher/. `no-inline` keeps it a URL, not a data
// URI, so that topbarAvatarOf can add its token.
import defaultTopbarAvatar from '../assets/images/user-placeholder/avatar-placeholder-64.svg?no-inline';

export const PROFILE_PATH = '/users/profile';
export const SESSION_PATH = '/users/session';

export const DEFAULT_TOPBAR_AVATAR = defaultTopbarAvatar;

/**
 * @param {{ get: (url: string) => Promise<any> }} api - An API client
 *   (createApiClient).
 */
export function createShellDataSource(api) {
  let profile = null;
  let session = null;
  const profileListeners = new Set();

  const loadProfile = () => {
    profile ??= api.get(PROFILE_PATH).then((body) => body?.data ?? null);
    return profile;
  };

  const loadSession = () => {
    session ??= api.get(SESSION_PATH).then((body) => body?.data ?? null);
    return session;
  };

  return {
    /** The profile, or null. */
    loadProfile,
    /** `{ role, impersonating }`, or null. */
    loadSession,
    /** The profile's `preferred_locale`, for TeacherI18nProvider. */
    loadProfileLocale: () => loadProfile().then((data) => data?.preferred_locale ?? null),
    /**
     * Replaces the profile with one the profile page saved: later loads
     * answer it, and each subscriber receives it.
     */
    publishProfile(nextProfile) {
      profile = Promise.resolve(nextProfile);
      profileListeners.forEach((listener) => listener(nextProfile));
    },
    /** Calls `listener(profile)` on each publishProfile; returns the unsubscribe. */
    subscribeProfile(listener) {
      profileListeners.add(listener);
      return () => profileListeners.delete(listener);
    }
  };
}

/** The top bar's name: first and last name, else the account's name. */
export function displayNameOf(profile) {
  const fullName = `${profile?.firstname ?? ''} ${profile?.lastname ?? ''}`.trim();
  return fullName || profile?.name || '';
}

/**
 * The top bar's avatar, with a token that changes on each page load and on
 * each saved profile, as the AngularJS shell adds one, so that a new picture
 * shows after an upload.
 */
export function topbarAvatarOf(profile, cacheToken) {
  const url = profile?.profile_image_topbar_path || DEFAULT_TOPBAR_AVATAR;
  const separator = url.includes('?') ? '&' : '?';
  return `${url}${separator}v=${cacheToken}`;
}
