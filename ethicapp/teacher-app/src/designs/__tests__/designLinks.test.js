import { describe, expect, it } from 'vitest';
import {
  designEditorTarget,
  designViewerTarget,
  designsLibraryTarget,
  launchWizardTarget,
  newDesignTarget
} from '../designLinks.js';

describe('the designs area\'s links', () => {
  it('lead to the React viewer, editor and launch wizard (#1581)', () => {
    expect(designViewerTarget(7)).toEqual('/designs/7');
    expect(designEditorTarget(7)).toEqual('/designs/7/edit');
    expect(launchWizardTarget(7)).toEqual('/activities/new/7');
    expect(launchWizardTarget()).toEqual('/activities/new');
    expect(launchWizardTarget(null)).toEqual('/activities/new');
  });

  it('keep the library and the create page on React, with their URL state', () => {
    expect(designsLibraryTarget()).toEqual('/designs');
    expect(designsLibraryTarget({ tab: 'shared', q: '', status: null })).toEqual('/designs?tab=shared');
    expect(newDesignTarget({ caseId: 5 })).toEqual('/designs/new?caseId=5');
  });
});
