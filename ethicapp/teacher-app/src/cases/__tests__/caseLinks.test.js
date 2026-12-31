// @vitest-environment node
// Where the cases pages lead, with each page's flag off and on (#1602), and
// the links of the other areas that take their case targets from here.
import { describe, expect, it } from 'vitest';
import {
  CASE_LINK_PAGES,
  REACT_CASE_PAGES,
  caseEditorTarget,
  casePageTarget,
  casesLibrarySearchParams,
  casesLibraryTarget,
  newCaseTarget
} from '../caseLinks.js';
import * as designLinks from '../../designs/designLinks.js';
import * as activityLinks from '../../activities/model/activityLinks.js';
import { homeCards } from '../../home/homeCards.js';
import { summaryLinkTarget } from '../../profile/takeout/summaryLinks.js';

const ANGULAR_ONLY = Object.freeze({ library: false, view: false, editor: false });
const ALL_REACT = Object.freeze({ library: true, view: true, editor: true });
// The library is React since #1604 and the view since #1606; the editor is
// AngularJS until #1608.
const LIBRARY_AND_VIEW = Object.freeze({ library: true, view: true, editor: false });

describe('the cases pages\' links', () => {
  it('lead to the React library and view, and to the AngularJS pages until each one is ported', () => {
    expect(REACT_CASE_PAGES).toEqual(LIBRARY_AND_VIEW);
    expect(CASE_LINK_PAGES).toEqual(LIBRARY_AND_VIEW);
    expect(casesLibraryTarget()).toEqual({ kind: 'react', to: '/cases' });
    expect(casesLibraryTarget({ tab: 'archived' })).toEqual({ kind: 'react', to: '/cases?tab=archived' });
    expect(casePageTarget(7)).toEqual({ kind: 'react', to: '/cases/7' });
    expect(newCaseTarget()).toEqual({ kind: 'angular', href: '/home#!/cases/new' });
    expect(caseEditorTarget(7)).toEqual({ kind: 'angular', href: '/home#!/cases/7/edit' });
  });

  it('keep the library\'s tab, status filter and search, without the defaults', () => {
    expect(casesLibraryTarget({ tab: 'archived' }, ANGULAR_ONLY)).toEqual({ kind: 'angular', href: '/home#!/cases?tab=archived' });
    expect(casesLibraryTarget({ tab: 'mine', status: 'in-use', q: '  ética ' }, ALL_REACT))
      .toEqual({ kind: 'react', to: '/cases?status=in-use&q=%C3%A9tica' });
    expect(casesLibraryTarget({ tab: 'other', status: 'all', q: '   ' }, ALL_REACT)).toEqual({ kind: 'react', to: '/cases' });
    expect(casesLibrarySearchParams({ tab: 'shared', status: 'pdf-error', q: 'x' })).toEqual({ tab: 'shared', status: 'pdf-error', q: 'x' });
    expect(casesLibrarySearchParams()).toEqual({ tab: null, status: null, q: null });
  });

  it('lead to the React pages once their flags are on', () => {
    expect(casesLibraryTarget({}, ALL_REACT)).toEqual({ kind: 'react', to: '/cases' });
    expect(casePageTarget(7, ALL_REACT)).toEqual({ kind: 'react', to: '/cases/7' });
    expect(newCaseTarget(ALL_REACT)).toEqual({ kind: 'react', to: '/cases/new' });
    expect(caseEditorTarget('7', ALL_REACT)).toEqual({ kind: 'react', to: '/cases/7/edit' });
  });

  it('turn each page on by its own flag', () => {
    const libraryOnly = { ...ANGULAR_ONLY, library: true };
    const viewOnly = { ...ANGULAR_ONLY, view: true };
    const editorOnly = { ...ANGULAR_ONLY, editor: true };
    // The kinds of the library, a case, the new case page and an editor.
    const kinds = (pages) => [
      casesLibraryTarget({}, pages), casePageTarget(7, pages), newCaseTarget(pages), caseEditorTarget(7, pages)
    ].map((target) => target.kind);

    expect(kinds(libraryOnly)).toEqual(['react', 'angular', 'angular', 'angular']);
    expect(kinds(viewOnly)).toEqual(['angular', 'react', 'angular', 'angular']);
    expect(kinds(editorOnly)).toEqual(['angular', 'angular', 'react', 'react']);
  });

  it('encode the case id', () => {
    expect(casePageTarget('a/b', ALL_REACT)).toEqual({ kind: 'react', to: '/cases/a%2Fb' });
  });
});

describe('the other areas\' case links', () => {
  it('take the designs area\'s case targets from here', () => {
    expect(designLinks.casePageTarget).toBe(casePageTarget);
    expect(designLinks.newCaseTarget).toBe(newCaseTarget);
    expect(activityLinks.casePageTarget).toBe(casePageTarget);
  });

  it('give the home\'s case cards the library and the new case page', () => {
    const targets = Object.fromEntries(homeCards().map((card) => [card.id, card.target]));

    expect(targets['create-case']).toEqual(newCaseTarget());
    expect(targets['search-cases']).toEqual(casesLibraryTarget());
  });

  it('lead the takeout summary\'s cases to the library, on its Archived tab for an archived one', () => {
    expect(summaryLinkTarget('cases', '#!/cases')).toEqual(casesLibraryTarget());
    expect(summaryLinkTarget('cases', '#!/cases?tab=archived')).toEqual(casesLibraryTarget({ tab: 'archived' }));
  });

  it('give a plain link the full URL of a target', () => {
    expect(designLinks.targetHref(casePageTarget(7))).toBe('/teacher/cases/7');
    expect(designLinks.targetHref(casePageTarget(7, ANGULAR_ONLY))).toBe('/home#!/cases/7');
  });
});
