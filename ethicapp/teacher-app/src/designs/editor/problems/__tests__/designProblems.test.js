import { describe, expect, it } from 'vitest';
import { movePhase } from '../../../model/index.js';
import { sampleDesign } from '../../__tests__/editorTestSupport.jsx';
import {
  designProblems,
  itemProblemsOf,
  phaseProblemsOf,
  PROBLEM_SOURCES,
  serverProblemsAt,
  serverProblemsOfItem
} from '../designProblems.js';
import {
  designTarget,
  itemTarget,
  parentTarget,
  phaseTarget,
  TARGET_PLACES,
  targetPlace
} from '../problemTargets.js';

describe('problem targets (#1559)', () => {
  it('name fields by the keys of their phase or question', () => {
    expect(designTarget('title')).toBe('design/title');
    expect(phaseTarget('p1', 'instructions')).toBe('phase/p1/instructions');
    expect(itemTarget('q1', 'definition/l_pole')).toBe('item/q1/definition/l_pole');
    expect(itemTarget('q1')).toBe('item/q1');
  });

  it('give the target that holds each one', () => {
    expect(parentTarget('item/q1/definition/elements/0/name')).toBe('item/q1/definition/elements/0');
    expect(parentTarget('item/q1/definition')).toBe('item/q1');
    expect(parentTarget('item/q1')).toBeNull();
    expect(parentTarget('design/title')).toBe('design');
    expect(parentTarget('design')).toBeNull();
  });

  it('say where each field is shown', () => {
    expect(targetPlace('design/title')).toBe(TARGET_PLACES.DESIGN_DATA);
    expect(targetPlace('design/phases')).toBe(TARGET_PLACES.OUTLINE);
    expect(targetPlace('phase/p1/instructions')).toBe(TARGET_PLACES.PHASE_AREA);
    expect(targetPlace('phase/p1/items')).toBe(TARGET_PLACES.PHASE_AREA);
    expect(targetPlace('phase/p1/grouping_algorithm')).toBe(TARGET_PLACES.PHASE_INSPECTOR);
    expect(targetPlace('phase/p1/externalServices/configurations/polyadic')).toBe(TARGET_PLACES.PHASE_INSPECTOR);
    expect(targetPlace('item/q1/definition/q_text')).toBe(TARGET_PLACES.ITEM_CARD);
    expect(targetPlace('item/q1/type')).toBe(TARGET_PLACES.ITEM_CARD);
    expect(targetPlace('item/q1/definition/min_just_length')).toBe(TARGET_PLACES.ITEM_INSPECTOR);
    expect(targetPlace('item/q1/definition/points')).toBe(TARGET_PLACES.ITEM_INSPECTOR);
  });
});

describe('designProblems (#1559)', () => {
  it('has no problems for a complete design', () => {
    const { document } = sampleDesign();
    expect(designProblems({ document, completenessErrors: [], typingProblems: {} }))
      .toMatchObject({ count: 0, entries: [], groups: [] });
  });

  it('places each completeness error on its field, with today\'s message keys', () => {
    const { document, keys } = sampleDesign();
    const problems = designProblems({
      document,
      completenessErrors: [
        { code: 'empty-text', path: '/phases/1/items/0/definition/l_pole', phaseKey: keys.p2, itemKey: keys.q3 },
        { code: 'empty-text', path: '/title' },
        { code: 'empty-text', path: '/phases/0/instructions', phaseKey: keys.p1 },
        { code: 'grouping-algorithm-missing', path: '/phases/1/grouping_algorithm', phaseKey: keys.p2 },
        { code: 'phase-without-items', path: '/phases/2/items', phaseKey: keys.p3 },
        {
          code: 'minimum-length-without-justification',
          path: '/phases/0/items/1/definition/min_just_length',
          phaseKey: keys.p1,
          itemKey: keys.q2
        },
        { code: 'too-few-points', path: '/phases/0/items/0/definition/points', phaseKey: keys.p1, itemKey: keys.q1, minimum: 2 }
      ]
    });

    const placed = (problem) => [problem.targetId, problem.messageKey, problem.phaseNumber, problem.itemNumber];
    expect(problems.entries.map(placed))
      .toEqual([
        ['design/title', 'design_error_empty_title', null, null],
        [`phase/${keys.p1}/instructions`, 'error_phase_instructions_required', 1, null],
        [`item/${keys.q1}/definition/points`, 'design_error_too_few_points', 1, 1],
        [`item/${keys.q2}/definition/just_required`, 'design_error_minimum_length_without_justification', 1, 2],
        [`phase/${keys.p2}/grouping_algorithm`, 'error_must_select_grouping_algorithm', 2, null],
        [`item/${keys.q3}/definition/l_pole`, 'edit_error_sd_missing_value_left_pole', 2, 1],
        [`phase/${keys.p3}/items`, 'error_no_items_defined', 3, null]
      ]);
    expect(problems.entries[2].params).toEqual({ minimum: 2 });
    expect(problems.groups.map((group) => [group.phaseNumber, group.entries.length]))
      .toEqual([[null, 1], [1, 3], [2, 2], [3, 1]]);
    expect(phaseProblemsOf(problems, keys.p1)).toHaveLength(3);
    expect(itemProblemsOf(problems, keys.q3)).toHaveLength(1);
    expect(serverProblemsAt(problems, `phase/${keys.p1}/instructions`)).toHaveLength(1);
    expect(serverProblemsAt(problems, `phase/${keys.p1}/grouping_algorithm`)).toEqual([]);
    expect(serverProblemsOfItem(problems, keys.q2)).toHaveLength(1);
  });

  it('places errors where their phase and question are now, and drops those whose part is gone', () => {
    const { document, keys } = sampleDesign();
    const moved = movePhase(document, keys.p1, 2).document;
    const problems = designProblems({
      document: moved,
      completenessErrors: [
        { code: 'empty-text', path: '/phases/0/instructions', phaseKey: keys.p1 },
        { code: 'empty-text', path: '/phases/0/items/0/definition/q_text', phaseKey: 'gone', itemKey: 'gone-too' }
      ]
    });

    expect(problems.count).toBe(1);
    expect(problems.entries[0]).toMatchObject({ phaseKey: keys.p1, phaseNumber: 3, targetId: `phase/${keys.p1}/instructions` });
  });

  it('adds the fields that hold saving, on their phase or question', () => {
    const { document, keys } = sampleDesign();
    const problems = designProblems({
      document,
      completenessErrors: [],
      typingProblems: {
        [`${keys.p2}:groupSize`]: { messageKey: 'save_design_invalid_group_size' },
        [`${keys.p1}:duration`]: { messageKey: 'save_design_invalid_phase_duration' },
        [`${keys.p2}:service:polyadic`]: { messageKey: 'save_design_invalid_service_settings' },
        [`${keys.q1}:min_just_length`]: { messageKey: 'edit_error_sd_min_justification_length' }
      }
    });

    expect(problems.entries.map((problem) => [problem.source, problem.targetId])).toEqual([
      [PROBLEM_SOURCES.TYPING, `phase/${keys.p1}/durationMinutes`],
      [PROBLEM_SOURCES.TYPING, `item/${keys.q1}/definition/min_just_length`],
      [PROBLEM_SOURCES.TYPING, `phase/${keys.p2}/stdntAmount`],
      [PROBLEM_SOURCES.TYPING, `phase/${keys.p2}/externalServices/configurations/polyadic`]
    ]);
    // The editor's checks are shown by their fields, not next to them again.
    expect(serverProblemsAt(problems, `phase/${keys.p2}/stdntAmount`)).toEqual([]);
  });

  it('counts the preserve check once with the server\'s error for it', () => {
    const { document, keys } = sampleDesign();
    // Phase 3 keeps phase 2's groups; moved first, it has no team phase before it.
    const moved = movePhase(document, keys.p3, 0).document;

    const before = designProblems({ document: moved, completenessErrors: [] });
    expect(before.entries).toEqual([expect.objectContaining({
      source: PROBLEM_SOURCES.PRESERVE,
      phaseKey: keys.p3,
      messageKey: 'error_no_previous_grouping',
      targetId: `phase/${keys.p3}/grouping_algorithm`
    })]);

    const after = designProblems({
      document: moved,
      completenessErrors: [{
        code: 'preserve-without-earlier-team-phase', path: '/phases/0/grouping_algorithm', phaseKey: keys.p3
      }]
    });
    expect(after.count).toBe(1);
    expect(after.entries[0].source).toBe(PROBLEM_SOURCES.SERVER);
  });
});
