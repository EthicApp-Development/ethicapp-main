import { useMemo } from 'react';
import { Link, useNavigate } from 'react-router';
import { useTranslation } from '../../i18n/useTranslation.js';
import DesignLink from '../../designs/DesignLink.jsx';
import { designsLibraryTarget } from '../../designs/designLinks.js';
import { useVisibleCount } from '../../designs/library/useVisibleCount.js';
import {
  ACTIVITIES_PAGE_SIZE,
  ACTIVITY_TABS,
  ACTIVITY_TAB_ONGOING,
  activitiesPageTarget,
  activitiesTabView,
  activityLaunchTarget,
  activityTabCounts,
  activityTables,
  hasNoActivities
} from '../model/index.js';
import ActivitiesEmptyPage from './ActivitiesEmptyPage.jsx';
import { ACTIVITIES_PAGE_SERVICES } from './activitiesPageServices.js';
import ActivitiesTabSection from './ActivitiesTabSection.jsx';
import ActivityNotice from './ActivityNotice.jsx';
import { useActivitiesList, LIST_STATES } from './useActivitiesList.js';
import { useActivitiesQuery } from './useActivitiesQuery.js';
import { useActivityRowActions } from './useActivityRowActions.js';
import './activities-page.scss';

const TAB_KEYS = Object.freeze({
  ongoing: 'activities_tab_ongoing',
  finished: 'activities_tab_finished',
  archived: 'activities_tab_archived'
});

function ActivitiesTabs({ activeTab, counts, loaded }) {
  const { t } = useTranslation();

  // The tabs are links: the tab lives in the URL (`?tab=`), so a reload and
  // the browser's Back keep it. A tab's link drops the filters.
  return (
    <nav className="activities-page-tabs" aria-label={t('activities_tabs_label')}>
      <ul className="nav nav-tabs">
        {ACTIVITY_TABS.map((tab) => {
          const active = tab === activeTab;
          return (
            <li key={tab} className="nav-item">
              <Link
                to={activitiesPageTarget({ tab }).to}
                className={`nav-link${active ? ' active' : ''}`}
                aria-current={active ? 'page' : undefined}
              >
                {t(TAB_KEYS[tab])}{' '}
                {loaded && <span className="activities-tab-count">{counts[tab]}</span>}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

function LoadFailed({ onRetry }) {
  const { t } = useTranslation();

  return (
    <div className="alert alert-danger activities-load-failed" role="alert">
      <span>{t('activities_load_failed')}</span>
      <button type="button" className="btn btn-outline-danger btn-sm" onClick={onRetry}>
        {t('activities_load_retry')}
      </button>
    </div>
  );
}

/**
 * The Activities page (#1579, epic #1503) at /teacher/activities: the React
 * port of the AngularJS page `#!/activities` (ActivitiesPageController,
 * activity.index.html, epic #1046), which follows
 * docs/design/activities-index/. Its tabs are "En curso", "Terminadas" and
 * "Archivadas", kept in the URL with the search and the status filter of
 * "En curso" (useActivitiesQuery). Each row has one visible action and a
 * "⋯" menu, whose notices follow (useActivityRowActions). A teacher with no
 * activities sees the empty page in place of "En curso"; a failed load shows
 * its own message with a retry.
 *
 * - `services`: the API modules (activitiesPageServices.js), for tests.
 */
export default function ActivitiesPage({ services = ACTIVITIES_PAGE_SERVICES }) {
  const { t, locale } = useTranslation();
  const navigate = useNavigate();
  const activitiesQuery = useActivitiesQuery();
  const { tab, status, query } = activitiesQuery;
  const list = useActivitiesList(services);
  const actions = useActivityRowActions({
    activitiesApi: services.activitiesApi,
    currentTab: tab,
    showTab: activitiesQuery.selectTab,
    onArchived: list.setArchived,
    onStale: list.reload,
    navigate
  });
  const [visibleCount, showMore] = useVisibleCount(`${tab}|${status}|${query}`, ACTIVITIES_PAGE_SIZE);

  // Built again when the language changes, so every date follows it.
  const tables = useMemo(() => activityTables(list.activities, { uiLanguage: locale }), [list.activities, locale]);
  const view = useMemo(
    () => activitiesTabView(tables, tab, { status, query, visibleCount }),
    [tables, tab, status, query, visibleCount]
  );
  const ready = list.state === LIST_STATES.READY;
  const showEmptyPage = ready && tab === ACTIVITY_TAB_ONGOING && hasNoActivities(tables);

  return (
    <div className="activities-page">
      <header className="activities-page-head">
        <div className="activities-page-intro">
          <h2 className="activities-page-title h3">
            <i className="fa-solid fa-drum" aria-hidden="true" /> {t('activities_page_title')}
          </h2>
          <p className="activities-page-role">
            {t('activities_page_role')}{' '}
            <DesignLink target={designsLibraryTarget()} className="activities-page-design-link">
              {t('activities_page_design_link')}{' '}<span aria-hidden="true">→</span>
            </DesignLink>
          </p>
        </div>
        <div className="activities-page-actions">
          <DesignLink target={activityLaunchTarget()} className="btn btn-primary">
            <i className="fa fa-rocket" aria-hidden="true" /> {t('activities_launch')}
          </DesignLink>
        </div>
      </header>

      <ActivitiesTabs activeTab={tab} counts={activityTabCounts(tables)} loaded={ready} />

      <ActivityNotice notice={actions.notice} onAction={actions.runNoticeAction} onDismiss={actions.dismissNotice} />

      {list.state === LIST_STATES.LOADING && <p className="text-body-secondary">{t('loading')}</p>}
      {list.state === LIST_STATES.FAILED && <LoadFailed onRetry={list.retry} />}

      {showEmptyPage && <ActivitiesEmptyPage showDesignStep={list.showDesignStep} />}
      {ready && !showEmptyPage && (
        <ActivitiesTabSection
          key={tab}
          view={view}
          query={query}
          onStatusChange={activitiesQuery.selectStatus}
          onQueryChange={activitiesQuery.setQuery}
          onClearFilters={activitiesQuery.clearFilters}
          onShowMore={showMore}
          busyIds={actions.busyIds}
          onAction={actions.runAction}
          onCopyCode={actions.copyCode}
        />
      )}
    </div>
  );
}
