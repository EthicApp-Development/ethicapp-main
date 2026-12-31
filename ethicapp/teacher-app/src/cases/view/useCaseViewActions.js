import { useCallback, useRef, useState } from 'react';
import { useLatest } from '../../dashboard/bar/useLatest.js';
import { followTarget } from '../../designs/designLinks.js';
import { useTimedNotice } from '../../designs/library/useTimedNotice.js';
import { caseEditorTarget } from '../caseLinks.js';
import { returnToCasesList } from '../library/casesListLocation.js';
import {
  CASE_ACTION_KINDS,
  DELETE_CHOICE_ARCHIVE,
  DELETE_CHOICE_DELETE,
  NOTICE_TIMEOUT_MS,
  NOTICE_TONE_DANGER,
  NOTICE_TONE_SUCCESS,
  caseActionPlan,
  caseTitle,
  deleteFailure,
  deleteNotice,
  importFailure
} from '../model/index.js';
import { loadOwnCases } from './useCaseView.js';

const LOG_PREFIX = '[CaseViewPage]';

/**
 * A notice of the view, in the shape of the case model's notices
 * (caseNotices.js), which CasesFeedback draws.
 * @param {string} messageKey
 * @param {{ params?: object, tone?: string }} [options]
 */
export function caseViewNotice(messageKey, { params = {}, tone = NOTICE_TONE_SUCCESS } = {}) {
  return { messageKey, params, tone, actions: [] };
}

function failure(messageKey) {
  return caseViewNotice(messageKey, { tone: NOTICE_TONE_DANGER });
}

/**
 * The case view's actions and what they say (#1606, epic #1504), as the
 * AngularJS CaseViewController carried them out; each one's plan comes from
 * the case model (caseActionPlan):
 *
 * - "Edit", "Replace PDF" and "New design with this case" navigate
 *   (caseLinks.js decides whether the editor is React or AngularJS);
 * - "Duplicate" stays and says so; "Duplicate to edit", for a case in use,
 *   opens the copy in the editor;
 * - "Archive" and "Restore" stay, change the case on screen and say so;
 * - "Import", for another teacher's shared case, makes the teacher's copy,
 *   then the view offers "Imported · View copy";
 * - "Delete" asks first (DeleteCaseDialog, which may archive instead), then
 *   returns to the library as the teacher left it, which says the case was
 *   deleted. A coded refusal says why and loads the view again, so its menu
 *   shows the reason.
 *
 * One action at a time: `busy` is true while one runs, and another does
 * nothing. `notice`, `showNotice(notice)` and `dismissNotice()`: one notice
 * at a time, for NOTICE_TIMEOUT_MS. `deleting` and `chooseDelete(choice)`:
 * the delete dialog on screen and its answer.
 *
 * @param {object} options
 * @param {object|null} options.caseItem - The case on screen.
 * @param {object} options.casesApi
 * @param {(to: string, options?: object) => void} options.navigate - The router's.
 * @param {() => Promise<void>} options.reload - Loads the view again.
 * @param {(update: Function) => void} options.updateCase
 * @param {(cases: object[]) => void} options.setOwnCases
 */
export function useCaseViewActions({ caseItem, casesApi, navigate, reload, updateCase, setOwnCases }) {
  const { notice, showNotice, dismissNotice } = useTimedNotice(NOTICE_TIMEOUT_MS);
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState(null);
  const running = useRef(false);
  const caseRef = useLatest(caseItem);
  const deletingRef = useLatest(deleting);

  const askDelete = useCallback((dialog) => new Promise((resolve) => setDeleting({ ...dialog, resolve })), []);

  const chooseDelete = useCallback((choice) => {
    deletingRef.current?.resolve(choice);
    setDeleting(null);
  }, [deletingRef]);

  const duplicate = useCallback(async ({ caseId, thenEdit }) => {
    let copy;
    try {
      copy = await casesApi.duplicate(caseId);
    } catch (error) {
      console.error(`${LOG_PREFIX} Could not duplicate the case.`, error);
      showNotice(failure('ethical_cases_duplicate_error'));
      return;
    }
    if (thenEdit && copy?.id) {
      followTarget(caseEditorTarget(copy.id), navigate);
      return;
    }
    showNotice(caseViewNotice('ethical_cases_duplicate_success'));
  }, [casesApi, navigate, showNotice]);

  const setArchived = useCallback(async ({ caseId, archived }) => {
    let result;
    try {
      result = await casesApi.setArchived(caseId, archived);
    } catch (error) {
      console.error(`${LOG_PREFIX} Could not change the archived state.`, error);
      showNotice(failure('ethical_cases_archive_error'));
      return;
    }
    updateCase((current) => ({ ...current, archived: result?.archived ?? archived }));
    showNotice(caseViewNotice(archived ? 'ethical_cases_archive_success' : 'ethical_cases_unarchive_success'));
  }, [casesApi, showNotice, updateCase]);

  // The view stays, and offers the copy: the teacher's cases are loaded
  // again, with the copy the server answered among them.
  const importCase = useCallback(async ({ caseId }) => {
    let copy;
    try {
      copy = await casesApi.importCase(caseId);
    } catch (error) {
      const { notice: refusal, reload: stale } = importFailure(error);
      showNotice(refusal);
      if (stale) {
        await reload();
      } else {
        console.error(`${LOG_PREFIX} Could not import the case.`, error);
      }
      return;
    }
    let ownCases = [];
    try {
      ownCases = await loadOwnCases(casesApi);
    } catch (error) {
      console.warn(`${LOG_PREFIX} Could not load the teacher's cases.`, error);
    }
    const copies = copy?.id ? [{ ...copy, importedFromCaseId: copy.importedFromCaseId ?? caseId }] : [];
    setOwnCases([...copies, ...ownCases.filter((item) => item?.id !== copy?.id)]);
    showNotice(caseViewNotice('ethical_cases_import_success'));
  }, [casesApi, reload, setOwnCases, showNotice]);

  const deleteCase = useCallback(async ({ caseId }) => {
    const title = caseTitle(caseRef.current);
    const choice = await askDelete({ caseId, title, canArchive: caseRef.current?.archived !== true });
    if (choice === DELETE_CHOICE_ARCHIVE) {
      await setArchived({ caseId, archived: true });
      return;
    }
    if (choice !== DELETE_CHOICE_DELETE) {
      return;
    }
    try {
      await casesApi.remove(caseId);
    } catch (error) {
      console.error(`${LOG_PREFIX} Could not delete the case.`, error);
      const { notice: refusal, reload: stale } = deleteFailure(error);
      showNotice(refusal);
      if (stale) {
        await reload();
      }
      return;
    }
    returnToCasesList(navigate, { notice: deleteNotice(title) });
  }, [askDelete, caseRef, casesApi, navigate, reload, setArchived, showNotice]);

  const RUNS = {
    [CASE_ACTION_KINDS.DUPLICATE]: duplicate,
    [CASE_ACTION_KINDS.SET_ARCHIVED]: setArchived,
    [CASE_ACTION_KINDS.IMPORT]: importCase,
    [CASE_ACTION_KINDS.DELETE]: deleteCase
  };

  const runAction = async (subject, action) => {
    if (running.current) {
      return;
    }
    const plan = caseActionPlan(subject, action);
    if (plan?.kind === CASE_ACTION_KINDS.NAVIGATE) {
      followTarget(plan.target, navigate);
      return;
    }
    const run = plan ? RUNS[plan.kind] : null;
    if (!run) {
      return;
    }
    running.current = true;
    setBusy(true);
    try {
      await run(plan);
    } finally {
      running.current = false;
      setBusy(false);
    }
  };

  return { runAction, busy, notice, showNotice, dismissNotice, deleting, chooseDelete };
}
