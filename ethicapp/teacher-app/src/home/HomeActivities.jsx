import { useId, useMemo } from 'react';
import { useNavigate } from 'react-router';
import { useTranslation } from '../i18n/useTranslation.js';
import DesignLink from '../designs/DesignLink.jsx';
import { followTarget } from '../designs/designLinks.js';
import {
  ACTIVITY_TAB_FINISHED,
  ACTIVITY_TAB_ONGOING,
  activitiesPageTarget,
  activityLaunchTarget,
  activityTables,
  homeActivitySections,
  homeActivityTargets,
  tableColumns
} from '../activities/model/index.js';
import ActivitiesEmptyPage from '../activities/list/ActivitiesEmptyPage.jsx';
import ActivitiesLoadFailed from '../activities/list/ActivitiesLoadFailed.jsx';
import ActivitiesTable from '../activities/list/ActivitiesTable.jsx';
import ActivityNotice from '../activities/list/ActivityNotice.jsx';
import { LIST_STATES, useActivitiesList } from '../activities/list/useActivitiesList.js';
import { useActivityRowActions } from '../activities/list/useActivityRowActions.js';

/** "Mostrando n de m" and "Ver las n … →" below a section's table. */
function SectionFooter({ shown, total, viewAllKey, target }) {
  const { t } = useTranslation();

  return (
    <div className="activities-table-footer">
      <span>{t('activities_showing', { shown, total })}</span>
      <DesignLink target={target} className="home-activities-view-all">
        {t(viewAllKey, { count: total })}&nbsp;<span aria-hidden="true">→</span>
      </DesignLink>
    </div>
  );
}

function OngoingCounts({ ongoing, links }) {
  const { t } = useTranslation();
  const countTitle = t(ongoing.countTitleKey, { count: ongoing.total });

  return (
    <span className="home-activities-counts">
      <DesignLink target={links.ongoing} className="home-activities-count" title={countTitle} aria-label={countTitle}>
        {ongoing.total}
      </DesignLink>
      {ongoing.notStarted > 0 && (
        <span>
          {' · '}
          <DesignLink target={links.notStarted} className="home-activities-count home-activities-count-not-started">
            {t('activities_filter_not_started')} {ongoing.notStarted}
          </DesignLink>
        </span>
      )}
    </span>
  );
}

/**
 * The home's activities (#1584, epic #1503), the React port of the AngularJS
 * home's (HomeActivitiesController and home.html, epic #1093):
 * "Actividades en curso", the five newest activities that are not finished,
 * and "Terminadas recientemente", the three newest finished ones, in the
 * Activities page's table with its row actions and notices
 * (src/activities/list/), and counts and links to that page.
 *
 * A teacher with no activities sees the Activities page's empty page; one
 * with activities but none in progress sees one line with "Lanzar
 * actividad"; the finished section is left out when there are no finished
 * activities. A failed load has its own message with a retry, where the
 * AngularJS catalog answered an empty list.
 *
 * - `services`: `{ activitiesApi, designsApi }`, as the Activities page
 *   takes them (activitiesPageServices.js).
 */
export default function HomeActivities({ services }) {
  const { t, locale } = useTranslation();
  const navigate = useNavigate();
  const ongoingTitleId = useId();
  const finishedTitleId = useId();
  const list = useActivitiesList(services);
  // The home is not a tab of Actividades. As on the AngularJS home, its rows
  // count as Terminadas: after archiving, the notice offers "Ver Archivadas",
  // which opens that tab of the Activities page; after "Deshacer" the
  // activity is back in the finished section, so no "Ver en Terminadas".
  const actions = useActivityRowActions({
    activitiesApi: services.activitiesApi,
    currentTab: ACTIVITY_TAB_FINISHED,
    showTab: (tab) => followTarget(activitiesPageTarget({ tab }), navigate),
    onArchived: list.setArchived,
    onStale: list.reload,
    navigate
  });

  // Built again when the language changes, so every date follows it.
  const sections = useMemo(
    () => homeActivitySections(activityTables(list.activities, { uiLanguage: locale })),
    [list.activities, locale]
  );
  const links = homeActivityTargets();
  const ready = list.state === LIST_STATES.READY;
  const { ongoing, finished } = sections;
  const rowProps = { busyIds: actions.busyIds, onAction: actions.runAction, onCopyCode: actions.copyCode };

  return (
    <div className="home-activities">
      <section className="home-activities-section home-activities-ongoing" aria-labelledby={ongoingTitleId}>
        <div className="home-activities-head">
          <h3 id={ongoingTitleId} className="home-activities-title">{t('home_activities_ongoing_title')}</h3>
          {ready && ongoing.total > 0 && (
            <>
              <OngoingCounts ongoing={ongoing} links={links} />
              <p className="activities-table-order home-activities-order">{t('activities_order_newest')}</p>
            </>
          )}
        </div>

        {list.state === LIST_STATES.LOADING && <p className="text-body-secondary">{t('loading')}</p>}
        {list.state === LIST_STATES.FAILED && <ActivitiesLoadFailed onRetry={list.retry} />}

        {ready && sections.hasNoActivities && <ActivitiesEmptyPage showDesignStep={list.showDesignStep} />}

        {ready && !sections.hasNoActivities && ongoing.total === 0 && (
          <div className="home-activities-none">
            <span>{t('activities_empty_ongoing')}</span>
            <DesignLink target={activityLaunchTarget()} className="btn btn-primary btn-sm">
              <i className="fa fa-rocket" aria-hidden="true" /> {t('activities_launch')}
            </DesignLink>
          </div>
        )}

        {ready && ongoing.total > 0 && (
          <>
            <ActivitiesTable
              tab={ACTIVITY_TAB_ONGOING}
              columns={tableColumns(ACTIVITY_TAB_ONGOING)}
              rows={ongoing.rows}
              captionKey="home_activities_ongoing_title"
              {...rowProps}
            />
            <SectionFooter
              shown={ongoing.rows.length}
              total={ongoing.total}
              viewAllKey={ongoing.viewAllKey}
              target={links.ongoing}
            />
          </>
        )}
      </section>

      {ready && finished.total > 0 && (
        <section className="home-activities-section home-activities-finished" aria-labelledby={finishedTitleId}>
          <div className="home-activities-head">
            <h3 id={finishedTitleId} className="home-activities-title">{t('home_activities_finished_title')}</h3>
            <span className="home-activities-counts">
              <DesignLink
                target={links.finished}
                className="home-activities-count"
                title={t(finished.viewAllKey, { count: finished.total })}
                aria-label={t(finished.viewAllKey, { count: finished.total })}
              >
                {finished.total}
              </DesignLink>
            </span>
          </div>
          <ActivitiesTable
            tab={ACTIVITY_TAB_FINISHED}
            columns={tableColumns(ACTIVITY_TAB_FINISHED)}
            rows={finished.rows}
            captionKey="home_activities_finished_title"
            {...rowProps}
          />
          <SectionFooter
            shown={finished.rows.length}
            total={finished.total}
            viewAllKey={finished.viewAllKey}
            target={links.finished}
          />
        </section>
      )}

      <ActivityNotice notice={actions.notice} onAction={actions.runNoticeAction} onDismiss={actions.dismissNotice} />
    </div>
  );
}
