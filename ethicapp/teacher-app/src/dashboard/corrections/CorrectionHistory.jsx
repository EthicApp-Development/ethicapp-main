import { useCallback, useId, useMemo, useRef, useState } from 'react';
import { correctionHistoryEntries } from '@ethicapp/teacher-helpers/activity-corrections-view.js';
import { createActivityDateFormatter } from '@ethicapp/teacher-helpers/activity-dates.js';
import { isRestart } from '@ethicapp/teacher-helpers/phase-transition-sync.js';
import { useTranslation } from '../../i18n/useTranslation.js';
import { ACTIVITY_NOTICES } from '../state/activityStore.js';
import { useActivityNotice, useActivitySnapshot } from '../state/hooks.js';
import { selectDesign } from '../state/selectors.js';
import { correctionsApi } from './correctionsApi.js';
import './corrections.scss';

/**
 * The history of changes, read from GET /activities/:sid/corrections when
 * `load()` is called; only the latest read counts. `{ history, loading,
 * failed, load }`, `history` being `{ items, restarts }` once read.
 */
function useCorrectionHistory(store, api) {
  const [read, setRead] = useState({ history: null, loading: false, failed: false });
  const requestRef = useRef(0);

  const load = useCallback(async () => {
    const request = ++requestRef.current;
    setRead((current) => ({ ...current, loading: true }));
    const outcome = await api.readHistory(store.sessionId);
    if (request !== requestRef.current) {
      return;
    }
    setRead((current) => ({
      history: outcome.ok ? outcome.data : current.history,
      loading: false,
      failed: !outcome.ok
    }));
  }, [api, store]);

  return { ...read, load };
}

function HistoryEntry({ entry, dates }) {
  const { t } = useTranslation();
  const label = dates.label(entry.time, { withTime: true });

  return (
    <li className="correction-history-entry">
      <time className="correction-history-time text-body-secondary" dateTime={entry.time ?? undefined} title={dates.full(entry.time) || undefined}>
        {label?.key ? t(label.key, label.params) : label?.text ?? '—'}
      </time>
      {entry.kind === 'revision' && (
        <span>
          <i className="fa-solid fa-pen-to-square me-1" aria-hidden="true" />
          {entry.item
            ? t('corrections_history_revision', { phase: entry.phaseNumber, item: entry.item.number, revision: entry.revision })
            : t('corrections_history_revision_removed_item', { phase: entry.phaseNumber, revision: entry.revision })}
          {entry.superseded && <span className="dashboard-chip ms-1">{t('corrections_history_superseded')}</span>}
        </span>
      )}
      {entry.kind === 'restart' && (
        <span>
          <i className="fa-solid fa-rotate-left me-1" aria-hidden="true" />
          {t(entry.structuralCorrection ? 'corrections_history_restart_structural' : 'corrections_history_restart',
            { phase: entry.phaseNumber })}
          <span className="text-body-secondary ms-1">
            {t('corrections_history_restart_counts', {
              superseded: entry.supersededInstances,
              rooms: entry.closedRooms,
              jobs: entry.cancelledJobs
            })}
          </span>
        </span>
      )}
      {entry.reason && <span className="correction-history-reason">{`“${entry.reason}”`}</span>}
    </li>
  );
}

/**
 * "Changes during the activity" at the end of the Diseño tab (#1534, epic
 * #1502), the history section of the AngularJS activity-design component:
 * every change of an item's text (a revision) and every restart, newest
 * first (correctionHistoryEntries), each with its date in the page's
 * language and its note.
 *
 * It is collapsed and read when first expanded, can be refreshed, and is
 * read again after each change or restart the dashboard follows, from this
 * dashboard or another one, once it was read.
 */
export default function CorrectionHistory({ store, api = correctionsApi }) {
  const { t, locale } = useTranslation();
  const bodyId = useId();
  const state = useActivitySnapshot(store);
  const design = selectDesign(state);
  const [open, setOpen] = useState(false);
  const { history, loading, failed, load } = useCorrectionHistory(store, api);
  const dates = useMemo(() => createActivityDateFormatter({ uiLanguage: locale }), [locale]);
  const entries = useMemo(() => (history ? correctionHistoryEntries(history, design) : []), [history, design]);

  // Read once read, or open: an open section shows it at once, a collapsed
  // one when it opens.
  const readAgain = useCallback(() => {
    if (history || open) {
      load();
    }
  }, [history, open, load]);
  useActivityNotice(store, ACTIVITY_NOTICES.ITEMS_CORRECTED, readAgain);
  useActivityNotice(store, ACTIVITY_NOTICES.PHASE_TRANSITION, (notice) => {
    if (isRestart(notice)) {
      readAgain();
    }
  });

  // Expands or collapses the history; it is read the first time it opens.
  const toggle = () => {
    const opening = !open;
    setOpen(opening);
    if (opening && !history && !loading) {
      load();
    }
  };

  return (
    <section className="correction-history" aria-label={t('corrections_history_title')}>
      <div className="correction-history-heading">
        <button
          type="button"
          className="btn btn-link correction-history-toggle"
          aria-controls={bodyId}
          aria-expanded={open ? 'true' : 'false'}
          onClick={toggle}
        >
          <i className={`fa-solid ${open ? 'fa-chevron-down' : 'fa-chevron-right'} me-1`} aria-hidden="true" />
          {t('corrections_history_title')}
        </button>
        {open && (
          <button type="button" className="btn btn-outline-secondary btn-sm" disabled={loading} onClick={load}>
            <i className="fa-solid fa-rotate me-1" aria-hidden="true" />
            {t('corrections_history_refresh')}
          </button>
        )}
      </div>
      {open && (
        <div id={bodyId} className="correction-history-body">
          {loading && !history && <p className="text-body-secondary" role="status">{t('loading')}</p>}
          {failed && <div className="alert alert-danger" role="alert">{t('corrections_history_failed')}</div>}
          {history && entries.length === 0 && (
            <p className="text-body-secondary">{t('corrections_history_empty')}</p>
          )}
          {entries.length > 0 && (
            <ul className="correction-history-list list-unstyled">
              {entries.map((entry) => <HistoryEntry key={entry.id} entry={entry} dates={dates} />)}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
