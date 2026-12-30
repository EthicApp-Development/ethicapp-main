import { describe, expect, it } from 'vitest';
import { sampleDesign } from '../../__tests__/editorTestSupport.jsx';
import { groupingProblemKeys, steppedValue, wholeNumberOf } from '../phaseSettings.js';

describe('phaseSettings', () => {
  it('reads whole numbers only', () => {
    expect(wholeNumberOf(' 12 ')).toBe(12);
    for (const text of ['', '1.5', '-3', '3a', '+4']) {
      expect(wholeNumberOf(text)).toBeNull();
    }
  });

  it('steps within the limits, starting from the nearest limit', () => {
    const limits = { min: 2, max: 10 };
    expect(steppedValue(3, 1, limits)).toBe(4);
    expect(steppedValue(10, 1, limits)).toBe(10);
    expect(steppedValue(2, -1, limits)).toBe(2);
    expect(steppedValue(null, 1, limits)).toBe(2);
    expect(steppedValue(40, -1, limits)).toBe(10);
  });

  it('names the grouping problems the server reports', () => {
    const { document } = sampleDesign();
    expect(groupingProblemKeys(document, 0)).toEqual([]);
    expect(groupingProblemKeys(document, 1)).toEqual([]);
    expect(groupingProblemKeys(document, 2)).toEqual([]);

    document.phases[1].grouping_algorithm = null;
    expect(groupingProblemKeys(document, 1)).toEqual(['error_must_select_grouping_algorithm']);
    expect(groupingProblemKeys(document, 2)).toEqual(['error_no_previous_grouping']);

    document.phases[0] = { ...document.phases[0], mode: 'team', grouping_algorithm: 'preserve' };
    expect(groupingProblemKeys(document, 0)).toEqual(['error_cannot_preserve_groups_phase1']);
  });
});
