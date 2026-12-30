// What the delete confirmation of a phase lists (#1555, frame E of
// docs/design/design-editor/): what goes with the phase, and what changes in
// the others. Plain function over the model's queries; numbers are the
// phases' numbers before the delete, as the teacher sees them when asked.
import { deletePhase, findPhase, phaseDeletionImpact } from '../model/index.js';
import { phaseFacts } from './phaseFacts.js';
import { preserveProblemKeys } from './preserveGrouping.js';

/**
 * @returns {null|{ phaseKey: string, phaseNumber: number,
 *     items: Array<{ itemKey: string, itemNumber: number, itemType: string }>,
 *     serviceIds: string[],
 *     stopsShowing: number[],
 *     preserveLost: number[],
 *     renumber: null|{ first: number, last: number } }}
 *   `stopsShowing`: the later phases that show its responses; `preserveLost`:
 *   the team phases that keep earlier groups and would have none to keep;
 *   `renumber`: the later phases, which each take the number before theirs.
 */
export function phaseDeletionView(document, phaseKey) {
  const impact = phaseDeletionImpact(document, phaseKey);
  if (!impact) {
    return null;
  }
  const { phaseIndex } = findPhase(document, phaseKey);
  const result = deletePhase(document, phaseKey);
  const before = preserveProblemKeys(document);
  const numberOf = new Map(document.phases.map((phase, index) => [phase.key, index + 1]));
  const preserveLost = [...preserveProblemKeys(result.document)]
    .filter((key) => !before.has(key))
    .map((key) => numberOf.get(key))
    .sort((left, right) => left - right);
  const phaseCount = document.phases.length;
  return {
    phaseKey,
    phaseNumber: impact.phaseNumber,
    items: impact.items.map(({ itemKey, itemNumber, itemType }) => ({ itemKey, itemNumber, itemType })),
    serviceIds: phaseFacts(document, phaseIndex).serviceIds,
    stopsShowing: impact.shownIn.map((entry) => entry.phaseNumber),
    preserveLost,
    renumber: impact.phaseNumber < phaseCount ? { first: impact.phaseNumber + 1, last: phaseCount } : null
  };
}
