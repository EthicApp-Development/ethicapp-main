// @vitest-environment node
// The case view's model (#1602), and what a visibility change reports.
import { describe, expect, it } from 'vitest';
import { CASE_VIEW_ACTION_IMPORT, CASE_VIEW_ACTION_VIEW_COPY, caseViewModel, caseVisibilityOutcome, importedCopyOf } from '../index.js';
import { LANGUAGES, TEACHER_ID, caseItem } from './modelFixtures.js';

const ALL_REACT = Object.freeze({ library: true, view: true, editor: true });
const PROFILE = { id: TEACHER_ID };

// GET /cases/:id has no `usage`.
function viewedCase(overrides = {}) {
  const item = caseItem({ id: 7, ...overrides });
  delete item.usage;
  return item;
}

const AUTHOR_USES = {
  ownDesigns: [{ id: 21, title: 'Debate', archived: false }],
  activityCount: 1,
  otherDesignCount: 2,
  otherTeacherCount: 1,
  designsKeepingAccess: 2
};

describe('caseViewModel', () => {
  it('builds the author\'s view: status, actions, chips, uses with design targets and rights', () => {
    const view = caseViewModel({
      caseItem: viewedCase(),
      uses: AUTHOR_USES,
      profile: PROFILE,
      languages: LANGUAGES,
      licenses: [{ code: 'CC-BY-NC-SA-4.0', name: 'Creative Commons BY-NC-SA 4.0', url: 'https://creativecommons.org/licenses/by-nc-sa/4.0/' }],
      uiLanguage: 'es_CL'
    });

    expect(view).toMatchObject({
      id: 7,
      title: 'Privacidad en apps de salud',
      authors: 'Ana Rojas',
      createdOn: '1 de diciembre de 2026',
      isAuthor: true,
      statusInfo: { status: 'in-use', activityCount: 1 },
      primary: { id: 'duplicate-to-edit' }
    });
    expect(view.menu.map((action) => action.id)).toEqual(['duplicate', 'archive', 'delete']);
    expect(view.menu[2]).toMatchObject({ disabled: true, reason: { key: 'cases_delete_in_use_one', params: { count: 1 } } });
    expect(view.chips.map((chip) => chip.kind)).toEqual(['status', 'sharing', 'language', 'license', 'rights', 'material', 'tag']);
    expect(view.chips[2].parts).toEqual([{ text: 'Español' }]);
    expect(view.uses).toMatchObject({
      summary: { key: 'case_view_uses_total_other', params: { count: 3 } },
      othersTail: { key: 'case_view_uses_and_others_other', params: { count: 2 } },
      kept: { key: 'case_view_uses_kept_other', params: { count: 2 } }
    });
    expect(view.uses.designs).toEqual([
      { id: 21, title: 'Debate', archived: false, target: { kind: 'react', to: '/designs/21' } }
    ]);
    expect(view.rights.license).toEqual({
      label: { text: 'Creative Commons BY-NC-SA 4.0' },
      href: 'https://creativecommons.org/licenses/by-nc-sa/4.0/'
    });
  });

  it('gives "New design with this case" a target in place of the AngularJS link', () => {
    const view = caseViewModel({ caseItem: viewedCase(), uses: null, profile: PROFILE });

    expect(view.newDesign).toMatchObject({ id: 'new-design', target: { kind: 'react', to: '/designs/new?caseId=7' } });
    expect(view.newDesign).not.toHaveProperty('href');
    expect(caseViewModel({ caseItem: viewedCase({ archived: true }), profile: PROFILE }).newDesign).toBeNull();
  });

  it('locks a case in use from the case itself when its uses failed', () => {
    const locked = viewedCase({ hasLaunchedDesignActivity: true });
    const view = caseViewModel({ caseItem: locked, uses: null, profile: PROFILE });

    expect(view.uses).toBeNull();
    expect(view.statusInfo.status).toBe('in-use');
    expect(view.menu.at(-1).reason).toEqual({ key: 'case_view_delete_in_use', params: {} });
  });

  it('offers another teacher "Import" for a shared case, without a menu', () => {
    const view = caseViewModel({
      caseItem: viewedCase({ creator: 99, visibility: 'public', public: true }),
      uses: { ownDesigns: [], activityCount: 0 },
      profile: PROFILE,
      ownCases: [caseItem({ id: 3, importedFromCaseId: 41 })]
    });

    expect(view.isAuthor).toBe(false);
    expect(view.primary).toMatchObject({ id: CASE_VIEW_ACTION_IMPORT });
    expect(view.menu).toEqual([]);
    expect(view.uses).toMatchObject({ none: true, summary: { key: 'case_view_uses_yours_none' } });
  });

  it('links another teacher to their copy, on the copy\'s page', () => {
    const shared = viewedCase({ creator: 99, visibility: 'public', public: true });
    const ownCases = [caseItem({ id: 30, importedFromCaseId: 7 })];

    // The case view is React since #1606.
    const react = caseViewModel({ caseItem: shared, profile: PROFILE, ownCases });
    expect(react.primary).toMatchObject({
      id: CASE_VIEW_ACTION_VIEW_COPY,
      copyId: 30,
      target: { kind: 'react', to: '/cases/30' }
    });
    expect(react.primary).not.toHaveProperty('href');

    const viewOff = { ...ALL_REACT, view: false };
    const angular = caseViewModel({ caseItem: shared, profile: PROFILE, ownCases, pages: viewOff });
    expect(angular.primary.target).toEqual({ kind: 'angular', href: '/home#!/cases/30' });
  });

  it('finds the teacher\'s copy among their own and archived cases', () => {
    const shared = viewedCase({ creator: 99 });

    const archivedCopy = caseItem({ id: 31, importedFromCaseId: 7, archived: true });

    expect(importedCopyOf(shared, [archivedCopy])).toMatchObject({ id: 31 });
    expect(importedCopyOf(shared, null)).toBeNull();
  });
});

describe('caseVisibilityOutcome', () => {
  it('returns the designs a case made private, and what the page says', () => {
    const result = {
      id: 7, visibility: 'private', public: false, licenseCode: 'CC-BY-4.0',
      affectedDesignIds: [21, '22', 'x'], designsKeepingAccess: 1
    };

    expect(caseVisibilityOutcome(result, 'public')).toEqual({
      caseId: 7,
      visibility: 'private',
      madePrivate: true,
      affectedDesignIds: [21, 22],
      designsKeepingAccess: 1,
      messages: [
        { key: 'ethical_cases_designs_made_private_other', params: { count: 2 } },
        { key: 'ethical_cases_designs_keeping_access_one', params: { count: 1 } }
      ]
    });
  });

  it('says nothing when a case becomes public', () => {
    const outcome = caseVisibilityOutcome({ id: 7, visibility: 'public', affectedDesignIds: [], designsKeepingAccess: 0 }, 'private');

    expect(outcome).toMatchObject({ madePrivate: false, affectedDesignIds: [], messages: [] });
  });

  it('reads an answer without the fields as no change', () => {
    expect(caseVisibilityOutcome(null, 'public')).toEqual({
      caseId: null,
      visibility: null,
      madePrivate: false,
      affectedDesignIds: [],
      designsKeepingAccess: null,
      messages: []
    });
  });
});
