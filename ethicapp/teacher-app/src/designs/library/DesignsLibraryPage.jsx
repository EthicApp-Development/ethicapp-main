import {
  DELETE_CHOICE_ARCHIVE,
  DELETE_CHOICE_DELETE,
  NOTICE_ACTION_EDIT_COPY,
  NOTICE_ACTION_SHOW_IN_MINE,
  NOTICE_ACTION_UNDO_ARCHIVE
} from '@ethicapp/teacher-helpers/design-action-feedback.js';
import {
  DESIGNS_TABS,
  DESIGNS_TAB_ARCHIVED,
  DESIGNS_TAB_MINE,
  DESIGNS_TAB_SHARED,
  ROW_ACTION_ARCHIVE,
  ROW_ACTION_DELETE,
  ROW_ACTION_DUPLICATE,
  ROW_ACTION_EDIT,
  ROW_ACTION_FIX,
  ROW_ACTION_RESTORE,
  ROW_ACTION_VIEW
} from '@ethicapp/teacher-helpers/designs-table.js';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { useTranslation } from '../../i18n/useTranslation.js';
import DesignLink from '../DesignLink.jsx';
import {
  designEditorTarget,
  designViewerTarget,
  followTarget,
  launchWizardTarget,
  newDesignTarget
} from '../designLinks.js';
import DeleteDesignDialog from './DeleteDesignDialog.jsx';
import DesignNotice from './DesignNotice.jsx';
import { DESIGNS_AREA_SERVICES } from './libraryServices.js';
import OwnDesignsSection from './OwnDesignsSection.jsx';
import SharedDesignsSection from './SharedDesignsSection.jsx';
import { useDesignsLibrary } from './useDesignsLibrary.js';
import { tabLinkPath, useLibraryQuery } from './useLibraryQuery.js';
import { useTimedNotice } from './useTimedNotice.js';
import './designs-library.scss';

const TAB_KEYS = Object.freeze({
  [DESIGNS_TAB_MINE]: 'designs_tab_mine',
  [DESIGNS_TAB_SHARED]: 'designs_tab_shared',
  [DESIGNS_TAB_ARCHIVED]: 'designs_tab_archived'
});

function LibraryTabs({ activeTab, counts, loaded }) {
  const { t } = useTranslation();

  // The tabs are links: the tab lives in the URL (`?tab=`), so a reload and
  // the browser's Back keep it.
  return (
    <nav className="designs-page-tabs" aria-label={t('designs_tabs_label')}>
      <ul className="nav nav-tabs">
        {DESIGNS_TABS.map((tab) => {
          const active = tab === activeTab;
          return (
            <li key={tab} className="nav-item">
              <Link
                to={tabLinkPath(tab)}
                className={`nav-link${active ? ' active' : ''}`}
                aria-current={active ? 'page' : undefined}
              >
                {t(TAB_KEYS[tab])}{' '}
                {loaded && <span className="designs-tab-count">{counts[tab]}</span>}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/**
 * The designs library (#1553, epic #1505) at /teacher/designs: the React
 * port of the AngularJS page `#!/designs` (DesignsPageController,
 * design.index.html, epic #966), which follows docs/design/designs-index/.
 * Its tabs are "My designs", "Shared by others" and "Archived", kept in the
 * URL with the search and status filter of "My designs".
 *
 * - `services`: the API modules (libraryServices.js), for tests.
 */
export default function DesignsLibraryPage({ services = DESIGNS_AREA_SERVICES }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const libraryQuery = useLibraryQuery();
  const { notice, showNotice, dismissNotice } = useTimedNotice();
  const library = useDesignsLibrary(services, showNotice);
  const [deleting, setDeleting] = useState(null);
  const { tab } = libraryQuery;
  const { loaded, loadFailed, tables, sharedRows, busyIds, actions } = library;

  const counts = {
    [DESIGNS_TAB_MINE]: tables.mine.length,
    [DESIGNS_TAB_SHARED]: tables.shared.length,
    [DESIGNS_TAB_ARCHIVED]: tables.archived.length
  };

  const runAction = (row, action) => {
    if (!action || action.disabled || busyIds.has(row.id)) {
      return;
    }
    switch (action.id) {
      case ROW_ACTION_EDIT:
      case ROW_ACTION_FIX:
        followTarget(designEditorTarget(row.id), navigate);
        break;
      case ROW_ACTION_VIEW:
        followTarget(designViewerTarget(row.id), navigate);
        break;
      case ROW_ACTION_DUPLICATE:
        actions.duplicate(row.id);
        break;
      case ROW_ACTION_ARCHIVE:
        actions.setArchived(row.id, true);
        break;
      case ROW_ACTION_RESTORE:
        actions.setArchived(row.id, false);
        break;
      case ROW_ACTION_DELETE:
        // Deleting asks first, and offers to archive instead unless the
        // design is archived already.
        setDeleting({ id: row.id, title: row.title, canArchive: row.design?.archived !== true });
        break;
      default:
        break;
    }
  };

  const chooseDelete = (choice) => {
    const { id } = deleting;
    setDeleting(null);
    if (choice === DELETE_CHOICE_ARCHIVE) {
      actions.setArchived(id, true);
    } else if (choice === DELETE_CHOICE_DELETE) {
      actions.remove(id);
    }
  };

  const runNoticeAction = (action) => {
    dismissNotice();
    if (action?.id === NOTICE_ACTION_EDIT_COPY) {
      followTarget(designEditorTarget(action.designId), navigate);
    } else if (action?.id === NOTICE_ACTION_SHOW_IN_MINE) {
      libraryQuery.selectTab(DESIGNS_TAB_MINE);
    } else if (action?.id === NOTICE_ACTION_UNDO_ARCHIVE) {
      actions.setArchived(action.designId, false);
    }
  };

  const ready = loaded && !loadFailed;

  return (
    <div className="designs-page">
      <header className="designs-page-head">
        <div className="designs-page-intro">
          <h2 className="designs-page-title h3">
            <i className="fa fa-paint-brush" aria-hidden="true" /> {t('designs_page_title')}
          </h2>
          <p className="designs-page-role">
            {t('designs_page_role')}{' '}
            <DesignLink target={launchWizardTarget()} className="designs-page-launch-link">
              {t('designs_page_launch_link')}{' '}<span aria-hidden="true">→</span>
            </DesignLink>
          </p>
        </div>
        <div className="designs-page-actions">
          <button type="button" className="btn btn-outline-secondary" onClick={() => libraryQuery.selectTab(DESIGNS_TAB_SHARED)}>
            <i className="fa-solid fa-download" aria-hidden="true" /> {t('designs_import_shared')}
          </button>
          <Link to={newDesignTarget().to} className="btn btn-primary">
            <i className="fa fa-plus" aria-hidden="true" /> {t('designs_new')}
          </Link>
        </div>
      </header>

      <LibraryTabs activeTab={tab} counts={counts} loaded={loaded} />

      <DesignNotice notice={notice} onAction={runNoticeAction} onDismiss={dismissNotice} />

      {!loaded && <p className="text-body-secondary">{t('loading')}</p>}
      {loaded && loadFailed && <div className="alert alert-danger">{t('designs_load_failed')}</div>}

      {ready && tab !== DESIGNS_TAB_SHARED && (
        <OwnDesignsSection
          key={tab}
          tab={tab}
          rows={tab === DESIGNS_TAB_ARCHIVED ? tables.archived : tables.mine}
          status={libraryQuery.status}
          query={libraryQuery.query}
          onStatusChange={libraryQuery.selectStatus}
          onQueryChange={libraryQuery.setQuery}
          onClearFilters={libraryQuery.clearFilters}
          busyIds={busyIds}
          onAction={runAction}
          onSharingChanged={(row, change) => actions.applySharingChange(row.id, change)}
          onNotice={showNotice}
          services={services}
        />
      )}
      {ready && tab === DESIGNS_TAB_SHARED && (
        <SharedDesignsSection rows={sharedRows} busyIds={busyIds} onImport={actions.importDesign} />
      )}

      {deleting && (
        <DeleteDesignDialog title={deleting.title} canArchive={deleting.canArchive} onChoice={chooseDelete} />
      )}
    </div>
  );
}
