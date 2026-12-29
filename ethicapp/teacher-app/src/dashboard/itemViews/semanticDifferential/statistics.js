// The statistics a semantic differential's panel draws (#1532, epic #1502),
// from the shared module (common/modules/item-statistics/semantic-differential.js)
// over the responses the dashboard state holds. Each body goes through the
// item view's `answer()` and `answerBody()` (helpers/dashboard-item-views.js)
// first, as the response table's rows and group figures do, so the panel and
// the table count the same answers.
import { SEMANTIC_DIFFERENTIAL_TYPE } from '@ethicapp/common/design-templates/sd.template.js';
import { semanticDifferentialStatistics } from '@ethicapp/common/item-statistics/index.js';
import { itemView } from '@ethicapp/teacher-helpers/dashboard-item-views.js';

const view = itemView(SEMANTIC_DIFFERENTIAL_TYPE);

function hasJustification(body) {
  return typeof body?.justification === 'string' && body.justification.trim() !== '';
}

/**
 * The panel's statistics of one semantic differential item: the module's
 * `{ count, completeCount, distribution, mean, standardDeviation,
 * coefficientOfVariation, groups }`, plus
 *
 * - `justifiedCount`: the counted answers that carry a justification;
 * - in each group, `groupNumber` and `figures`, the group's `{ average, cv }`
 *   as the table's summary row shows them ("3.00", "0.33", or "-").
 *
 * @param {object} item A phaseItems() entry (its `range` and `justify`).
 * @param {Array<{ participantId: number, body: object|null }>} responses
 *     Each participant's latest response to the item.
 * @param {Array<{ groupId: unknown, groupNumber: number, participantIds: Array<number> }>} groups
 *     A team phase's groups, in order; none outside one.
 */
export function semanticDifferentialPanelStatistics(item, responses, groups = []) {
  const counted = (Array.isArray(responses) ? responses : [])
    .map(({ participantId, body }) => ({ participantId, answer: view.answer(body) }))
    .filter(({ answer }) => answer.value !== null)
    .map(({ participantId, answer }) => ({ participantId, body: view.answerBody(answer) }));
  const definition = view.statisticsDefinition(item);
  const given = Array.isArray(groups) ? groups : [];
  const statistics = semanticDifferentialStatistics(
    definition,
    counted,
    given.map(({ groupId, participantIds }) => ({ groupId, participantIds }))
  );
  const onScale = new Set(statistics.distribution.flatMap((point) => point.participantIds));

  return {
    ...statistics,
    justifiedCount: counted
      .filter(({ participantId, body }) => onScale.has(participantId) && hasJustification(body))
      .length,
    groups: statistics.groups.map((group, index) => ({
      ...group,
      groupNumber: given[index]?.groupNumber ?? null,
      figures: view.groupFigures(group)
    }))
  };
}
