import { describe, expect, it, vi } from 'vitest';
import {
  browserLocation,
  designEditorTarget,
  designViewerTarget,
  designsLibraryTarget,
  followTarget,
  launchWizardTarget,
  newDesignTarget
} from '../designLinks.js';

describe('the designs area\'s links', () => {
  it('lead to the React viewer, editor and launch wizard (#1581)', () => {
    expect(designViewerTarget(7)).toEqual({ kind: 'react', to: '/designs/7' });
    expect(designEditorTarget(7)).toEqual({ kind: 'react', to: '/designs/7/edit' });
    expect(launchWizardTarget(7)).toEqual({ kind: 'react', to: '/activities/new/7' });
    expect(launchWizardTarget()).toEqual({ kind: 'react', to: '/activities/new' });
    expect(launchWizardTarget(null)).toEqual({ kind: 'react', to: '/activities/new' });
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
    followTarget({ kind: 'angular', href: '/home#!/cases/7' }, navigate);

    expect(navigate).toHaveBeenCalledWith('/designs/7');
    expect(assign).toHaveBeenCalledWith('/home#!/cases/7');
    assign.mockRestore();
  });
});
