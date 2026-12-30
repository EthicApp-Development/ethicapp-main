// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { newDesignDocument, newPhase } from '@ethicapp/common/design-templates/design-v2.template.js';
import { newSemanticDifferentialItem } from '@ethicapp/common/design-templates/sd.template.js';
import launchFixture from './fixtures/launch-phases.json';
import {
  createInstanceIds,
  participantPhase,
  participantPhases,
  previousResponsePhaseNumbers
} from '../participantPhases.js';

// The fixture holds a design and the phases the server gives participants
// for it, computed with the server's own functions by
// backend/helpers/__tests__/preview-launch-fixture.node-test.mjs (#1560).
describe('participantPhases against the server', () => {
  it('gives the phases a launch gives, field by field', () => {
    expect(participantPhases(launchFixture.design)).toEqual(launchFixture.phases);
  });

  it('builds each phase alone as in the whole design', () => {
    const ids = createInstanceIds();
    const phases = launchFixture.design.phases.map((_, index) => participantPhase(launchFixture.design, index, ids));

    expect(phases).toEqual(launchFixture.phases);
  });
});

describe('participantPhases on a draft', () => {
  it('keeps an item\'s instance id when it moves, and gives unique positive ids', () => {
    const first = newSemanticDifferentialItem({ q_text: 'First' });
    const second = newSemanticDifferentialItem({ q_text: 'Second' });
    const ids = createInstanceIds();
    const before = participantPhases(newDesignDocument('T', [newPhase({ items: [first, second] })]), { instanceIdOf: ids });
    const after = participantPhases(newDesignDocument('T', [newPhase({ items: [second, first] })]), { instanceIdOf: ids });

    expect(before[0].tasks.map((task) => [task.itemKey, task.itemInstanceId, task.order])).toEqual([
      [first.key, 1, 1],
      [second.key, 2, 2]
    ]);
    expect(after[0].tasks.map((task) => [task.itemKey, task.itemInstanceId, task.order])).toEqual([
      [second.key, 2, 1],
      [first.key, 1, 2]
    ]);
  });

  it('lists an item the server cannot launch, so the preview shows it as unavailable', () => {
    const ranking = { key: '00000000-0000-4000-8000-000000000999', type: 'rankable-list', definitionSchema: 'rankable-list/v1', definition: { q_text: 'Rank', elements: [] } };
    const [phase] = participantPhases(newDesignDocument('T', [newPhase({ items: [ranking] })]));

    expect(phase.tasks).toEqual([{
      itemInstanceId: 1,
      itemKey: ranking.key,
      itemType: 'rankable-list',
      definitionSchema: 'rankable-list/v1',
      definition: ranking.definition,
      revision: 1,
      order: 1
    }]);
  });

  it('resolves previous phases by key, leaving out unknown keys and repetitions', () => {
    const document = launchFixture.design;
    const [p1, p2] = document.phases;

    expect(previousResponsePhaseNumbers(document, { prevPhasesResponse: [p2.key, 'nope', p1.key, p2.key, 3] })).toEqual([2, 1]);
    expect(previousResponsePhaseNumbers(document, {})).toEqual([]);
  });
});
