import { useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { useTranslation } from '../../i18n/useTranslation.js';
import DesignLink from '../../designs/DesignLink.jsx';
import { followTarget, newDesignTarget } from '../../designs/designLinks.js';
import { useVisibleCount } from '../../designs/library/useVisibleCount.js';
import { casesLibraryTarget, newCaseTarget } from '../caseLinks.js';
import {
  CASES_PAGE_SIZE,
  CASES_TABS,
  CASES_TAB_SHARED,
  caseTabCounts,
  casesTabView
} from '../model/index.js';
import CasePublicationNoticeDialog from './CasePublicationNoticeDialog.jsx';
import CasesFeedback from './CasesFeedback.jsx';
import { CASES_LIBRARY_SERVICES } from './casesLibraryServices.js';
import { CASES_LIST_NOTICE_STATE } from './casesListLocation.js';
import CasesTabSection from './CasesTabSection.jsx';
import DeleteCaseDialog from './DeleteCaseDialog.jsx';
import SharedCasesSection from './SharedCasesSection.jsx';
import { useCaseActions } from './useCaseActions.js';
import { LIBRARY_STATES, useCasesLibrary } from './useCasesLibrary.js';
import { useCasesQuery } from './useCasesQuery.js';
import './cases-library.scss';

const TAB_KEYS = Object.freeze({
  mine: 'cases_tab_mine',
  shared: 'cases_tab_shared',
  archived: 'cases_tab_archived'
});

function CasesTabs({ activeTab, counts, loaded }) {
  const { t } = useTranslation();

  // The tabs are links: the tab lives in the URL (`?tab=`), so a reload and
  // the browser's Back keep it. A tab's link drops the filters.
  return (
    <nav className="cases-page-tabs" aria-label={t('cases_tabs_label')}>
      <ul className="nav nav-tabs">
        {CASES_TABS.map((tab) => {
          const active = tab === activeTab;
          return (
            <li key={tab} className={`nav-item cases-tab cases-tab-${tab}`}>
              <Link
                to={casesLibraryTarget({ tab }).to}
                className={`nav-link${active ? ' active' : ''}`}
                aria-current={active ? 'page' : undefined}
              >
                {t(TAB_KEYS[tab])}{' '}
                {loaded && <span className="cases-tab-count">{counts[tab]}</span>}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

// A notice that came with the navigation (returnToCasesList, from the case
// view after a delete), shown once: the router state is cleared, so a reload
// or Back does not show it again.
function useArrivalNotice(showNotice) {
  const location = useLocation();
  const navigate = useNavigate();
  const notice = location.state?.[CASES_LIST_NOTICE_STATE] ?? null;

  useEffect(() => {
    if (!notice) {
      return;
    }
    showNotice(notice);
    navigate({ pathname: location.pathname, search: location.search }, { replace: true, state: null });
  }, [notice, location.pathname, location.search, navigate, showNotice]);
}

/**
 * The case library (#1604, epic #1504) at /teacher/cases: the React port of
 * the AngularJS page `#!/cases` (CasesPageController, cases.index.html,
 * epic #1008), which follows docs/design/cases-index/. Its tabs are "My
 * cases", "Shared by others" and "Archived", kept in the URL with the
 * search and the status filter of "My cases" (useCasesQuery). Each row of
 * "My cases" and "Archived" has its sharing switch, one visible action and
 * a "⋯" menu; each row of "Shared by others" its import action. Every
 * action ends with a notice (useCaseActions), and so does the case view's
 * delete, which returns here (useArrivalNotice).
 *
 * - `services`: the API modules (casesLibraryServices.js), for tests.
 */
export default function CasesLibraryPage({ services = CASES_LIBRARY_SERVICES }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const casesQuery = useCasesQuery();
  const { tab, status, query } = casesQuery;
  // "Shared by others" keeps its search out of the URL, as the AngularJS
  // page did.
  const [sharedQuery, setSharedQuery] = useState('');
  const library = useCasesLibrary(services);
  const actions = useCaseActions({
    casesApi: services.casesApi,
    cases: library.cases,
    reload: library.reload,
    showTab: casesQuery.selectTab,
    navigate
  });
  useArrivalNotice(actions.showNotice);
  const shared = tab === CASES_TAB_SHARED;
  const [visibleCount, showMore] = useVisibleCount(`${tab}|${status}|${query}|${shared ? sharedQuery : ''}`, CASES_PAGE_SIZE);

  const view = useMemo(
    () => casesTabView(library.tables, tab, { status, query: shared ? sharedQuery : query, visibleCount }),
    [library.tables, tab, status, query, shared, sharedQuery, visibleCount]
  );
  const ready = library.state === LIBRARY_STATES.READY;

  return (
    <div className="cases-page">
      <header className="cases-page-head">
        <div className="cases-page-intro">
          <h2 className="cases-page-title h3">
            <i className="fa fa-book" aria-hidden="true" /> {t('cases_page_title')}
          </h2>
          <p className="cases-page-role">
            {t('cases_page_role')}{' '}
            <DesignLink target={newDesignTarget()} className="cases-page-design-link">
              {t('cases_page_design_link')}{' '}<span aria-hidden="true">→</span>
            </DesignLink>
          </p>
        </div>
        <div className="cases-page-actions">
          <button type="button" className="btn btn-outline-secondary cases-import-shared" onClick={() => casesQuery.selectTab(CASES_TAB_SHARED)}>
            <i className="fa-solid fa-download" aria-hidden="true" /> {t('cases_import_shared')}
          </button>
          <button type="button" className="btn btn-primary cases-new" onClick={() => followTarget(newCaseTarget(), navigate)}>
            <i className="fa fa-plus" aria-hidden="true" /> {t('cases_new')}
          </button>
        </div>
      </header>

      <CasesTabs activeTab={tab} counts={caseTabCounts(library.tables)} loaded={ready} />

      <CasesFeedback
        sharing={actions.sharing}
        notice={actions.notice}
        onNoticeAction={actions.runNoticeAction}
        onDismissNotice={actions.dismissNotice}
      />

      {library.state === LIBRARY_STATES.LOADING && <p className="text-body-secondary">{t('loading')}</p>}
      {library.state === LIBRARY_STATES.FAILED && <div className="alert alert-danger">{t('cases_load_failed')}</div>}

      {ready && !shared && (
        <CasesTabSection
          key={tab}
          view={view}
          query={query}
          onStatusChange={casesQuery.selectStatus}
          onQueryChange={casesQuery.setQuery}
          onClearFilters={casesQuery.clearFilters}
          onShowMore={showMore}
          busyIds={actions.busyIds}
          visibilityOf={actions.visibilityOf}
          onAction={actions.runAction}
          onToggleSharing={actions.toggleSharing}
        />
      )}
      {ready && shared && (
        <SharedCasesSection
          view={view}
          query={sharedQuery}
          onQueryChange={setSharedQuery}
          onShowMore={showMore}
          busyIds={actions.busyIds}
          onImport={actions.importCase}
        />
      )}

      {actions.deleting && (
        <DeleteCaseDialog
          caseId={actions.deleting.caseId}
          title={actions.deleting.title}
          canArchive={actions.deleting.canArchive}
          onChoice={actions.chooseDelete}
          casesApi={services.casesApi}
        />
      )}
      {actions.publishing && <CasePublicationNoticeDialog onChoice={actions.choosePublication} />}
    </div>
  );
}
