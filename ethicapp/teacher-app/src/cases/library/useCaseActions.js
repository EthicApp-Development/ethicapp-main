import { SHARE_SWITCH_FAILED, SHARE_SWITCH_SAVED, toggleCaseShareSwitch } from '@ethicapp/teacher-helpers/case-share-switch.js';
import { useCallback, useRef, useState } from 'react';
import { useLatest } from '../../dashboard/bar/useLatest.js';
import { followTarget } from '../../designs/designLinks.js';
import { useTimedNotice } from '../../designs/library/useTimedNotice.js';
import { caseEditorTarget } from '../caseLinks.js';
import {
  CASE_ACTION_KINDS,
  CASE_IMPORT_STATE_IMPORTABLE,
  DELETE_CHOICE_ARCHIVE,
  DELETE_CHOICE_DELETE,
  NOTICE_TIMEOUT_MS,
  NOTICE_TONE_DANGER,
  archiveFailureNotice,
  archiveNotice,
  caseActionPlan,
  caseNoticeActionPlan,
  caseTitle,
  caseVisibilityOutcome,
  deleteFailure,
  deleteNotice,
  duplicateFailureNotice,
  duplicateNotice,
  findCaseTitle,
  importFailure,
  importNotice,
  restoreFailureNotice,
  restoreNotice
} from '../model/index.js';

const LOG_PREFIX = '[CasesLibraryPage]';

// Long enough to read what a sharing change did to the designs that use the
// case, as the AngularJS page's toast.
export const SHARING_MESSAGE_TIMEOUT_MS = 12 * 1000;

const SAVE_FAILURE_NOTICE = Object.freeze({
  messageKey: 'ethical_cases_save_error',
  params: {},
  tone: NOTICE_TONE_DANGER,
  actions: []
});

function findCase(cases, id) {
  return [...cases.own, ...cases.archived].find((item) => item?.id === id) ?? null;
}

/**
 * The case library's actions and what they say (#1604, epic #1504), as the
 * AngularJS CasesPageController carried them out: each one's plan comes
 * from the case model (caseActionPlan, caseNoticeActionPlan), and this hook
 * does it, loads the lists again and shows its notice. The page stays on its
 * tab.
 *
 * - `runAction(row, action)`: the visible action or a "⋯" entry of a row of
 *   "My cases" or "Archived". "Edit", "Replace PDF", "View" and "New design
 *   with this case" navigate; "Duplicate" names the copy, "Duplicate to
 *   edit" opens it in the editor; "Archive" (with "Undo") and "Restore"; and
 *   "Delete", which asks first and may archive instead.
 * - `importCase(row)`: a row of "Shared by others" makes a private copy.
 * - `toggleSharing(row)`: the sharing switch, which asks before a case
 *   becomes public and says what the change did to the designs that use
 *   it.
 * - `notice`, `showNotice(notice)`, `dismissNotice()`,
 *   `runNoticeAction(action)`: one notice at a time, for NOTICE_TIMEOUT_MS; `sharing`, the sharing change's messages,
 *   for SHARING_MESSAGE_TIMEOUT_MS.
 * - `busyIds`: the cases with an action running; a second action on one of
 *   them does nothing.
 * - `visibilityOf(row)`: what the row's switch shows, the visibility being
 *   saved while the save runs.
 * - `deleting`, `chooseDelete(choice)`; `publishing`, `choosePublication(confirmed)`:
 *   the dialogs on screen and their answers.
 *
 * @param {object} options
 * @param {object} options.casesApi
 * @param {{ own: object[], shared: object[], archived: object[] }} options.cases
 *   - The lists on screen, for the titles.
 * @param {() => Promise<void>} options.reload - Loads the lists again.
 * @param {(tab: string) => void} options.showTab - "View in My cases".
 * @param {(to: string) => void} options.navigate - The router's.
 */
export function useCaseActions({ casesApi, cases, reload, showTab, navigate }) {
  const { notice, showNotice, dismissNotice } = useTimedNotice(NOTICE_TIMEOUT_MS);
  const { notice: sharing, showNotice: showSharing } = useTimedNotice(SHARING_MESSAGE_TIMEOUT_MS);
  const [busyIds, setBusyIds] = useState(() => new Set());
  const [savingVisibility, setSavingVisibility] = useState(() => new Map());
  const [deleting, setDeleting] = useState(null);
  const [publishing, setPublishing] = useState(null);
  // The cases with an action running, read synchronously so a second click
  // does not repeat it.
  const running = useRef(new Set());
  const casesRef = useLatest(cases);
  const deletingRef = useLatest(deleting);
  const publishingRef = useLatest(publishing);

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

  const showSaving = useCallback((id, visibility) => {
    setSavingVisibility((current) => {
      const next = new Map(current);
      if (visibility === null) {
        next.delete(id);
      } else {
        next.set(id, visibility);
      }
      return next;
    });
  }, []);

  // The dialogs answer through a promise, so each flow reads as the
  // AngularJS one did.
  const askDelete = useCallback((dialog) => new Promise((resolve) => setDeleting({ ...dialog, resolve })), []);
  const askPublication = useCallback(() => new Promise((resolve) => setPublishing({ resolve })), []);

  const chooseDelete = useCallback((choice) => {
    deletingRef.current?.resolve(choice);
    setDeleting(null);
  }, [deletingRef]);

  const choosePublication = useCallback((confirmed) => {
    publishingRef.current?.resolve(confirmed === true);
    setPublishing(null);
  }, [publishingRef]);

  // "Duplicate" names the copy, with "Edit copy"; "Duplicate to edit", for
  // a case in use, opens the copy in the editor.
  const duplicate = useCallback(async ({ caseId, thenEdit }) => {
    let copy;
    try {
      copy = await casesApi.duplicate(caseId);
    } catch (error) {
      console.error(`${LOG_PREFIX} Could not duplicate the case.`, error);
      showNotice(duplicateFailureNotice());
      return;
    }
    await reload();
    if (thenEdit) {
      if (copy?.id) {
        followTarget(caseEditorTarget(copy.id), navigate);
      }
      return;
    }
    showNotice(duplicateNotice(copy?.id, caseTitle(copy) || findCaseTitle(casesRef.current.own, copy?.id)));
  }, [casesApi, casesRef, navigate, reload, showNotice]);

  // "Archive" names the case, with "Undo"; "Restore" names it too. "Undo"
  // has no title: the case is named from the lists.
  const setArchived = useCallback(async ({ caseId, title, archived }) => {
    const name = caseTitle(findCase(casesRef.current, caseId)) || title || '';
    try {
      await casesApi.setArchived(caseId, archived);
    } catch (error) {
      console.error(`${LOG_PREFIX} Could not change the archived state.`, error);
      showNotice(archived ? archiveFailureNotice() : restoreFailureNotice());
      return;
    }
    await reload();
    showNotice(archived ? archiveNotice(caseId, name) : restoreNotice(name));
  }, [casesApi, casesRef, reload, showNotice]);

  // Deleting asks first, and offers to archive instead unless the case is
  // archived already. A coded refusal means the lists were stale: they are
  // loaded again, so the row says why or the case leaves the list.
  const deleteCase = useCallback(async ({ caseId, title }) => {
    const archivedCase = casesRef.current.archived.some((item) => item?.id === caseId);
    const choice = await askDelete({ caseId, title, canArchive: !archivedCase });
    if (choice === DELETE_CHOICE_ARCHIVE) {
      await setArchived({ caseId, title, archived: true });
      return;
    }
    if (choice !== DELETE_CHOICE_DELETE) {
      return;
    }
    try {
      await casesApi.remove(caseId);
    } catch (error) {
      console.error(`${LOG_PREFIX} Could not delete the case.`, error);
      const failure = deleteFailure(error);
      showNotice(failure.notice);
      if (failure.reload) {
        await reload();
      }
      return;
    }
    await reload();
    showNotice(deleteNotice(title));
  }, [askDelete, casesApi, casesRef, reload, setArchived, showNotice]);

  const runPlan = useCallback((plan) => {
    switch (plan?.kind) {
      case CASE_ACTION_KINDS.NAVIGATE:
        followTarget(plan.target, navigate);
        break;
      case CASE_ACTION_KINDS.DUPLICATE:
        withBusy(plan.caseId, () => duplicate(plan));
        break;
      case CASE_ACTION_KINDS.SET_ARCHIVED:
        withBusy(plan.caseId, () => setArchived(plan));
        break;
      case CASE_ACTION_KINDS.DELETE:
        withBusy(plan.caseId, () => deleteCase(plan));
        break;
      case CASE_ACTION_KINDS.SHOW_TAB:
        showTab(plan.tab);
        break;
      default:
        break;
    }
  }, [deleteCase, duplicate, navigate, setArchived, showTab, withBusy]);

  const runAction = useCallback((row, action) => {
    if (!row || running.current.has(row.id)) {
      return;
    }
    runPlan(caseActionPlan(row, action));
  }, [runPlan]);

  // "Edit copy" opens the copy in the editor, "View in My cases" opens that
  // tab, and "Undo" restores the case just archived.
  const runNoticeAction = useCallback((action) => {
    dismissNotice();
    runPlan(caseNoticeActionPlan(action));
  }, [dismissNotice, runPlan]);

  // "Shared by others" (#1016): a case the teacher has not imported becomes
  // a private, editable copy in "My cases"; the row turns "Imported · View
  // copy" and a notice names the copy. A case that stopped being shared
  // leaves the list.
  const importCase = useCallback((row) => {
    if (row?.importState !== CASE_IMPORT_STATE_IMPORTABLE) {
      return;
    }
    withBusy(row.id, async () => {
      let copy;
      try {
        copy = await casesApi.importCase(row.id);
      } catch (error) {
        const failure = importFailure(error);
        showNotice(failure.notice);
        if (failure.reload) {
          await reload();
        } else {
          console.error(`${LOG_PREFIX} Could not import the case.`, error);
        }
        return;
      }
      await reload();
      showNotice(importNotice(copy?.id, caseTitle(copy) || findCaseTitle(casesRef.current.own, copy?.id)));
    });
  }, [casesApi, casesRef, reload, showNotice, withBusy]);

  // The sharing switch (#939, #1013), through case-share-switch.js, which
  // asks before a publication and writes the visibility into the case it
  // gets: it gets a copy. The switch shows the new visibility while the
  // save runs. A saved change says what it did to the designs that use the
  // case (#934, #939).
  const toggleSharing = useCallback((row) => {
    if (!row || row.sharing?.disabled) {
      return;
    }
    withBusy(row.id, async () => {
      try {
        const { outcome, previousVisibility, result, error } = await toggleCaseShareSwitch({ ...row.caseItem }, {
          confirm: askPublication,
          updateVisibility: (caseId, visibility) => {
            showSaving(caseId, visibility);
            return casesApi.updateVisibility(caseId, visibility);
          }
        });
        if (outcome === SHARE_SWITCH_SAVED) {
          const { messages } = caseVisibilityOutcome(result, previousVisibility);
          if (messages.length > 0) {
            showSharing({ messages });
          }
          await reload();
        } else if (outcome === SHARE_SWITCH_FAILED) {
          console.error(`${LOG_PREFIX} Could not change the case's visibility.`, error);
          showNotice(SAVE_FAILURE_NOTICE);
        }
      } finally {
        showSaving(row.id, null);
      }
    });
  }, [askPublication, casesApi, reload, showNotice, showSaving, showSharing, withBusy]);

  const visibilityOf = useCallback((row) => (
    savingVisibility.has(row.id) ? savingVisibility.get(row.id) : row.caseItem?.visibility
  ), [savingVisibility]);

  return {
    notice,
    showNotice,
    dismissNotice,
    runNoticeAction,
    sharing,
    busyIds,
    visibilityOf,
    runAction,
    importCase,
    toggleSharing,
    deleting,
    chooseDelete,
    publishing,
    choosePublication
  };
}
