import { useEffect, useMemo, useState } from 'react';
import { describeApiError } from '../api/apiErrors.js';
import { studentApi } from '../api/studentApi.js';
import { useI18n } from '@ethicapp/shared/i18n/i18nContext.js';
import { formatSessionDate, sessionStatusLabel } from '../utils/sessionFormat.js';
import {
  currentSessionListPage,
  nextSessionListPage,
  sessionListAnswer,
  sessionListPageKey,
  sessionListView
} from '../utils/sessionListState.js';

export default function SessionList({
  isAuthenticated,
  refreshKey,
  onSessionSelect,
  title,
  limit,
  enablePagination = false,
  pageSize = 10
}) {
  const { locale, t } = useI18n();
  // The last answer of GET sessions, tagged with its request: the list shows
  // it loading until the answer to the current request arrives
  // (utils/sessionListState.js).
  const [sessionsAnswer, setSessionsAnswer] = useState(null);
  const { sessions: joinedSessions, loading: loadingSessions, error: sessionsError } = sessionListView(
    sessionsAnswer,
    { isAuthenticated, refreshKey, t }
  );
  // The page chosen; a reload or another way of showing the list goes back
  // to the first page.
  const pageKey = sessionListPageKey({ refreshKey, isAuthenticated, limit, enablePagination, pageSize });
  const [pageState, setPageState] = useState({ key: pageKey, page: 1 });
  const currentPage = currentSessionListPage(pageState, pageKey);
  const setCurrentPage = (next) => setPageState((previous) => nextSessionListPage(previous, pageKey, next));

  const resolvedTitle = title || t('sessions.mySessions');

  useEffect(() => {
    if (!isAuthenticated) {
      return undefined;
    }

    let active = true;
    const request = { refreshKey, t };

    studentApi
      .get('sessions')
      .then(({ data }) => {
        if (active) {
          setSessionsAnswer(sessionListAnswer(request, { data }));
        }
      })
      .catch((error) => {
        if (active) {
          setSessionsAnswer(sessionListAnswer(request, {
            error: describeApiError(error, t, { fallbackKey: 'sessions.loadErrorFallback' })
          }));
        }
      });

    return () => {
      // An answer to an older request is dropped.
      active = false;
    };
  }, [isAuthenticated, refreshKey, t]);

  const sortedSessions = useMemo(() => {
    return [...joinedSessions].sort((a, b) => {
      const aTime = new Date(a?.time ?? 0).getTime();
      const bTime = new Date(b?.time ?? 0).getTime();

      if (aTime !== bTime) {
        return bTime - aTime;
      }

      return (b?.id ?? 0) - (a?.id ?? 0);
    });
  }, [joinedSessions]);

  const totalPages = enablePagination ? Math.max(1, Math.ceil(sortedSessions.length / pageSize)) : 1;
  const safePage = Math.min(currentPage, totalPages);

  const visibleSessions = useMemo(() => {
    if (enablePagination) {
      const start = (safePage - 1) * pageSize;
      return sortedSessions.slice(start, start + pageSize);
    }

    if (Number.isInteger(limit) && limit > 0) {
      return sortedSessions.slice(0, limit);
    }

    return sortedSessions;
  }, [enablePagination, safePage, pageSize, sortedSessions, limit]);

  return (
    <div className="card h-100 shadow-sm">
      <div className="card-body">
        <h2 className="h5 mb-3">{resolvedTitle}</h2>

        {!isAuthenticated && <p className="text-muted mb-0">{t('sessions.loginToView')}</p>}

        {isAuthenticated && loadingSessions ? <p className="text-muted mb-0">{t('sessions.loadingSessions')}</p> : null}

        {sessionsError ? (
          <div className="alert alert-danger py-2 mb-0" role="alert">
            {sessionsError}
          </div>
        ) : null}

        {!loadingSessions && isAuthenticated && !sessionsError ? (
          visibleSessions.length > 0 ? (
            <div className="d-flex flex-column gap-3">
              {visibleSessions.map((joinedSession) => (
                <article key={joinedSession.id} className="card nested-card shadow-sm border-1">
                  <button
                    type="button"
                    className="btn text-start w-100 p-0"
                    onClick={() => onSessionSelect?.(joinedSession.id)}
                  >
                    <div className="card-body">
                      <h3 className="h6 mb-1 d-flex align-items-center gap-2">
                        <i className="fa-solid fa-eye text-primary" aria-hidden="true" />
                        <span>{joinedSession.name ?? `${t('sessions.sessionFallbackName')} #${joinedSession.id}`}</span>
                      </h3>

                      <p className="mb-2 small text-secondary">{joinedSession.descr || t('sessions.noDescription')}</p>

                      <div className="small text-muted d-flex flex-wrap gap-2">
                        <span>{t('sessions.statusLabel')}: {sessionStatusLabel(joinedSession.status, t)}</span>
                        <span>{t('sessions.dateLabel')}: {formatSessionDate(joinedSession.time, locale, t)}</span>
                        <span>{t('sessions.codeLabel')}: {joinedSession.code}</span>
                      </div>
                    </div>
                  </button>
                </article>
              ))}
            </div>
          ) : (
            <p className="text-muted mb-0">{t('sessions.empty')}</p>
          )
        ) : null}

        {!loadingSessions && isAuthenticated && !sessionsError && enablePagination && totalPages > 1 ? (
          <nav aria-label={t('sessions.paginationLabel')} className="mt-4 d-flex justify-content-end">
            <ul className="pagination pagination-sm mb-0">
              <li className={`page-item ${safePage === 1 ? 'disabled' : ''}`}>
                <button
                  type="button"
                  className="page-link"
                  onClick={() => setCurrentPage((page) => Math.max(1, page - 1))}
                  aria-label={t('sessions.previousPage')}
                >
                  <span className="d-inline-flex align-items-center gap-2">
                    <i className="fa-solid fa-chevron-left" aria-hidden="true" />
                    <span>{t('sessions.previous')}</span>
                  </span>
                </button>
              </li>

              {Array.from({ length: totalPages }, (_, index) => {
                const pageNumber = index + 1;

                return (
                  <li key={pageNumber} className={`page-item ${safePage === pageNumber ? 'active' : ''}`}>
                    <button type="button" className="page-link" onClick={() => setCurrentPage(pageNumber)}>
                      {pageNumber}
                    </button>
                  </li>
                );
              })}

              <li className={`page-item ${safePage === totalPages ? 'disabled' : ''}`}>
                <button
                  type="button"
                  className="page-link"
                  onClick={() => setCurrentPage((page) => Math.min(totalPages, page + 1))}
                  aria-label={t('sessions.nextPage')}
                >
                  <span className="d-inline-flex align-items-center gap-2">
                    <span>{t('sessions.next')}</span>
                    <i className="fa-solid fa-chevron-right" aria-hidden="true" />
                  </span>
                </button>
              </li>
            </ul>
          </nav>
        ) : null}
      </div>
    </div>
  );
}
