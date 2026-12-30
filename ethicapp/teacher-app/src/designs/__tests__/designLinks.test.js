import { describe, expect, it, vi } from 'vitest';
import {
  REACT_DESIGN_PAGES,
  browserLocation,
  designEditorTarget,
  designViewerTarget,
  designsLibraryTarget,
  followTarget,
  launchWizardTarget,
  newDesignTarget
} from '../designLinks.js';

describe('the designs area\'s links', () => {
  it('lead to the React viewer and editor, and to the AngularJS launch wizard until its React page lands', () => {
    expect(REACT_DESIGN_PAGES).toEqual({ viewer: true, editor: true, launchWizard: false });
    expect(designViewerTarget(7)).toEqual({ kind: 'react', to: '/designs/7' });
    expect(designViewerTarget(7, { viewer: false })).toEqual({ kind: 'angular', href: '/home#!/designs/7' });
    expect(designEditorTarget(7)).toEqual({ kind: 'react', to: '/designs/7/edit' });
    expect(designEditorTarget(7, { editor: false })).toEqual({ kind: 'angular', href: '/home#!/designs/7/edit' });
    expect(launchWizardTarget(7)).toEqual({ kind: 'angular', href: '/home#!/activities/new/7' });
    expect(launchWizardTarget()).toEqual({ kind: 'angular', href: '/home#!/activities/new' });
  });

  it('lead to the React routes once their flags are on', () => {
    const pages = { viewer: true, editor: true, launchWizard: true };

    expect(designViewerTarget(7, pages)).toEqual({ kind: 'react', to: '/designs/7' });
    expect(designEditorTarget(7, pages)).toEqual({ kind: 'react', to: '/designs/7/edit' });
    expect(launchWizardTarget(7, pages)).toEqual({ kind: 'react', to: '/activities/new/7' });
  });

  it('keep the library and the create page on React, with their URL state', () => {
    expect(designsLibraryTarget()).toEqual({ kind: 'react', to: '/designs' });
    expect(designsLibraryTarget({ tab: 'shared', q: '', status: null })).toEqual({ kind: 'react', to: '/designs?tab=shared' });
    expect(newDesignTarget({ caseId: 5 })).toEqual({ kind: 'react', to: '/designs/new?caseId=5' });
  });

  it('go through the router or by a full navigation', () => {
    const navigate = vi.fn();
    const assign = vi.spyOn(browserLocation, 'assign').mockImplementation(() => {});

    followTarget({ kind: 'react', to: '/designs/7' }, navigate);
    followTarget({ kind: 'angular', href: '/home#!/designs/7' }, navigate);

    expect(navigate).toHaveBeenCalledWith('/designs/7');
    expect(assign).toHaveBeenCalledWith('/home#!/designs/7');
    assign.mockRestore();
  });
});
