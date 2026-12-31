import { useCallback, useRef, useState } from 'react';
import { confirmCasePublication } from '@ethicapp/teacher-helpers/case-publication.js';
import { API_ERROR_KINDS, isApiError } from '../../api/apiError.js';
import { useTimedNotice } from '../../designs/library/useTimedNotice.js';
import { NOTICE_TIMEOUT_MS, NOTICE_TONE_DANGER, NOTICE_TONE_SUCCESS, caseVisibilityOutcome } from '../model/index.js';
import { CASE_FORM_MODES, caseFormData, caseSaveFailure, caseSharingFields } from './caseForm.js';

/** Long enough to read what a save did to the designs that use the case. */
export const SHARING_MESSAGE_TIMEOUT_MS = 12 * 1000;

/** A notice of the editor, in the shape CasesFeedback draws. */
export function editorNotice(messageKey, tone = NOTICE_TONE_SUCCESS) {
  return { messageKey, params: {}, tone, actions: [] };
}

function isExpired(error) {
  return isApiError(error) && error.kind === API_ERROR_KINDS.EXPIRED;
}

/**
 * The save of the case create and edit pages (#1608, epic #1504), as
 * src/cases/README.md "Editor" describes it, and the notices around it:
 *
 * 1. `form.requestSave()`: a form with problems shows them and saves nothing.
 * 2. A save that makes the case public asks first (#939,
 *    `confirmCasePublication`): `publishing` is true while the page shows
 *    CasePublicationNoticeDialog, and `choosePublication(confirmed)` answers
 *    it. "Cancel" saves nothing and keeps the form as it is.
 * 3. `casesApi.create(caseFormData(value))` on creation;
 *    `casesApi.updateSharing(id, caseSharingFields(value))` on a case an
 *    activity has used (decision of 2026-12-31, question 7);
 *    `casesApi.update(id, caseFormData(value))` otherwise.
 * 4. After an edit: `form.markSaved()`, "Caso actualizado", and what the
 *    save did to the designs that use the case (`caseVisibilityOutcome`),
 *    as `sharing`, for SHARING_MESSAGE_TIMEOUT_MS. `onSaved(result)` then
 *    lets the page read the case again. After creating: `onCreated(result)`,
 *    which leaves for the new case's view.
 * 5. A refusal: its message as the notice and its marks on the PDF, videos
 *    and documents (`caseSaveFailure`, `form.showSaveFailure`). An expired
 *    session is the expiry flow's.
 *
 * @param {{ form: object, casesApi: object, caseItem?: object|null,
 *     onCreated?: Function, onSaved?: Function }} options - `caseItem`: the
 *     case being edited, with the visibility it was loaded or last saved with.
 */
export function useCaseEditorSave({ form, casesApi, caseItem = null, onCreated, onSaved }) {
  const [saving, setSaving] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const savingRef = useRef(false);
  const publicationRef = useRef(null);
  const { notice, showNotice, dismissNotice } = useTimedNotice(NOTICE_TIMEOUT_MS);
  const { notice: sharing, showNotice: showSharing } = useTimedNotice(SHARING_MESSAGE_TIMEOUT_MS);
  const creating = form.mode === CASE_FORM_MODES.CREATE;

  const askPublication = useCallback(() => new Promise((resolve) => {
    publicationRef.current = resolve;
    setPublishing(true);
  }), []);
  const choosePublication = useCallback((confirmed) => {
    const resolve = publicationRef.current;
    publicationRef.current = null;
    setPublishing(false);
    resolve?.(confirmed === true);
  }, []);

  const send = useCallback((value) => {
    if (creating) {
      return casesApi.create(caseFormData(value));
    }
    if (form.locked) {
      return casesApi.updateSharing(caseItem.id, caseSharingFields(value));
    }
    return casesApi.update(caseItem.id, caseFormData(value));
  }, [casesApi, caseItem, creating, form.locked]);

  const save = useCallback(async () => {
    if (savingRef.current) {
      return;
    }
    const value = form.requestSave();
    if (!value) {
      return;
    }
    // The visibility the case was loaded or last saved with; a new case has none.
    const previousVisibility = creating ? null : (caseItem?.visibility ?? null);
    savingRef.current = true;
    try {
      if (!(await confirmCasePublication(previousVisibility, value.visibility, askPublication))) {
        return;
      }
      setSaving(true);
      dismissNotice();
      const result = await send(value);
      if (creating) {
        onCreated?.(result);
        return;
      }
      form.markSaved();
      showNotice(editorNotice('ethical_cases_update_success'));
      const { messages } = caseVisibilityOutcome(result, previousVisibility);
      if (messages.length > 0) {
        showSharing({ messages });
      }
      onSaved?.(result);
    } catch (error) {
      if (isExpired(error)) {
        return;
      }
      console.error('[CaseEditor] Could not save the case.', error);
      const failure = caseSaveFailure(error);
      form.showSaveFailure(failure);
      showNotice(editorNotice(failure.messageKey, NOTICE_TONE_DANGER));
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }, [form, creating, caseItem, askPublication, send, onCreated, onSaved, showNotice, dismissNotice, showSharing]);

  return {
    saving,
    publishing,
    choosePublication,
    save,
    notice,
    showNotice,
    dismissNotice,
    sharing
  };
}
