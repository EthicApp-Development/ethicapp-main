import { useId, useState } from 'react';
import { designsApi } from '../designs/api/designsApi.js';
import { useTranslation } from '../i18n/useTranslation.js';
import PasswordResetDialog from './PasswordResetDialog.jsx';
import { profileApi as defaultProfileApi } from './profileApi.js';
import {
  AVATAR_ACCEPT,
  DEFAULT_PROFILE_AVATAR,
  GENDER_OPTIONS,
  profileDisplayName,
  withCacheToken
} from './profileForm.js';
import TakeoutExportSection from './takeout/TakeoutExportSection.jsx';
import TakeoutImportSection from './takeout/TakeoutImportSection.jsx';
import { PROFILE_STATUS, useProfilePage } from './useProfilePage.js';
import './profile-page.scss';

const NOTICE_TONES = Object.freeze({ success: 'alert-success', danger: 'alert-danger' });

// The picture, its "change" button over a hidden file input, the name and
// the role.
function ProfileHeader({ profile, avatar, avatarToken, onChooseAvatar }) {
  const { t } = useTranslation();
  const inputId = useId();
  const picture = avatar?.previewUrl
    ?? withCacheToken(profile?.profile_image_path || DEFAULT_PROFILE_AVATAR, avatarToken);

  return (
    <div className="profile-header d-flex align-items-center gap-3 mb-4">
      <div className="profile-avatar-control">
        <img src={picture} alt={t('profile_avatar_alt')} className="profile-avatar rounded-circle" />
        <label htmlFor={inputId} className="profile-avatar-action" title={t('change_profile_photo')}>
          <i className="fa fa-camera" aria-hidden="true" />
          <span className="visually-hidden">{t('change_profile_photo')}</span>
        </label>
        <input
          id={inputId}
          className="profile-avatar-input visually-hidden"
          type="file"
          accept={AVATAR_ACCEPT}
          onChange={(event) => {
            onChooseAvatar(event.target.files?.[0] ?? null);
            // The same file can be picked again after a refusal.
            event.target.value = '';
          }}
        />
      </div>
      <div className="profile-info text-break">
        <p className="profile-username h5 mb-1">{profileDisplayName(profile)}</p>
        {profile?.role === 'P' && <p className="profile-role text-body-secondary mb-1">{t('teacher')}</p>}
        <p className="form-text mb-0">{t('avatar_format_and_size')}</p>
        {avatar && <p className="form-text mb-0 profile-avatar-file">{avatar.file.name}</p>}
      </div>
    </div>
  );
}

function ProfileForm({ page }) {
  const { t } = useTranslation();
  const ids = {
    firstname: useId(),
    lastname: useId(),
    gender: useId(),
    language: useId()
  };
  const { form, language, languageOptions, saving, setField, save } = page;

  return (
    <form
      className="profile-form"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        save();
      }}
    >
      <div className="row mb-3">
        <label className="col-sm-3 col-form-label" htmlFor={ids.firstname}>{t('firstname')}</label>
        <div className="col-sm-9">
          <input
            id={ids.firstname}
            type="text"
            className="form-control"
            value={form.firstname}
            onChange={(event) => setField('firstname', event.target.value)}
          />
        </div>
      </div>
      <div className="row mb-3">
        <label className="col-sm-3 col-form-label" htmlFor={ids.lastname}>{t('lastname')}</label>
        <div className="col-sm-9">
          <input
            id={ids.lastname}
            type="text"
            className="form-control"
            value={form.lastname}
            onChange={(event) => setField('lastname', event.target.value)}
          />
        </div>
      </div>
      <div className="row mb-3">
        <label className="col-sm-3 col-form-label" htmlFor={ids.gender}>{t('gender')}</label>
        <div className="col-sm-9">
          <select
            id={ids.gender}
            className="form-select"
            value={form.sex}
            onChange={(event) => setField('sex', event.target.value)}
          >
            {GENDER_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>{t(option.labelKey)}</option>
            ))}
          </select>
        </div>
      </div>
      <div className="row mb-3">
        <label className="col-sm-3 col-form-label" htmlFor={ids.language}>{t('preferred_language')}</label>
        <div className="col-sm-9">
          <select
            id={ids.language}
            className="form-select"
            value={language}
            onChange={(event) => setField('preferred_locale', event.target.value)}
          >
            {languageOptions.map((option) => (
              <option key={option.value} value={option.value}>{option.label}</option>
            ))}
          </select>
        </div>
      </div>
      <div className="row mb-3">
        <div className="col-sm-9 offset-sm-3">
          <button type="submit" className="btn btn-primary btn-sm" disabled={saving}>
            {t('save_profile')}
          </button>
        </div>
      </div>
    </form>
  );
}

function PasswordSection({ email, onOpen }) {
  const { t } = useTranslation();
  const titleId = useId();

  return (
    <section className="profile-password mb-4" aria-labelledby={titleId}>
      <h2 id={titleId} className="h5 mb-3">{t('change_password')}</h2>
      <p>{t('password_reset_notice')} <strong>{email}</strong>.</p>
      <button type="button" className="btn btn-outline-secondary btn-sm" onClick={onOpen}>
        {t('change_password')}
      </button>
    </section>
  );
}

/**
 * The teacher's profile page (#1583, epic #1503), the React port of the
 * AngularJS `#!/profile`: the picture, name, gender and preferred language,
 * saved together without reCAPTCHA; the password reset request; and the
 * takeout export and import sections (#1582). Saving switches the app's
 * language to the saved one, and the shell's top bar shows the saved name
 * and picture.
 *
 * - `api`: the profile API (profileApi.js), and `languagesApi`, `{
 *   languages() }`; the page's by default, fakes in tests.
 * - `takeout`: whether to show the takeout sections; tests of the profile
 *   itself leave them out.
 */
export function Profile({ api = defaultProfileApi, languagesApi = designsApi, takeout = true }) {
  const { t } = useTranslation();
  const page = useProfilePage({ api, languagesApi });
  const [resetOpen, setResetOpen] = useState(false);
  const { status, profile, notice } = page;

  return (
    <div className="container-xl py-4 profile-page">
      <h2 className="h3 mb-4 text-primary">
        <i className="fa-solid fa-user me-2" aria-hidden="true" />
        {t('profile')}
      </h2>

      <div className="profile-notice-region" role="status" aria-live="polite" aria-atomic="true">
        {notice && (
          <div className={`alert ${NOTICE_TONES[notice.tone] ?? NOTICE_TONES.success} profile-notice`}>
            {t(notice.key)}
          </div>
        )}
      </div>

      {status === PROFILE_STATUS.LOADING && <p className="text-body-secondary">{t('loading')}</p>}

      {status === PROFILE_STATUS.READY && (
        <>
          <div className="card mb-4">
            <div className="card-body">
              <ProfileHeader
                profile={profile}
                avatar={page.avatar}
                avatarToken={page.avatarToken}
                onChooseAvatar={page.chooseAvatar}
              />
              <ProfileForm page={page} />
            </div>
          </div>
          <PasswordSection email={profile.email} onOpen={() => setResetOpen(true)} />
        </>
      )}

      {takeout && (
        <>
          <TakeoutExportSection />
          <TakeoutImportSection />
        </>
      )}

      {resetOpen && (
        <PasswordResetDialog
          email={profile?.email ?? ''}
          onConfirm={page.requestPasswordReset}
          onClose={() => setResetOpen(false)}
        />
      )}
    </div>
  );
}

/** The route `profile` (#1583). */
export default function ProfilePage() {
  return <Profile />;
}
