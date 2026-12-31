import { useState } from 'react';
import { Link, useLocation } from 'react-router';
import { useTranslation } from '../i18n/useTranslation.js';
import { INSTITUTION_LOGO_SRC, TEACHER_SECTIONS, activeSectionId, entryTarget } from './navigation.js';

function InstitutionLogo() {
  const { t } = useTranslation();
  const [missing, setMissing] = useState(false);

  if (missing) {
    return null;
  }

  return (
    <div className="teacher-institution-logo-slot">
      <img
        src={INSTITUTION_LOGO_SRC}
        alt={t('institution')}
        className="teacher-institution-logo"
        onError={() => setMissing(true)}
      />
    </div>
  );
}

function SectionLink({ section, active, onNavigate }) {
  const { t } = useTranslation();
  const label = t(section.labelKey);
  const target = entryTarget(section);
  const content = (
    <>
      <i className={section.iconClass} aria-hidden="true" />
      <span className="teacher-nav-label">{label}</span>
    </>
  );

  // An entry without a React route is a full navigation to /home#!<route>,
  // active on its React pages (`reactPages`). Every section has a React
  // route; the branch goes with the /home app (epic #1506).
  if (target.kind === 'angular') {
    return (
      <a
        href={target.href}
        title={label}
        className={active ? 'active' : undefined}
        aria-current={active ? 'page' : undefined}
      >
        {content}
      </a>
    );
  }

  return (
    <Link
      to={target.to}
      title={label}
      className={active ? 'active' : undefined}
      aria-current={active ? 'page' : undefined}
      onClick={onNavigate}
    >
      {content}
    </Link>
  );
}

/**
 * The sidebar of the AngularJS shell (home.ejs): the institution's logo and
 * the sections of the navigation map (navigation.js). `hidden` takes it out
 * of the keyboard order while it is off screen on narrow viewports.
 */
export default function TeacherSidebar({ id, hidden, onNavigate, sections = TEACHER_SECTIONS }) {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  const activeId = activeSectionId(sections, pathname);

  return (
    <aside className="teacher-sidebar" id={id} inert={hidden}>
      <InstitutionLogo />
      <nav aria-label={t('teacher_shell_navigation')}>
        <ul className="teacher-nav-list">
          {sections.map((section) => (
            <li key={section.id}>
              <SectionLink section={section} active={section.id === activeId} onNavigate={onNavigate} />
            </li>
          ))}
        </ul>
      </nav>
    </aside>
  );
}
