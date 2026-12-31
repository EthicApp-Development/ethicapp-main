// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { takeoutImportSummaryView } from '../takeoutImport.js';
import { summaryLinkTarget } from '../summaryLinks.js';

describe('summaryLinkTarget', () => {
  it('leads a case to the React case library, on its Archived tab for an archived one', () => {
    expect(summaryLinkTarget('cases', '/teacher/cases')).toEqual('/cases');
    expect(summaryLinkTarget('cases', '/teacher/cases?tab=archived')).toEqual('/cases?tab=archived');
  });

  it('leads a design to the React designs library, on its Archived tab for an archived one', () => {
    expect(summaryLinkTarget('designs', '/teacher/designs')).toEqual('/designs');
    expect(summaryLinkTarget('designs', '/teacher/designs?tab=archived')).toEqual('/designs?tab=archived');
  });

  it('links nothing for a row without a link', () => {
    expect(summaryLinkTarget('designs', null)).toBeNull();
    expect(summaryLinkTarget('cases', '')).toBeNull();
  });

  it('reads the links the summary view builds', () => {
    const summary = {
      cases: [{ uuid: 'c', outcome: 'imported' }],
      designs: [{ uuid: 'd', outcome: 'imported-as-copy' }]
    };
    const view = takeoutImportSummaryView(summary, { cases: new Set(['c']), designs: new Set() });

    expect(summaryLinkTarget('cases', view.cases[0].link)).toEqual('/cases?tab=archived');
    expect(summaryLinkTarget('designs', view.designs[0].link)).toEqual('/designs');
  });
});
