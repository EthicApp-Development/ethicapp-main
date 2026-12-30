import { describe, expect, it } from 'vitest';
import { newDesignDocument, newPhase } from '@ethicapp/common/design-templates/design-v2.template.js';
import { deletePhase, movePhase } from '../../model/index.js';
import { phasesPreservingWithoutTeamPhase, preserveProblemKeys } from '../preserveGrouping.js';
import { sampleDesign } from './editorTestSupport.jsx';

// A design whose phases are written as "i" (individual), "t:random",
// "t:preserve" or "t:null" (a team phase without a grouping method).
function design(...specs) {
  return newDesignDocument('Design', specs.map((spec) => {
    const phase = newPhase();
    if (spec.startsWith('t:')) {
      const algorithm = spec.slice(2);
      return { ...phase, mode: 'team', grouping_algorithm: algorithm === 'null' ? null : algorithm };
    }
    // An individual phase may keep a grouping method; the rule ignores it.
    return spec === 'i:preserve' ? { ...phase, grouping_algorithm: 'preserve' } : phase;
  }));
}

const numbers = (document) => phasesPreservingWithoutTeamPhase(document).map((entry) => entry.phaseNumber);

// The cases follow the server's rule, design-completeness-rules.js
// (groupingErrors and `formsGroupsBefore` in designCompletenessErrors):
// a team "preserve" phase is reported unless an earlier team phase has a
// grouping method, "preserve" included.
describe('phasesPreservingWithoutTeamPhase', () => {
  it.each([
    [['i', 't:preserve'], [2]],
    [['t:preserve'], [1]],
    [['t:random', 't:preserve'], []],
    [['t:random', 'i', 't:preserve'], []],
    [['t:null', 't:preserve'], [2]],
    [['i:preserve', 't:random'], []],
    [['t:preserve', 't:preserve'], [1]],
    [['i', 't:preserve', 'i', 't:preserve'], [2]],
    [['i', 'i'], []],
    [[], []]
  ])('%j marks phases %j', (specs, expected) => {
    expect(numbers(design(...specs))).toEqual(expected);
  });

  it('answers the keys of those phases', () => {
    const document = design('i', 't:preserve');
    expect([...preserveProblemKeys(document)]).toEqual([document.phases[1].key]);
  });

  it('marks the phase a move or a delete leaves without an earlier team phase, which the model leaves as it is', () => {
    const { document, keys } = sampleDesign();
    expect(numbers(document)).toEqual([]);

    const moved = movePhase(document, keys.p3, 0).document;
    expect(moved.phases[0].grouping_algorithm).toBe('preserve');
    expect(phasesPreservingWithoutTeamPhase(moved)).toEqual([{ phaseKey: keys.p3, phaseNumber: 1 }]);

    const deleted = deletePhase(document, keys.p2).document;
    expect(phasesPreservingWithoutTeamPhase(deleted)).toEqual([{ phaseKey: keys.p3, phaseNumber: 2 }]);
  });
});
