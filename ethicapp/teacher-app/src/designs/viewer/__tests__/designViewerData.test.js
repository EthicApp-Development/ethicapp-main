// The design viewer's summary (#1554): the AngularJS design-item card's
// fields, the design's status and the action the library offers for it.
import { describe, expect, it } from 'vitest';
import {
  caseLabel,
  designIdOf,
  designSummary,
  findListedDesign,
  formatDate,
  languageLabel
} from '../designViewerData.js';
import { designLinks, isLegacyLink } from '../designLinks.js';
import { ownDesign, sharedDesign } from './viewerFixtures.js';

describe('designIdOf', () => {
  it('reads a positive integer id, and nothing else', () => {
    expect(designIdOf('7')).toBe(7);
    expect(designIdOf('0')).toBeNull();
    expect(designIdOf('new')).toBeNull();
    expect(designIdOf('7.5')).toBeNull();
    expect(designIdOf(undefined)).toBeNull();
  });
});

describe('findListedDesign', () => {
  it('finds the design by id among those of GET /designs', () => {
    const designs = [ownDesign({ id: 5 }), ownDesign({ id: 7 })];

    expect(findListedDesign(designs, 7)).toBe(designs[1]);
    expect(findListedDesign(designs, 8)).toBeNull();
    expect(findListedDesign(null, 7)).toBeNull();
  });
});

describe('the summary\'s texts', () => {
  it('names a case with its author, and leaves out unknown names', () => {
    expect(caseLabel({ title: 'El informe', authorFirstname: 'Ana', authorLastname: 'Rojas' })).toBe('El informe (Ana Rojas)');
    expect(caseLabel({ title: 'El informe', authorFirstname: 'unknown', authorLastname: '' })).toBe('El informe');
    expect(caseLabel(null)).toBe('');
  });

  it('names a language by its own name, else by its code', () => {
    const languages = [{ code: 'es', name: 'Spanish', native_name: 'Español' }, { code: 'en', name: 'English' }];

    expect(languageLabel('es', languages)).toBe('Español');
    expect(languageLabel('en', languages)).toBe('English');
    expect(languageLabel('pt', languages)).toBe('pt');
  });

  it('writes a date in the page\'s language', () => {
    expect(formatDate('2026-11-02T15:00:00.000Z', 'en_US')).toMatch(/Nov 2, 2026/);
    expect(formatDate('2026-11-02T15:00:00.000Z', 'es_CL')).toMatch(/2026/);
    expect(formatDate(null, 'es_CL')).toBe('');
    expect(formatDate('not a date', 'es_CL')).toBe('');
  });
});

describe('designSummary', () => {
  it('describes the teacher\'s own ready design, with launch and edit', () => {
    const summary = designSummary(ownDesign());

    expect(summary).toMatchObject({
      id: 7,
      title: 'Decir la verdad',
      own: true,
      archived: false,
      available: true,
      valid: true,
      author: null,
      caseInfo: { id: 3, label: 'El informe (Ana Rojas)' },
      languageCode: 'es',
      tags: [{ id: 1, label: 'Honestidad', title: 'Valores' }],
      licenseCode: 'CC-BY-4.0',
      visibilityKey: 'visibility_private',
      phaseCount: 2,
      plannedDuration: { key: 'design_planned_duration_summary', values: { minutes: 15, timed: 1, total: 2 } },
      original: null
    });
    expect(summary.statusLabel).toMatchObject({ key: 'designs_status_ready', tone: 'ready' });
    expect(summary.actions).toEqual({
      launch: true,
      primary: { id: 'edit', key: 'designs_action_edit', icon: 'fa-solid fa-pen' }
    });
  });

  it('offers "Fix", and no launch, for a design with errors, with their count when known', () => {
    const summary = designSummary(ownDesign({ complete: false, completenessErrors: [{}, {}] }));

    expect(summary.statusLabel).toMatchObject({ key: 'designs_status_errors_other', params: { count: 2 } });
    expect(summary.actions).toEqual({
      launch: false,
      primary: expect.objectContaining({ id: 'fix', key: 'designs_action_fix' })
    });
  });

  it('counts the teacher\'s activities of a design in use, which can still be edited and launched', () => {
    const activities = [{ designId: 7 }, { designid: 7 }, { designId: 8 }];
    const summary = designSummary(ownDesign({ inUse: true }), { activities });

    expect(summary.inUse).toBe(true);
    expect(summary.statusLabel).toMatchObject({ key: 'designs_status_in_use_other', params: { count: 2 } });
    expect(summary.actions).toMatchObject({ launch: true, primary: { id: 'edit' } });
  });

  it('offers no action on a design that is not available yet, this page being its view', () => {
    const summary = designSummary(ownDesign({ available: false }));

    expect(summary.available).toBe(false);
    expect(summary.statusLabel).toMatchObject({ key: 'designs_status_unavailable', tooltipKey: 'designs_unavailable_tooltip' });
    expect(summary.actions).toEqual({ launch: false, primary: null });
  });

  it('offers "Restore", and no launch, for an archived design', () => {
    const summary = designSummary(ownDesign({ archived: true }));

    expect(summary.archived).toBe(true);
    expect(summary.actions).toEqual({
      launch: false,
      primary: expect.objectContaining({ id: 'restore', key: 'designs_action_restore' })
    });
  });

  it('names the author of another teacher\'s design, and offers it no action', () => {
    const summary = designSummary(sharedDesign({
      originalDesignId: 4,
      sourceDesignTitle: 'La versión original',
      sourceDesignAuthor: 'Marta Díaz'
    }));

    expect(summary.own).toBe(false);
    expect(summary.author).toEqual({ name: 'Pedro Soto', email: 'pedro@example.org' });
    expect(summary.visibilityKey).toBe('visibility_public');
    expect(summary.original).toEqual({ id: 4, title: 'La versión original', author: 'Marta Díaz' });
    expect(summary.actions).toEqual({ launch: false, primary: null });
  });

  it('prefers the case read on its own, and says when there is none', () => {
    const associatedCase = { id: 3, title: 'El informe, revisado' };

    expect(designSummary(ownDesign(), { associatedCase }).caseInfo).toEqual({ id: 3, label: 'El informe, revisado' });
    expect(designSummary(ownDesign({ caseId: null, associatedCase: null })).caseInfo).toBeNull();
  });
});

describe('designLinks', () => {
  it('lead to the AngularJS editor, launch wizard, library and case, and to this route for another design', () => {
    expect(designLinks.editor(7)).toBe('/home#!/designs/7/edit');
    expect(designLinks.launch(7)).toBe('/home#!/activities/new/7');
    expect(designLinks.library()).toBe('/home#!/designs');
    expect(designLinks.case(3)).toBe('/home#!/cases/3');
    expect(designLinks.viewer(4)).toBe('/designs/4');
    expect(isLegacyLink(designLinks.editor(7))).toBe(true);
    expect(isLegacyLink(designLinks.viewer(4))).toBe(false);
  });
});
