import { useTranslation } from '../i18n/useTranslation.js';
import { ACTIVITIES_PAGE_SERVICES } from '../activities/list/activitiesPageServices.js';
import HomeActivities from './HomeActivities.jsx';
import HomeCards from './HomeCards.jsx';
import '../activities/list/activities-page.scss';
import './teacher-home.scss';

/**
 * The teacher's home (#1584, epic #1503) at /teacher/, where sign-in lands:
 * the React port of the AngularJS home `#!/` (home.html, epic #1093), which
 * follows docs/design/teacher-home/. The title "Taller del Docente" and its
 * intro, the launcher's six cards, then the ongoing and recently finished
 * activities.
 *
 * - `services`: the API modules (activitiesPageServices.js), for tests.
 */
export default function TeacherHomePage({ services = ACTIVITIES_PAGE_SERVICES }) {
  const { t } = useTranslation();

  return (
    <div className="teacher-home">
      <header className="teacher-home-head">
        <h2 className="teacher-home-title h3">
          <i className="fa fa-home" aria-hidden="true" /> {t('teacher_workbench')}
        </h2>
        <p className="teacher-home-intro">{t('teacher_workbench_intro')}</p>
      </header>

      <HomeCards />
      <HomeActivities services={services} />
    </div>
  );
}
