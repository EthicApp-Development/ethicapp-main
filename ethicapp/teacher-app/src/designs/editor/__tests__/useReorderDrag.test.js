import { describe, expect, it } from 'vitest';
import { dropIndex } from '../common/useReorderDrag.js';

describe('dropIndex', () => {
  it.each([
    // from, target, after, expected
    [0, 2, true, 2],
    [0, 2, false, 1],
    [2, 0, false, 0],
    [2, 0, true, 1],
    [1, 1, false, 1],
    [1, 1, true, 1],
    [1, 2, false, 1],
    [1, 0, true, 1]
  ])('from %i over row %i (after: %s) ends at %i', (from, target, after, expected) => {
    expect(dropIndex(from, target, after)).toBe(expected);
  });
});
