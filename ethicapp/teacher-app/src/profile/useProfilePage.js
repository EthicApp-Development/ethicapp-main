import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useTimedNotice } from '../designs/library/useTimedNotice.js';
import { useTranslation } from '../i18n/useTranslation.js';
import { ShellDataContext } from '../shell/ShellDataContext.js';
import {
  appLocaleOf,
  avatarFileProblem,
  formFromProfile,
  isExpiredSession,
  languageOptions,
  saveErrorKey,
  savedProfile,
  selectedLanguage
} from './profileForm.js';

export const PROFILE_STATUS = Object.freeze({
  LOADING: 'loading',
  READY: 'ready',
  FAILED: 'failed'
});

function reportFailure(what, error) {
  if (!isExpiredSession(error)) {
    console.error(`Could not ${what}:`, error);
  }
}

// The chosen picture and its preview URL, revoked when it is replaced, sent
// or left behind.
function useAvatarChoice() {
  const [choice, setChoice] = useState(null);
  const choiceRef = useRef(null);

  const replace = useCallback((file) => {
    if (choiceRef.current) {
      URL.revokeObjectURL(choiceRef.current.previewUrl);
    }
    choiceRef.current = file ? { file, previewUrl: URL.createObjectURL(file) } : null;
    setChoice(choiceRef.current);
  }, []);

  useEffect(() => () => {
    if (choiceRef.current) {
      URL.revokeObjectURL(choiceRef.current.previewUrl);
      choiceRef.current = null;
    }
  }, []);

  return [choice, replace];
}

/**
 * The profile page's state and actions (#1583, epic #1503), as the AngularJS
 * ProfileController kept them: the profile and the languages, read once;
 * the form; the chosen picture; the save, which sends the picture with the
 * fields, switches the app's language to the saved one and hands the saved
 * profile to the shell; and the password reset request. One notice at a
 * time reports what happened.
 *
 * - `api`: the profile API (profileApi.js).
 * - `languagesApi`: `{ languages() }`, GET /languages (designsApi).
 */
export function useProfilePage({ api, languagesApi }) {
  const { locale, setLocale } = useTranslation();
  const shellData = useContext(ShellDataContext);
  const [status, setStatus] = useState(PROFILE_STATUS.LOADING);
  const [profile, setProfile] = useState(null);
  const [form, setForm] = useState(() => formFromProfile(null));
  const [languages, setLanguages] = useState([]);
  const [saving, setSaving] = useState(false);
  const [avatarToken, setAvatarToken] = useState(() => Date.now());
  const [avatar, chooseAvatarFile] = useAvatarChoice();
  const { notice, showNotice } = useTimedNotice();

  useEffect(() => {
    let active = true;

    api.load()
      .then((data) => {
        if (!active) return;
        setProfile(data);
        setForm(formFromProfile(data));
        setStatus(PROFILE_STATUS.READY);
      })
      .catch((error) => {
        if (!active) return;
        reportFailure('load the profile', error);
        setStatus(PROFILE_STATUS.FAILED);
        if (!isExpiredSession(error)) {
          showNotice({ tone: 'danger', key: 'profile_load_error' });
        }
      });

    languagesApi.languages()
      .then((list) => {
        if (active) setLanguages(list);
      })
      .catch((error) => {
        if (!active) return;
        reportFailure('load the languages', error);
        if (!isExpiredSession(error)) {
          showNotice({ tone: 'danger', key: 'profile_languages_load_error' });
        }
      });

    return () => {
      active = false;
    };
  }, [api, languagesApi, showNotice]);

  const options = useMemo(() => languageOptions(languages), [languages]);
  const language = selectedLanguage(form.preferred_locale, options, locale);

  const setField = useCallback((name, value) => {
    setForm((current) => ({ ...current, [name]: value }));
  }, []);

  /** Takes the picture the teacher picked, or refuses it with a notice. */
  const chooseAvatar = useCallback((file) => {
    if (!file) {
      return;
    }
    const problem = avatarFileProblem(file);
    if (problem) {
      showNotice({ tone: 'danger', key: problem });
      return;
    }
    chooseAvatarFile(file);
  }, [chooseAvatarFile, showNotice]);

  const save = useCallback(async () => {
    if (saving || !profile) {
      return;
    }
    const sent = { ...form, preferred_locale: language };
    setSaving(true);
    try {
      const answer = await api.save({ ...sent, avatar: avatar?.file ?? null });
      const next = savedProfile(profile, sent, answer);
      setProfile(next);
      setForm(formFromProfile(next));
      chooseAvatarFile(null);
      setAvatarToken(Date.now());
      shellData.publishProfile?.(next);
      const nextLocale = appLocaleOf(next.preferred_locale);
      if (nextLocale && nextLocale !== locale) {
        await setLocale?.(nextLocale);
      }
      showNotice({ tone: 'success', key: 'profile_update_success' });
    } catch (error) {
      reportFailure('save the profile', error);
      if (!isExpiredSession(error)) {
        showNotice({ tone: 'danger', key: saveErrorKey(error) });
      }
    } finally {
      setSaving(false);
    }
  }, [api, avatar, chooseAvatarFile, form, language, locale, profile, saving, setLocale, shellData, showNotice]);

  /** Sends the password reset email; resolves with whether it was sent. */
  const requestPasswordReset = useCallback(async () => {
    try {
      await api.requestPasswordReset(profile?.email ?? '');
      showNotice({ tone: 'success', key: 'profile_password_reset_success' });
      return true;
    } catch (error) {
      reportFailure('request a password reset', error);
      return false;
    }
  }, [api, profile, showNotice]);

  return {
    status,
    profile,
    form,
    language,
    languageOptions: options,
    avatar,
    avatarToken,
    saving,
    notice,
    setField,
    chooseAvatar,
    save,
    requestPasswordReset
  };
}
