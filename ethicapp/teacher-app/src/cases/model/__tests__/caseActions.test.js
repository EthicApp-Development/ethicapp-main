// @vitest-environment node
// What each action of the library's rows and the case view does (#1602),
// and the notices that follow them.
import { describe, expect, it } from 'vitest';
import { ApiError, API_ERROR_KINDS } from '../../../api/apiError.js';
import {
  CASE_ACTION_KINDS,
  NOTICE_TONE_DANGER,
  archiveNotice,
  caseActionPlan,
  caseActionTarget,
  caseNoticeActionPlan,
  caseTables,
  deleteFailure,
  importFailure,
  importNotice
} from '../index.js';
import { libraryCases } from './modelFixtures.js';

const ALL_REACT = Object.freeze({ library: true, view: true, editor: true });
const ROW = Object.freeze({ id: 7, title: 'Vacunas' });

function refusal(status, code) {
  return new ApiError({ kind: API_ERROR_KINDS.APPLICATION, status, code, body: { status: 'err', code } });
}

describe('caseActionPlan', () => {
  it('opens the editor, the case and the design form', () => {
    expect(caseActionPlan(ROW, { id: 'edit' })).toEqual({
      kind: CASE_ACTION_KINDS.NAVIGATE, target: { kind: 'angular', href: '/home#!/cases/7/edit' }
    });
    expect(caseActionPlan(ROW, { id: 'replace-pdf' }).target).toEqual({ kind: 'angular', href: '/home#!/cases/7/edit' });
    expect(caseActionPlan(ROW, { id: 'view' }).target).toEqual({ kind: 'angular', href: '/home#!/cases/7' });
    expect(caseActionPlan(ROW, { id: 'new-design' }).target).toEqual({ kind: 'react', to: '/designs/new?caseId=7' });
  });

  it('opens the React pages once their flags are on', () => {
    expect(caseActionTarget(ROW, { id: 'edit' }, ALL_REACT)).toEqual({ kind: 'react', to: '/cases/7/edit' });
    expect(caseActionTarget(ROW, { id: 'view' }, ALL_REACT)).toEqual({ kind: 'react', to: '/cases/7' });
  });

  it('plans the requests: duplicate, duplicate to edit, archive, restore, delete and import', () => {
    expect(caseActionPlan(ROW, { id: 'duplicate' })).toEqual({ kind: 'duplicate', caseId: 7, thenEdit: false });
    expect(caseActionPlan(ROW, { id: 'duplicate-to-edit' })).toEqual({ kind: 'duplicate', caseId: 7, thenEdit: true });
    expect(caseActionPlan(ROW, { id: 'archive' })).toEqual({ kind: 'set-archived', caseId: 7, title: 'Vacunas', archived: true });
    expect(caseActionPlan(ROW, { id: 'restore' })).toEqual({ kind: 'set-archived', caseId: 7, title: 'Vacunas', archived: false });
    expect(caseActionPlan(ROW, { id: 'delete' })).toEqual({ kind: 'delete', caseId: 7, title: 'Vacunas' });
    expect(caseActionPlan({ id: 40 }, { id: 'import' })).toEqual({ kind: 'import', caseId: 40 });
    expect(caseActionTarget(ROW, { id: 'delete' })).toBeNull();
  });

  it('has no plan for a disabled, unknown or missing action', () => {
    expect(caseActionPlan(ROW, { id: 'delete', disabled: true })).toBeNull();
    expect(caseActionPlan(ROW, { id: 'fly' })).toBeNull();
    expect(caseActionPlan(ROW, null)).toBeNull();
    expect(caseActionPlan({ id: null }, { id: 'view' })).toBeNull();
  });

  it('plans every entry of a row\'s menu', () => {
    const [inUse] = caseTables(libraryCases()).mine;

    expect(inUse.menu.map((entry) => caseActionPlan(inUse, entry)?.kind ?? null))
      .toEqual(['navigate', 'navigate', 'duplicate', 'set-archived', null]);
    expect(caseActionPlan(inUse, inUse.primary)).toEqual({ kind: 'duplicate', caseId: 2, thenEdit: true });
  });
});

describe('the notices', () => {
  it('say what a notice\'s links do', () => {
    const [editCopy, showInMine] = importNotice(30, 'Copia').actions;
    const [undo] = archiveNotice(7, 'Vacunas').actions;

    expect(caseNoticeActionPlan(editCopy)).toEqual({ kind: 'navigate', target: { kind: 'angular', href: '/home#!/cases/30/edit' } });
    expect(caseNoticeActionPlan(editCopy, ALL_REACT).target).toEqual({ kind: 'react', to: '/cases/30/edit' });
    expect(caseNoticeActionPlan(showInMine)).toEqual({ kind: 'show-tab', tab: 'mine' });
    expect(caseNoticeActionPlan(undo)).toMatchObject({ kind: 'set-archived', caseId: 7, archived: false });
    expect(caseNoticeActionPlan({ id: 'other' })).toBeNull();
  });

  it.each([
    [404, 'CASE_NOT_FOUND', 'cases_notice_delete_not_found'],
    [409, 'CASE_USED_BY_LAUNCHED_ACTIVITY', 'cases_notice_delete_used_by_activity'],
    [409, 'CASE_USED_BY_OTHER_TEACHERS', 'cases_notice_delete_used_by_other_teachers']
  ])('read a coded delete refusal from the client\'s ApiError (%i %s), and reload', (status, code, messageKey) => {
    expect(deleteFailure(refusal(status, code))).toEqual({
      notice: { messageKey, params: {}, tone: NOTICE_TONE_DANGER, actions: [] },
      reload: true
    });
  });

  it('say a delete failed for any other failure, without reloading', () => {
    expect(deleteFailure(refusal(500, null))).toMatchObject({ notice: { messageKey: 'cases_notice_delete_failed' }, reload: false });
    expect(deleteFailure(new Error('offline'))).toMatchObject({ notice: { messageKey: 'cases_notice_delete_failed' }, reload: false });
  });

  it('say a case stopped being shared, and reload the shared cases', () => {
    const forbidden = new ApiError({ kind: API_ERROR_KINDS.FORBIDDEN, status: 403, code: 'CASE_NOT_IMPORTABLE' });

    expect(importFailure(forbidden)).toMatchObject({ notice: { messageKey: 'cases_notice_import_not_importable' }, reload: true });
    expect(importFailure(refusal(500, null))).toMatchObject({ notice: { messageKey: 'cases_notice_import_failed' }, reload: false });
  });
});
