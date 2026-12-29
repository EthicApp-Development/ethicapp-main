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

/**
 * `{ profile, session }` for the shell, each null until it loads, or when it
 * fails to load: the shell then shows what the AngularJS shell shows before
 * its profile arrives (the "Profile" label, the placeholder avatar) and no
 * impersonation form.
 */
export function useShellData() {
  const source = useContext(ShellDataContext);
  const [profile, setProfile] = useState(null);
  const [session, setSession] = useState(null);

  useEffect(() => {
    let active = true;

    source.loadProfile()
      .then((data) => {
        if (active) setProfile(data);
      })
      .catch(reportFailure('profile'));

    source.loadSession()
      .then((data) => {
        if (active) setSession(data);
      })
      .catch(reportFailure('session'));

    return () => {
      active = false;
    };
  }, [source]);

  return { profile, session };
}
