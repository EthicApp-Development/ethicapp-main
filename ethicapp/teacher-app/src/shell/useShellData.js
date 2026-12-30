import { useContext, useEffect, useState } from 'react';
import { API_ERROR_KINDS, isApiError } from '../api/apiError.js';
import { ShellDataContext } from './ShellDataContext.js';

// An expired session is the expiry flow's to handle; anything else is logged.
function reportFailure(what) {
  return (error) => {
    if (isApiError(error) && error.kind === API_ERROR_KINDS.EXPIRED) {
      return;
    }
    console.error(`Could not load the teacher shell's ${what}:`, error);
  };
}

// Changes on each page load, as the AngularJS shell's avatar token does.
const PAGE_LOAD_TOKEN = Date.now();

/**
 * `{ profile, session, avatarToken }` for the shell. The profile and the
 * session are null until they load, or when they fail to load: the shell then
 * shows what the AngularJS shell shows before its profile arrives (the
 * "Profile" label, the placeholder avatar) and no impersonation form. A
 * profile the profile page publishes replaces the loaded one and renews
 * `avatarToken`, so a new picture at the same URL shows.
 */
export function useShellData() {
  const source = useContext(ShellDataContext);
  const [profile, setProfile] = useState(null);
  const [session, setSession] = useState(null);
  const [avatarToken, setAvatarToken] = useState(PAGE_LOAD_TOKEN);

  useEffect(() => {
    let active = true;
    let published = false;

    const unsubscribe = source.subscribeProfile?.((data) => {
      published = true;
      setProfile(data);
      setAvatarToken(Date.now());
    });

    // A profile published before the first read answers is the newer one.
    source.loadProfile()
      .then((data) => {
        if (active && !published) setProfile(data);
      })
      .catch(reportFailure('profile'));

    source.loadSession()
      .then((data) => {
        if (active) setSession(data);
      })
      .catch(reportFailure('session'));

    return () => {
      active = false;
      unsubscribe?.();
    };
  }, [source]);

  return { profile, session, avatarToken };
}
