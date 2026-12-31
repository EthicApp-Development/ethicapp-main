// @vitest-environment node
// Where the cases pages lead (#1602), and the links of the other areas that
// take their case targets from here.
import { describe, expect, it } from 'vitest';
import {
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

describe('the cases pages\' links', () => {
  it('lead to the library, case view and editor', () => {
    expect(casesLibraryTarget()).toEqual({ kind: 'react', to: '/cases' });
    expect(casesLibraryTarget({ tab: 'archived' })).toEqual({ kind: 'react', to: '/cases?tab=archived' });
    expect(casePageTarget(7)).toEqual({ kind: 'react', to: '/cases/7' });
    expect(newCaseTarget()).toEqual({ kind: 'react', to: '/cases/new' });
    expect(caseEditorTarget(7)).toEqual({ kind: 'react', to: '/cases/7/edit' });
  });

  it('keep the library\'s tab, status filter and search, without the defaults', () => {
    expect(casesLibraryTarget({ tab: 'mine', status: 'in-use', q: '  ética ' }))
      .toEqual({ kind: 'react', to: '/cases?status=in-use&q=%C3%A9tica' });
    expect(casesLibraryTarget({ tab: 'other', status: 'all', q: '   ' })).toEqual({ kind: 'react', to: '/cases' });
    expect(casesLibrarySearchParams({ tab: 'shared', status: 'pdf-error', q: 'x' })).toEqual({ tab: 'shared', status: 'pdf-error', q: 'x' });
    expect(casesLibrarySearchParams()).toEqual({ tab: null, status: null, q: null });
  });

  it('encode the case id', () => {
    expect(caseEditorTarget('7')).toEqual({ kind: 'react', to: '/cases/7/edit' });
    expect(casePageTarget('a/b')).toEqual({ kind: 'react', to: '/cases/a%2Fb' });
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
    expect(summaryLinkTarget('cases', '/teacher/cases')).toEqual(casesLibraryTarget());
    expect(summaryLinkTarget('cases', '/teacher/cases?tab=archived')).toEqual(casesLibraryTarget({ tab: 'archived' }));
  });

  it('give a plain link the full URL of a target', () => {
    expect(designLinks.targetHref(casePageTarget(7))).toBe('/teacher/cases/7');
  });
});
