import { useCallback, useRef, useState } from 'react';
import { useLatest } from '../../dashboard/bar/useLatest.js';
import { followTarget } from '../../designs/designLinks.js';
import { useTimedNotice } from '../../designs/library/useTimedNotice.js';
import {
  NOTICE_TIMEOUT_MS,
  ROW_ACTION_KINDS,
  archiveChangeFailure,
  archiveChangeNotice,
  codeCopiedNotice,
  copyFailureNotice,
  noticeActionPlan,
  rowActionPlan
} from '../model/index.js';

const LOG_PREFIX = '[ActivitiesPage]';

/** The browser's clipboard, swapped in tests. */
export const activityClipboard = {
  writeText(text) {
    return window.navigator.clipboard.writeText(text);
  }
};

/**
 * The row actions of the Activities page and their notices (#1579, epic
 * #1503), as the AngularJS ActivityRowActionsService carries them out: each
 * entry's plan comes from rowActionPlan (model/rowActions.js), and this hook
 * does it.
 *
 * - `runAction(row, action)`: the visible action or a "⋯" entry. A disabled
 *   or unknown entry, or one on a row with an action running, does nothing.
 * - `copyCode(row)`: the code's own button, outside the busy rows.
 * - `notice`, `dismissNotice()`, `runNoticeAction(action)`: one notice at a
 *   time, for NOTICE_TIMEOUT_MS. "Deshacer" restores the activity just
 *   archived; "Ver Archivadas" and "Ver en Terminadas" call `showTab`.
 * - `busyIds`: the sessions with an archive change running.
 *
 * @param {object} options
 * @param {object} options.activitiesApi
 * @param {string} options.currentTab - The tab on screen, which decides the
 *   notice's tab link.
 * @param {(tab: string) => void} options.showTab
 * @param {(sessionId: number, archived: boolean) => void} options.onArchived
 *   - The flag the server stored.
 * @param {() => Promise<void>} options.onStale - The list no longer matches
 *   the server (409): load it again.
 * @param {(to: string) => void} options.navigate - The router's.
 */
export function useActivityRowActions({ activitiesApi, currentTab, showTab, onArchived, onStale, navigate }) {
  const { notice, showNotice, dismissNotice } = useTimedNotice(NOTICE_TIMEOUT_MS);
  const [busyIds, setBusyIds] = useState(() => new Set());
  // The sessions with an action running, read synchronously so a second
  // click does not repeat it.
  const running = useRef(new Set());
  const currentTabRef = useLatest(currentTab);

  const withBusy = useCallback(async (id, run) => {
    if (running.current.has(id)) {
      return;
    }
    running.current.add(id);
    setBusyIds(new Set(running.current));
    try {
      await run();
    } finally {
      running.current.delete(id);
      setBusyIds(new Set(running.current));
    }
  }, []);

  // Archives a finished activity or restores an archived one, and names it
  // in a notice, shown before the row stops being busy. A 409 means the list
  // was stale: it is loaded again, and the notice says why.
  const setArchived = useCallback(({ sessionId, title, archived }) => withBusy(sessionId, async () => {
    try {
      const stored = await activitiesApi.archive(sessionId, archived);
      onArchived(sessionId, stored.archived);
      showNotice(archiveChangeNotice({ sessionId, title, archived, currentTab: currentTabRef.current }));
    } catch (error) {
      const failure = archiveChangeFailure(error, archived);
      if (failure.reload) {
        console.warn(`${LOG_PREFIX} The server refused the archive change; reloading the activities.`, error?.code);
        await onStale();
      } else {
        console.error(`${LOG_PREFIX} Could not change the archived state.`, error);
      }
      showNotice(failure.notice);
    }
  }), [activitiesApi, currentTabRef, onArchived, onStale, showNotice, withBusy]);

  const copyCode = useCallback(async (row) => {
    if (!row?.code) {
      return;
    }
    try {
      await activityClipboard.writeText(row.code);
      showNotice(codeCopiedNotice());
    } catch (error) {
      console.error(`${LOG_PREFIX} Could not copy the code.`, error);
      showNotice(copyFailureNotice());
    }
  }, [showNotice]);

  const runAction = useCallback((row, action) => {
    if (!row || running.current.has(row.id)) {
      return;
    }
    const plan = rowActionPlan(row, action);
    if (plan?.kind === ROW_ACTION_KINDS.NAVIGATE) {
      followTarget(plan.target, navigate);
    } else if (plan?.kind === ROW_ACTION_KINDS.COPY_CODE) {
      copyCode(row);
    } else if (plan?.kind === ROW_ACTION_KINDS.SET_ARCHIVED) {
      setArchived(plan);
    }
  }, [copyCode, navigate, setArchived]);

  const runNoticeAction = useCallback((action) => {
    dismissNotice();
    const plan = noticeActionPlan(action);
    if (plan?.kind === ROW_ACTION_KINDS.SET_ARCHIVED) {
      setArchived(plan);
    } else if (plan?.kind === 'show-tab') {
      showTab(plan.tab);
    }
  }, [dismissNotice, setArchived, showTab]);

  return { notice, dismissNotice, busyIds, runAction, copyCode, runNoticeAction };
}
