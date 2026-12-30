// @vitest-environment node
// The notices after archiving, restoring and copying, and what their links
// do (#1578).
import { describe, expect, it } from 'vitest';
import { API_ERROR_KINDS, ApiError } from '../../../api/apiError.js';
import {
  NOTICE_TONE_DANGER,
  archiveChangeFailure,
  archiveChangeNotice,
  codeCopiedNotice,
  noticeActionPlan
} from '../index.js';

const TITLE = 'Privacidad en apps de salud · Sección 3';

function refusal(status, code = null) {
  return new ApiError({ kind: API_ERROR_KINDS.APPLICATION, status, code, method: 'PATCH', url: '/activities/3/archive' });
}

describe('archiveChangeNotice', () => {
  it('names the archived activity, with "Deshacer" and "Ver Archivadas"', () => {
    const notice = archiveChangeNotice({ sessionId: 3, title: TITLE, archived: true, currentTab: 'finished' });

    expect(notice).toMatchObject({ messageKey: 'activities_notice_archived', params: { title: TITLE }, tone: 'success' });
    expect(notice.actions.map((action) => action.id)).toEqual(['undo-archive', 'show-archived']);
  });

  it('leaves out the link to the tab on screen', () => {
    const archived = archiveChangeNotice({ sessionId: 3, title: TITLE, archived: true, currentTab: 'archived' });
    const restored = archiveChangeNotice({ sessionId: 3, title: TITLE, archived: false, currentTab: 'finished' });
    const restoredAtHome = archiveChangeNotice({ sessionId: 3, title: TITLE, archived: false });

    expect(archived.actions.map((action) => action.id)).toEqual(['undo-archive']);
    expect(restored).toMatchObject({ messageKey: 'activities_notice_restored', actions: [] });
    expect(restoredAtHome.actions.map((action) => action.id)).toEqual(['show-finished']);
  });

  it('keeps the copy notice of the AngularJS pages', () => {
    expect(codeCopiedNotice()).toMatchObject({ messageKey: 'activities_notice_code_copied', tone: 'success' });
  });
});

describe('archiveChangeFailure', () => {
  it('says the activity is not finished, from the client\'s ApiError, and asks for the list again', () => {
    expect(archiveChangeFailure(refusal(409, 'ACTIVITY_NOT_FINISHED'), true)).toEqual({
      notice: { messageKey: 'activities_notice_archive_not_finished', params: {}, tone: NOTICE_TONE_DANGER, actions: [] },
      reload: true
    });
  });

  it('says an archive or a restore failed otherwise', () => {
    expect(archiveChangeFailure(refusal(500), true)).toMatchObject({
      notice: { messageKey: 'activities_notice_archive_failed' }, reload: false
    });
    expect(archiveChangeFailure(refusal(409, 'ACTIVITY_NOT_FINISHED'), false)).toMatchObject({
      notice: { messageKey: 'activities_notice_restore_failed' }, reload: true
    });
    expect(archiveChangeFailure(new Error('Unexpected answer.'), false)).toMatchObject({
      notice: { messageKey: 'activities_notice_restore_failed' }, reload: false
    });
  });
});

describe('noticeActionPlan', () => {
  it('restores on "Deshacer" and opens a tab on the tab links', () => {
    const [undo, showArchived] = archiveChangeNotice({ sessionId: 3, title: TITLE, archived: true }).actions;
    const [showFinished] = archiveChangeNotice({ sessionId: 3, title: TITLE, archived: false }).actions;

    expect(noticeActionPlan(undo)).toEqual({ kind: 'set-archived', sessionId: 3, title: TITLE, archived: false });
    expect(noticeActionPlan(showArchived)).toEqual({ kind: 'show-tab', tab: 'archived' });
    expect(noticeActionPlan(showFinished)).toEqual({ kind: 'show-tab', tab: 'finished' });
    expect(noticeActionPlan({ id: 'edit-copy' })).toBeNull();
    expect(noticeActionPlan(undefined)).toBeNull();
  });
});
