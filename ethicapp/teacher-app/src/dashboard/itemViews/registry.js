// The React dashboard's item views, by item type (#1532, epic #1502): how the
// Respuestas tab shows each item of a phase, in the table (Por participante)
// and in its panel (Por ítem). It builds on the descriptive registry of
// helpers/dashboard-item-views.js (`describe`, `answer`, `groupFigures`,
// reached through `@ethicapp/teacher-helpers`), which both dashboards share
// until the AngularJS one is removed, and adds what only React draws.
//
// An entry, `ITEM_VIEW_REGISTRY[itemType]`, declares:
//
// - `type` and `labelKey`, the type's name in a panel's header;
// - `describe(definition)` and `answer(body)`, the shared registry's own;
// - `cell`: `{ participant, group }`, the table's cells, components of
//   `{ item, row }` (`item` a phaseItems() entry, `row` a table row);
// - `statistics(item, responses, groups, context)`: the panel's figures,
//   from the type's shared statistics module (common/modules/item-statistics/),
//   where `responses` are `[{ participantId, body, submittedAt }]`, each
//   participant's latest response to the item, `groups` a team phase's
//   `[{ groupId, groupNumber, participantIds }]` (none outside one) and
//   `context` `{ participants }`, how many participants the phase's table
//   has;
// - `answeredCount(statistics)`: how many participants answered, for the
//   panel's header;
// - `panel`: `{ width, views }`, where `width` is PANEL_WIDTHS.NARROW (two
//   panels to a row) or PANEL_WIDTHS.WIDE (the whole row), and `views` the
//   type's views, in the order its switch lists them, each `{ key, label,
//   groups, component, table, mark }`: `label` a translation key, `groups`
//   true when the view only fits a phase with groups ("Por grupo"),
//   `component` the drawing and `table` the same data as a plain table
//   ("▦"). Both are components of `{ definition, statistics, selection,
//   onSelect }`:
//   - `definition`: the item as phaseItems() describes it (`number`,
//     `itemKey`, `text`, `plainText`, `leftPole`, `rightPole`, `range`,
//     `justify`, ...);
//   - `statistics`: what `statistics()` returned;
//   - `selection`: the dashboard's selection when it is a mark of this item
//     in this view, `{ itemKey, itemInstanceId, viewKey, markKey, label,
//     participantIds }`, else null (#1533); a mark is pressed when its key
//     is `selection.markKey` (selection.js isSelected);
//   - `onSelect({ itemKey, markKey })`: selects a mark, by a key that stays
//     the same while responses arrive, such as a point's value or a group's
//     id. The panel adds the item and the view.
//
//   `mark(markKey, { definition, statistics, t })`, for a view whose marks
//   select, gives the mark's `{ label, participantIds }` from the current
//   statistics, or null once the mark is gone (an item correction changed
//   the scale, a group left). The dashboard calls it on each render, so the
//   selection follows new responses and the page's language; `label` names
//   the item and the mark (selection.js selectionLabel, "I1 · 3"). A view
//   without marks leaves it out.
//
// The panel container (ItemPanel.jsx) owns the header, the switch, "⤢", "▦"
// and the widths; a view only draws its statistics. A type without an entry,
// or one the dashboard cannot show yet, gets FALLBACK_ITEM_VIEW: answers out
// of participants. Each item type epic of roadmap #1294 adds its entry here,
// with its views under itemViews/<type>/.
import { SEMANTIC_DIFFERENTIAL_TYPE } from '@ethicapp/common/design-templates/sd.template.js';
import { UNAVAILABLE_ITEM_VIEW, itemView } from '@ethicapp/teacher-helpers/dashboard-item-views.js';
import { AnswerValue, NoFigures, Unavailable } from './cells.jsx';
import FallbackAnswers from './fallback/FallbackAnswers.jsx';
import FallbackAnswersTable from './fallback/FallbackAnswersTable.jsx';
import ByGroup from './semanticDifferential/ByGroup.jsx';
import ByGroupTable from './semanticDifferential/ByGroupTable.jsx';
import { MeanAndVariation } from './semanticDifferential/cells.jsx';
import Distribution from './semanticDifferential/Distribution.jsx';
import DistributionTable from './semanticDifferential/DistributionTable.jsx';
import { distributionMark, groupMark } from './semanticDifferential/marks.js';
import { semanticDifferentialPanelStatistics } from './semanticDifferential/statistics.js';

/** A panel's width: two narrow panels to a row, a wide one per row. */
export const PANEL_WIDTHS = Object.freeze({
  NARROW: 'narrow',
  WIDE: 'wide'
});

const RANKABLE_LIST_TYPE = 'rankable-list';
// The open response's type name, which its epic of #1294 will register.
const OPEN_RESPONSE_TYPE = 'open-response';

const DEFAULT_CELLS = Object.freeze({ participant: AnswerValue, group: NoFigures });
const UNAVAILABLE_CELLS = Object.freeze({ participant: Unavailable, group: Unavailable });

// The names of item types without an entry yet, for their fallback panel.
const TYPE_LABEL_KEYS = Object.freeze({
  [SEMANTIC_DIFFERENTIAL_TYPE]: 'dashboard_item_type_semantic_differential',
  [RANKABLE_LIST_TYPE]: 'dashboard_item_type_rankable_list'
});

// Item types whose answers do not fit a table cell: a phase with one of them
// opens on Por ítem the first time (decision of 2026-12-28).
const OPENS_BY_ITEM = new Set([RANKABLE_LIST_TYPE, OPEN_RESPONSE_TYPE]);

const semanticDifferentialEntry = Object.freeze({
  type: SEMANTIC_DIFFERENTIAL_TYPE,
  labelKey: TYPE_LABEL_KEYS[SEMANTIC_DIFFERENTIAL_TYPE],
  describe: itemView(SEMANTIC_DIFFERENTIAL_TYPE).describe,
  answer: itemView(SEMANTIC_DIFFERENTIAL_TYPE).answer,
  cell: Object.freeze({ participant: AnswerValue, group: MeanAndVariation }),
  statistics: semanticDifferentialPanelStatistics,
  answeredCount: (statistics) => statistics.count,
  panel: Object.freeze({
    width: PANEL_WIDTHS.NARROW,
    views: Object.freeze([
      Object.freeze({
        key: 'distribution',
        label: 'dashboard_item_view_distribution',
        groups: false,
        component: Distribution,
        table: DistributionTable,
        mark: distributionMark
      }),
      Object.freeze({
        key: 'groups',
        label: 'dashboard_item_view_groups',
        groups: true,
        component: ByGroup,
        table: ByGroupTable,
        mark: groupMark
      })
    ])
  })
});

/** The item views the dashboard has, by item type. */
export const ITEM_VIEW_REGISTRY = Object.freeze({
  [SEMANTIC_DIFFERENTIAL_TYPE]: semanticDifferentialEntry
});

// The participants who sent a response, once each.
function responderCount(responses) {
  return new Set((Array.isArray(responses) ? responses : []).map((response) => response.participantId)).size;
}

/**
 * The view of an item whose type has no entry: how many participants
 * answered it, out of the phase's participants.
 */
export const FALLBACK_ITEM_VIEW = Object.freeze({
  type: null,
  labelKey: null,
  describe: UNAVAILABLE_ITEM_VIEW.describe,
  answer: UNAVAILABLE_ITEM_VIEW.answer,
  cell: UNAVAILABLE_CELLS,
  statistics: (item, responses, groups, { participants = 0 } = {}) => ({
    count: responderCount(responses),
    participants
  }),
  answeredCount: (statistics) => statistics.count,
  panel: Object.freeze({
    width: PANEL_WIDTHS.NARROW,
    views: Object.freeze([
      Object.freeze({
        key: 'answers',
        label: 'dashboard_item_view_answers',
        groups: false,
        component: FallbackAnswers,
        table: FallbackAnswersTable
      })
    ])
  })
});

/**
 * The entry of an item, a phaseItems() entry: its type's, or
 * FALLBACK_ITEM_VIEW for a type without one or that the dashboard cannot
 * show yet (`available` false, helpers/dashboard-item-views.js).
 * @param {{ itemType?: string, available?: boolean }} item
 */
export function itemViewEntry(item) {
  const type = item?.itemType;
  if (item?.available === false || typeof type !== 'string' || !Object.hasOwn(ITEM_VIEW_REGISTRY, type)) {
    return FALLBACK_ITEM_VIEW;
  }
  return ITEM_VIEW_REGISTRY[type];
}

/**
 * The table's cells of an item: its type's; the plain value for a type the
 * dashboard shows without cells of its own; "no disponible" for a type it
 * cannot show yet.
 * @param {{ itemType?: string, available?: boolean }} item
 */
export function itemCells(item) {
  if (!item?.available) {
    return UNAVAILABLE_CELLS;
  }
  const entry = itemViewEntry(item);
  return entry === FALLBACK_ITEM_VIEW ? DEFAULT_CELLS : entry.cell;
}

/**
 * The translation key of an item type's name, or null for a type the
 * dashboard does not know.
 * @param {unknown} itemType
 */
export function itemTypeLabelKey(itemType) {
  return typeof itemType === 'string' && Object.hasOwn(TYPE_LABEL_KEYS, itemType) ? TYPE_LABEL_KEYS[itemType] : null;
}

/**
 * The views of `entry` that fit the phase: every view in a phase with
 * groups, only those with `groups` false in a phase without.
 * @param {{ panel: { views: Array<{ groups: boolean }> } }} entry
 * @param {{ team: boolean }} phase
 */
export function fittingViews(entry, { team }) {
  return entry.panel.views.filter((view) => team || !view.groups);
}

/**
 * Whether a phase opens on Por ítem the first time: it has an item whose
 * answers do not fit a table cell, a rankable list or an open response.
 * @param {Array<{ itemType?: string }>} items phaseItems() of the phase.
 */
export function opensByItem(items) {
  return (Array.isArray(items) ? items : []).some((item) => OPENS_BY_ITEM.has(item?.itemType));
}
