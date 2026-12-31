// @vitest-environment node
// The case library's rows (#1602): the tabs as the AngularJS page builds
// them, a tab's filters, and the library's state in the URL.
import { describe, expect, it } from 'vitest';
import {
  CASES_PAGE_SIZE,
  CASE_IMPORT_STATE_IMPORTABLE,
  CASE_IMPORT_STATE_IMPORTED,
  caseTabCounts,
  caseTables,
  casesQueryFromSearch,
  casesTabView,
  languageNamesByCode,
  processingCases
} from '../index.js';
import { LANGUAGES, caseItem, libraryCases } from './modelFixtures.js';

const names = languageNamesByCode(LANGUAGES);

describe('caseTables', () => {
  it('sorts the lists into the tabs, newest first', () => {
    const tables = caseTables(libraryCases(), names);

    expect(tables.mine.map((row) => row.id)).toEqual([2, 3, 1, 4]);
    expect(tables.archived.map((row) => row.id)).toEqual([5]);
    expect(tables.shared.map((row) => row.id)).toEqual([41, 40]);
    expect(caseTabCounts(tables)).toEqual({ mine: 4, shared: 2, archived: 1 });
  });

  it('gives each row of "My cases" its status, designs, visible action, menu and switch', () => {
    const [inUse, processing] = caseTables(libraryCases(), names).mine;

    expect(inUse).toMatchObject({
      title: 'Vacunas',
      status: { key: 'cases_status_in_use_other', params: { count: 2 }, tone: 'in-use' },
      designs: { none: false, total: { key: 'cases_designs_one', params: { count: 1 } }, others: null },
      primary: { id: 'duplicate-to-edit', key: 'cases_action_duplicate_to_edit' },
      sharing: { disabled: false, reasonKey: null }
    });
    expect(inUse.menu.map((entry) => entry.id)).toEqual(['view', 'new-design', 'duplicate', 'archive', 'delete']);
    expect(inUse.menu.at(-1)).toMatchObject({
      danger: true,
      disabled: true,
      reason: { key: 'cases_delete_in_use_other', params: { count: 2 } }
    });
    expect(processing.status.key).toBe('cases_status_processing');
    expect(processing.meta).toEqual([{ text: 'Español' }]);
  });

  it('gives the archived rows "Restore" and a switch that cannot be used', () => {
    const [archived] = caseTables(libraryCases(), names).archived;

    expect(archived.primary.id).toBe('restore');
    expect(archived.sharing).toEqual({ disabled: true, reasonKey: 'cases_sharing_disabled_archived' });
  });

  it('gives each shared row its import state and a target for a new design with the case', () => {
    const [energy, water] = caseTables(libraryCases(), names).shared;

    expect(water).toMatchObject({
      importState: CASE_IMPORT_STATE_IMPORTED,
      copyId: 4,
      author: 'Ana Rojas',
      license: { text: 'CC BY-NC-SA 4.0' },
      rightsKey: 'rights_status_own_work',
      newDesignTarget: { kind: 'react', to: '/designs/new?caseId=40' }
    });
    expect(water).not.toHaveProperty('newDesignHref');
    expect(energy).toMatchObject({ importState: CASE_IMPORT_STATE_IMPORTABLE, copyId: null });
  });

  it('lists the cases whose PDF is being rendered, in "My cases" and "Archived"', () => {
    expect(processingCases(caseTables(libraryCases(), names)).map((item) => item.id)).toEqual([3, 5]);
  });

  it('builds empty tabs from missing lists', () => {
    expect(caseTables({}, names)).toEqual({ mine: [], archived: [], shared: [] });
    expect(caseTables(undefined)).toEqual({ mine: [], archived: [], shared: [] });
  });
});

describe('casesTabView', () => {
  const tables = caseTables(libraryCases(), names);

  it('filters "My cases" by status and search, with its chips', () => {
    const inUse = casesTabView(tables, 'mine', { status: 'in-use' });
    expect(inUse.rows.map((row) => row.id)).toEqual([2]);
    expect(inUse.chips.map((chip) => [chip.id, chip.active])).toEqual([
      ['all', false], ['ready', false], ['in-use', true], ['shared', false]
    ]);

    const searched = casesTabView(tables, 'mine', { query: 'etica' });
    expect(searched.rows.map((row) => row.id)).toEqual([1]);
    expect(searched.total).toBe(4);

    const none = casesTabView(tables, 'mine', { query: 'nada' });
    expect(none).toMatchObject({ rows: [], hasNoMatches: true });
  });

  it('searches "Shared by others" by its own search, without chips', () => {
    const view = casesTabView(tables, 'shared', { status: 'in-use', query: 'agua' });

    expect(view.rows.map((row) => row.id)).toEqual([40]);
    expect(view.chips).toEqual([]);
  });

  it('shows every archived row', () => {
    expect(casesTabView(tables, 'archived', { query: 'nada' }).rows.map((row) => row.id)).toEqual([5]);
  });

  it('shows a page of rows at a time', () => {
    const own = Array.from({ length: CASES_PAGE_SIZE + 3 }, (_, index) => caseItem({ id: index + 1 }));
    const many = caseTables({ own });

    const first = casesTabView(many, 'mine');
    expect(first.visibleRows).toHaveLength(CASES_PAGE_SIZE);
    expect(first.hasMore).toBe(true);
    expect(casesTabView(many, 'mine', { visibleCount: CASES_PAGE_SIZE * 2 }).hasMore).toBe(false);
  });
});

describe('casesQueryFromSearch', () => {
  it('reads the tab, the status filter and the search from the URL', () => {
    expect(casesQueryFromSearch(new URLSearchParams('tab=archived&status=pdf-error&q=%20agua%20')))
      .toEqual({ tab: 'archived', status: 'pdf-error', query: 'agua' });
  });

  it('falls back to the defaults', () => {
    expect(casesQueryFromSearch({ tab: 'other', status: 'other' })).toEqual({ tab: 'mine', status: 'all', query: '' });
    expect(casesQueryFromSearch(null)).toEqual({ tab: 'mine', status: 'all', query: '' });
  });
});
