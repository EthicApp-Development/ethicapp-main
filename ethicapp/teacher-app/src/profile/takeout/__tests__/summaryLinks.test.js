// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { takeoutImportSummaryView } from '@ethicapp/teacher-helpers/takeout-import.js';
import { summaryLinkTarget } from '../summaryLinks.js';

describe('summaryLinkTarget', () => {
  it('leads a case to the AngularJS Cases page, on its Archived tab for an archived one', () => {
    expect(summaryLinkTarget('cases', '#!/cases')).toEqual({ kind: 'angular', href: '/home#!/cases' });
    expect(summaryLinkTarget('cases', '#!/cases?tab=archived')).toEqual({ kind: 'angular', href: '/home#!/cases?tab=archived' });
  });

  it('leads a design to the React designs library, on its Archived tab for an archived one', () => {
    expect(summaryLinkTarget('designs', '/teacher/designs')).toEqual({ kind: 'react', to: '/designs' });
    expect(summaryLinkTarget('designs', '/teacher/designs?tab=archived')).toEqual({ kind: 'react', to: '/designs?tab=archived' });
  });

  it('links nothing for a row without a link', () => {
    expect(summaryLinkTarget('designs', null)).toBeNull();
    expect(summaryLinkTarget('cases', '')).toBeNull();
  });

  it('reads the links the AngularJS summary view builds', () => {
    const summary = {
      cases: [{ uuid: 'c', outcome: 'imported' }],
      designs: [{ uuid: 'd', outcome: 'imported-as-copy' }]
    };
    const view = takeoutImportSummaryView(summary, { cases: new Set(['c']), designs: new Set() });

    expect(summaryLinkTarget('cases', view.cases[0].link)).toEqual({ kind: 'angular', href: '/home#!/cases?tab=archived' });
    expect(summaryLinkTarget('designs', view.designs[0].link)).toEqual({ kind: 'react', to: '/designs' });
  });
});
