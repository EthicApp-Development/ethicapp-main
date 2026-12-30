import { Link } from 'react-router';
import { useTranslation } from '../i18n/useTranslation.js';
import {
  ETHICAPP_LOGO_SRC,
  IMPERSONATION_STOP_PATH,
  LOGOUT_PATH,
  PROFILE_ENTRY,
  entryTarget
} from './navigation.js';
import { displayNameOf, topbarAvatarOf } from './shellData.js';

function ProfileLink({ profile, avatarToken }) {
  const { t } = useTranslation();
  const name = displayNameOf(profile) || t(PROFILE_ENTRY.labelKey);
  const target = entryTarget(PROFILE_ENTRY);
  const content = (
    <>
      <img src={topbarAvatarOf(profile, avatarToken)} alt="" className="circle_profile" />
      <span className="teacher-profile-name">{name}</span>
    </>
  );

  // The name is hidden on narrow screens, so the link carries it too.
  if (target.kind === 'react') {
    return <Link to={target.to} className="teacher-profile-link" aria-label={name}>{content}</Link>;
  }
  return <a href={target.href} className="teacher-profile-link" aria-label={name}>{content}</a>;
}

/**
 * The top bar of the AngularJS shell (home.ejs): the navigation toggle, the
 * brand, the "back to management console" form while an administrator
 * impersonates the teacher, the profile link and the logout link.
 */
export default function TeacherTopbar({
  profile,
  impersonating,
  avatarToken,
  sidebarId,
  navigationExpanded,
  onToggleNavigation
}) {
  const { t } = useTranslation();

  return (
    <header className="teacher-topbar">
      <div className="teacher-topbar-left">
        <button
          type="button"
          className="teacher-nav-toggle"
          aria-label={t('teacher_shell_toggle_navigation')}
          aria-controls={sidebarId}
          aria-expanded={navigationExpanded}
          onClick={onToggleNavigation}
        >
          <i className="fa fa-bars" aria-hidden="true" />
        </button>
        {/* The home, the index route (#1584). */}
        <Link to="/" className="teacher-topbar-brand">
          <img src={ETHICAPP_LOGO_SRC} className="teacher-topbar-logo" alt="EthicApp" />
        </Link>
        {impersonating && (
          <form method="post" action={IMPERSONATION_STOP_PATH} className="teacher-admin-return-form">
            <button type="submit" className="btn btn-danger btn-sm teacher-admin-return">
              {t('back_to_management_console')}
            </button>
          </form>
        )}
      </div>

      <div className="teacher-topbar-actions">
        <ProfileLink profile={profile} avatarToken={avatarToken} />
        <a
          href={LOGOUT_PATH}
          className="teacher-logout-link"
          title={t('exitEthicapp')}
          aria-label={t('exitEthicapp')}
        >
          <i className="fa fa-sign-out" aria-hidden="true" />
        </a>
      </div>
    </header>
  );
}
