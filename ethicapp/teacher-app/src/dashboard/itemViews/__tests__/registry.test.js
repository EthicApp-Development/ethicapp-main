// The item view registry (#1532): its entries' contract, the table's cells
// it gives, the views that fit a phase and the first-time view of the
// Respuestas tab.
import { describe, expect, it } from 'vitest';
import { SEMANTIC_DIFFERENTIAL_TYPE } from '@ethicapp/common/design-templates/sd.template.js';
import { catalogText } from '@ethicapp/shared/i18n/catalogs.js';
import { TEACHER_SOURCE_CATALOGS } from '../../../i18n/catalogs.js';
import { RESULTS_VIEWS, defaultResultsView } from '../../responses/table/useResultsView.js';
import { AnswerValue, NoFigures, Unavailable } from '../cells.jsx';
import {
  FALLBACK_ITEM_VIEW,
  ITEM_VIEW_REGISTRY,
  PANEL_WIDTHS,
  fittingViews,
  itemCells,
  itemTypeLabelKey,
  itemViewEntry,
  opensByItem
} from '../registry.js';
import { MeanAndVariation } from '../semanticDifferential/cells.jsx';

const ENTRIES = [...Object.values(ITEM_VIEW_REGISTRY), FALLBACK_ITEM_VIEW];

describe('the item view registry', () => {
  it.each(ENTRIES.map((entry) => [entry.type ?? 'fallback', entry]))('declares the whole contract for %s', (name, entry) => {
    expect(typeof entry.describe).toBe('function');
    expect(typeof entry.answer).toBe('function');
    expect(typeof entry.cell.participant).toBe('function');
    expect(typeof entry.cell.group).toBe('function');
    expect(typeof entry.statistics).toBe('function');
    expect(typeof entry.answeredCount).toBe('function');
    expect(Object.values(PANEL_WIDTHS)).toContain(entry.panel.width);
    expect(entry.panel.views.length).toBeGreaterThan(0);
    for (const view of entry.panel.views) {
      // `mark` is optional: only views whose marks select have it.
      expect(Object.keys(view).filter((key) => key !== 'mark').sort()).toEqual(['component', 'groups', 'key', 'label', 'table']);
      expect(typeof view.component).toBe('function');
      expect(typeof view.table).toBe('function');
      expect(['undefined', 'function']).toContain(typeof view.mark);
    }
  });

  it('names its types and views with keys both catalogs have', () => {
    const keys = [
      ...ENTRIES.flatMap((entry) => entry.panel.views.map((view) => view.label)),
      ...ENTRIES.map((entry) => entry.labelKey).filter(Boolean),
      itemTypeLabelKey('rankable-list')
    ];
    for (const locale of ['es_CL', 'en_US']) {
      expect(keys.filter((key) => catalogText(TEACHER_SOURCE_CATALOGS[locale], key) === undefined)).toEqual([]);
    }
  });

  it('gives the semantic differential a narrow panel with Distribución, and Por grupo in a team phase only', () => {
    const entry = itemViewEntry({ itemType: SEMANTIC_DIFFERENTIAL_TYPE, available: true });

    expect(entry).toBe(ITEM_VIEW_REGISTRY[SEMANTIC_DIFFERENTIAL_TYPE]);
    expect(entry.panel.width).toBe(PANEL_WIDTHS.NARROW);
    expect(fittingViews(entry, { team: false }).map((view) => view.key)).toEqual(['distribution']);
    expect(fittingViews(entry, { team: true }).map((view) => view.key)).toEqual(['distribution', 'groups']);
  });

  it('gives the fallback to a type without an entry and to a type the dashboard cannot show', () => {
    expect(itemViewEntry({ itemType: 'rankable-list', available: false })).toBe(FALLBACK_ITEM_VIEW);
    expect(itemViewEntry({ itemType: 'multiple-choice', available: true })).toBe(FALLBACK_ITEM_VIEW);
    expect(itemViewEntry({ itemType: SEMANTIC_DIFFERENTIAL_TYPE, available: false })).toBe(FALLBACK_ITEM_VIEW);
    expect(itemViewEntry(null)).toBe(FALLBACK_ITEM_VIEW);
    expect(FALLBACK_ITEM_VIEW.statistics({}, [{ participantId: 1 }, { participantId: 1 }, { participantId: 2 }], [], {
      participants: 5
    })).toEqual({ count: 2, participants: 5 });
  });

  it('gives the table its cells by type', () => {
    expect(itemCells({ itemType: SEMANTIC_DIFFERENTIAL_TYPE, available: true }))
      .toEqual({ participant: AnswerValue, group: MeanAndVariation });
    expect(itemCells({ itemType: 'rankable-list', available: false }))
      .toEqual({ participant: Unavailable, group: Unavailable });
    // A type the dashboard shows without cells of its own: the plain value.
    expect(itemCells({ itemType: 'multiple-choice', available: true }))
      .toEqual({ participant: AnswerValue, group: NoFigures });
  });
});

describe('the first-time view of the Respuestas tab', () => {
  it('is Por ítem in a phase with a rankable list or an open response, Por participante otherwise', () => {
    const phase = (...types) => ({ items: types.map((itemType) => ({ itemType })) });

    expect(opensByItem(phase('semantic-differential', 'rankable-list').items)).toBe(true);
    expect(defaultResultsView(phase('semantic-differential', 'rankable-list'))).toBe(RESULTS_VIEWS.ITEMS);
    expect(defaultResultsView(phase('open-response'))).toBe(RESULTS_VIEWS.ITEMS);
    expect(defaultResultsView(phase('semantic-differential'))).toBe(RESULTS_VIEWS.PARTICIPANTS);
    expect(defaultResultsView(phase())).toBe(RESULTS_VIEWS.PARTICIPANTS);
    expect(defaultResultsView(null)).toBe(RESULTS_VIEWS.PARTICIPANTS);
  });
});
