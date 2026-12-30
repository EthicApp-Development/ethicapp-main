import { describe, expect, it } from 'vitest';
import { phaseDeletionView } from '../phaseDeletion.js';
import { sampleDesign } from './editorTestSupport.jsx';

describe('phaseDeletionView', () => {
  it('lists what goes with the phase and what changes in the others (frame E)', () => {
    const { document, keys } = sampleDesign();

    expect(phaseDeletionView(document, keys.p2)).toEqual({
      phaseKey: keys.p2,
      phaseNumber: 2,
      items: [{ itemKey: keys.q3, itemNumber: 1, itemType: 'semantic-differential' }],
      serviceIds: ['polyadic'],
      stopsShowing: [3],
      preserveLost: [3],
      renumber: { first: 3, last: 3 }
    });
  });

  it('has nothing to renumber for the last phase', () => {
    const { document, keys } = sampleDesign();
    const view = phaseDeletionView(document, keys.p3);

    expect(view.renumber).toBeNull();
    expect(view.stopsShowing).toEqual([]);
    expect(view.preserveLost).toEqual([]);
  });

  it('is null for a phase the design does not have', () => {
    expect(phaseDeletionView(sampleDesign().document, 'missing')).toBeNull();
  });
});
