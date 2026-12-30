// @vitest-environment node
// The Activities page's tab, status filter and search in the URL (#1578).
import { describe, expect, it } from 'vitest';
import {
  activitiesQueryFromSearch,
  activitiesSearchParams,
  applySearchChange,
  clearFiltersChange,
  searchChange,
  selectStatusChange,
  selectTabChange
} from '../index.js';

function toUrl(state) {
  return applySearchChange(new URLSearchParams(), { params: activitiesSearchParams(state) });
}

describe('the Activities page\'s URL', () => {
  it.each([
    [{ tab: 'ongoing', status: 'all', query: '' }, ''],
    [{ tab: 'finished', status: 'all', query: 'ética 2' }, 'tab=finished&q=%C3%A9tica+2'],
    [{ tab: 'ongoing', status: 'not-started', query: '' }, 'status=not-started'],
    [{ tab: 'archived', status: 'in-progress', query: 'k00' }, 'tab=archived&status=in-progress&q=k00']
  ])('round-trips %o through ?%s', (state, search) => {
    const url = toUrl(state);

    expect(url.toString()).toBe(search);
    expect(activitiesQueryFromSearch(url)).toEqual(state);
    expect(activitiesQueryFromSearch(new URLSearchParams(search))).toEqual(state);
  });

  it('reads a plain object as well, and falls back to the defaults for unknown values', () => {
    expect(activitiesQueryFromSearch({ tab: 'deleted', status: 'paused', q: '   ' })).toEqual({ tab: 'ongoing', status: 'all', query: '' });
    expect(activitiesQueryFromSearch(null)).toEqual({ tab: 'ongoing', status: 'all', query: '' });
    expect(activitiesQueryFromSearch({ q: `  ${'a'.repeat(250)} ` }).query).toHaveLength(200);
  });

  it('leaves defaults out', () => {
    expect(activitiesSearchParams({})).toEqual({ tab: null, status: null, q: null });
    expect(activitiesSearchParams({ tab: 'ongoing', status: 'all', query: '  ' })).toEqual({ tab: null, status: null, q: null });
  });

  it('clears the filters with a new history entry when the tab changes', () => {
    const current = new URLSearchParams('status=not-started&q=salud&other=1');
    const change = selectTabChange('archived');

    expect(change.replace).toBe(false);
    expect(applySearchChange(current, change).toString()).toBe('other=1&tab=archived');
    expect(applySearchChange(new URLSearchParams('tab=archived'), selectTabChange('ongoing')).toString()).toBe('');
  });

  it('adds a history entry for a chip and replaces it while typing', () => {
    const current = new URLSearchParams('q=salud');

    const chip = selectStatusChange('in-progress');
    const typed = searchChange('  datos ');

    expect(chip.replace).toBe(false);
    expect(applySearchChange(current, chip).toString()).toBe('q=salud&status=in-progress');
    expect(typed.replace).toBe(true);
    expect(applySearchChange(current, typed).toString()).toBe('q=datos');
    expect(applySearchChange(current, searchChange('')).toString()).toBe('');
    expect(applySearchChange(new URLSearchParams('status=in-progress'), selectStatusChange('all')).toString()).toBe('');
  });

  it('clears the status and the search but keeps the tab', () => {
    const current = new URLSearchParams('tab=finished&status=not-started&q=salud');

    expect(applySearchChange(current, clearFiltersChange()).toString()).toBe('tab=finished');
  });
});
