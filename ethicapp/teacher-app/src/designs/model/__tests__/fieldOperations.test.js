// @vitest-environment node
// Field operations of the editor's model (#1552): setting a value by a path
// that names phases and items by key, and edits through the AngularJS
// helpers.
import { describe, expect, it } from 'vitest';
import { setPhaseDurationEnabled } from '@ethicapp/teacher-helpers/phase-duration.js';
import { togglePreviousPhase, updatePhaseMode } from '@ethicapp/teacher-helpers/phase-edition-helpers.js';
import { CHANGE_KINDS } from '../changes.js';
import { editItem, editPhase, setField } from '../fieldOperations.js';
import { OPERATION_REFUSALS } from '../operationResults.js';
import { phaseOf, sampleDesign } from './modelTestSupport.js';

describe('setField', () => {
  it('sets the design\'s title, copying only the root', () => {
    const { document } = sampleDesign();

    const result = setField(document, ['title'], 'A new title');

    expect(result.document.title).toBe('A new title');
    expect(document.title).toBe('Reporting a colleague');
    expect(result.document.phases).toBe(document.phases);
    expect(result.change).toEqual({ kind: CHANGE_KINDS.FIELD_SET, path: ['title'], typing: true });
  });

  it('sets a question\'s text by keys, and describes where it is', () => {
    const { document, keys } = sampleDesign();

    const result = setField(document, ['phases', keys.p1, 'items', keys.q2, 'definition', 'l_pole'], 'Minor');

    expect(phaseOf(result.document, keys.p1).items[1].definition.l_pole).toBe('Minor');
    expect(phaseOf(result.document, keys.p1).items[0]).toBe(document.phases[0].items[0]);
    expect(result.document.phases[1]).toBe(document.phases[1]);
    expect(result.change).toEqual({
      kind: CHANGE_KINDS.FIELD_SET,
      path: ['phases', keys.p1, 'items', keys.q2, 'definition', 'l_pole'],
      typing: true,
      phaseKey: keys.p1,
      phaseNumber: 1,
      itemKey: keys.q2,
      itemType: 'semantic-differential',
      itemNumber: 2,
      itemLabel: 'How serious is the mistake?'
    });
  });

  it('records indexes of keyed elements as keys', () => {
    const { document, keys } = sampleDesign();

    const result = setField(document, ['phases', 1, 'instructions'], 'Discuss.', { typing: false });

    expect(result.change).toMatchObject({ path: ['phases', keys.p2, 'instructions'], typing: false, phaseNumber: 2 });
  });

  it('creates the objects on the way to a value, and deletes a value set to undefined', () => {
    const { document, keys } = sampleDesign();

    const configured = setField(document, ['phases', keys.p1, 'externalServices', 'configurations', 'tutor', 'mode'], 'a');
    const timed = setField(document, ['phases', keys.p1, 'durationMinutes'], 15);
    const untimed = setField(timed.document, ['phases', keys.p1, 'durationMinutes'], undefined);

    expect(phaseOf(configured.document, keys.p1).externalServices.configurations).toEqual({ tutor: { mode: 'a' } });
    expect(phaseOf(timed.document, keys.p1).durationMinutes).toBe(15);
    expect(Object.hasOwn(phaseOf(untimed.document, keys.p1), 'durationMinutes')).toBe(false);
  });

  it('changes nothing when the value is the same', () => {
    const { document, keys } = sampleDesign();

    expect(setField(document, ['title'], 'Reporting a colleague')).toEqual({ ok: true, document, change: null });
    expect(setField(document, ['phases', keys.p2, 'prevPhasesResponse'], [keys.p1]).change).toBeNull();
  });

  it('refuses a path that names nothing', () => {
    const { document, keys } = sampleDesign();

    expect(setField(document, ['phases', 'nope', 'instructions'], 'x')).toMatchObject({
      ok: false, reason: OPERATION_REFUSALS.PATH_NOT_FOUND
    });
    expect(setField(document, ['title', 'x'], 'x').reason).toBe(OPERATION_REFUSALS.PATH_NOT_FOUND);
    expect(setField(document, [], 'x').reason).toBe(OPERATION_REFUSALS.PATH_NOT_FOUND);
    expect(setField(document, ['phases', keys.p1, 'items', 7, 'definition'], {}).reason)
      .toBe(OPERATION_REFUSALS.PATH_NOT_FOUND);
  });

  it('refuses what only the structural operations change', () => {
    const { document, keys } = sampleDesign();

    for (const path of [
      ['phases'],
      ['schemaVersion'],
      ['phases', keys.p1],
      ['phases', keys.p1, 'key'],
      ['phases', keys.p1, 'items'],
      ['phases', keys.p1, 'items', keys.q1],
      ['phases', keys.p1, 'items', keys.q1, 'key']
    ]) {
      expect(setField(document, path, 'x').reason).toBe(OPERATION_REFUSALS.PATH_NOT_EDITABLE);
    }
  });
});

describe('editPhase and editItem', () => {
  it('runs an AngularJS helper on a copy of the phase', () => {
    const { document, keys } = sampleDesign();

    const team = editPhase(document, keys.p1, (phase) => {
      phase.mode = 'team';
      updatePhaseMode(phase);
    }, { path: ['mode'] });
    const individual = editPhase(team.document, keys.p2, (phase) => {
      phase.mode = 'individual';
      updatePhaseMode(phase);
    }, { path: ['mode'] });

    expect(phaseOf(team.document, keys.p1).mode).toBe('team');
    expect(phaseOf(individual.document, keys.p2)).toMatchObject({ mode: 'individual', grouping_algorithm: null });
    expect(document.phases[1].grouping_algorithm).toBe('random');
    expect(individual.change).toEqual({
      kind: CHANGE_KINDS.FIELD_SET, path: ['phases', keys.p2, 'mode'], typing: false, phaseKey: keys.p2, phaseNumber: 2
    });
  });

  it('gives the edit the document to read', () => {
    const { document, keys } = sampleDesign();

    const result = editPhase(document, keys.p3, (phase, design) => togglePreviousPhase(design, phase, keys.p1),
      { path: ['prevPhasesResponse'] });

    expect(phaseOf(result.document, keys.p3).prevPhasesResponse).toEqual([keys.p2]);
  });

  it('changes nothing when the edit changes nothing, and refuses an edit of the key', () => {
    const { document, keys } = sampleDesign();

    expect(editPhase(document, keys.p1, (phase) => setPhaseDurationEnabled(phase, false)).change).toBeNull();
    expect(editPhase(document, keys.p1, (phase) => {
      phase.key = keys.p2;
    })).toMatchObject({ ok: false, reason: OPERATION_REFUSALS.KEY_CHANGED });
    expect(editPhase(document, 'nope', () => {})).toMatchObject({ reason: OPERATION_REFUSALS.PHASE_NOT_FOUND });
  });

  it('edits an item in place of its copy', () => {
    const { document, keys } = sampleDesign();

    const result = editItem(document, keys.q4, (item) => {
      item.definition.points = 5;
    }, { path: ['definition', 'points'] });

    expect(phaseOf(result.document, keys.p3).items[0].definition.points).toBe(5);
    expect(document.phases[2].items[0].definition.points).toBe(7);
    expect(result.change).toMatchObject({
      path: ['phases', keys.p3, 'items', keys.q4, 'definition', 'points'], itemKey: keys.q4, itemNumber: 1
    });
    expect(editItem(document, 'nope', () => {})).toMatchObject({ reason: OPERATION_REFUSALS.ITEM_NOT_FOUND });
  });
});
