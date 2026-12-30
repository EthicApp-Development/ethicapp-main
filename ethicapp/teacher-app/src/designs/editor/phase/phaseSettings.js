// The rules of the phase's settings in the inspector (#1557, epic #1505),
// those of the AngularJS editor's components: grouping-mode-selector,
// numeric-input-with-spinbutton (group size from 2 to 10, duration from 1 to
// 180 minutes, helpers/phase-duration.js) and previous-phases-selector.
// Plain functions, no React.
import {
  PHASE_DURATION_MAX_MINUTES,
  PHASE_DURATION_MIN_MINUTES
} from '@ethicapp/teacher-helpers/phase-duration.js';
import { previousPhaseChoices } from '@ethicapp/teacher-helpers/phase-edition-helpers.js';
import { phasesOf } from '../../model/designDocument.js';
import { phasesPreservingWithoutTeamPhase } from '../preserveGrouping.js';

/** How a team phase forms its groups (`grouping_algorithm`), in the selector's order. */
export const GROUPING_OPTIONS = Object.freeze([
  Object.freeze({ value: 'random', labelKey: 'random_groups_description_text' }),
  Object.freeze({ value: 'preserve', labelKey: 'preserve_groups_description_text' })
]);

/** The group size field's limits, as today's editor offers them. */
export const GROUP_SIZE_LIMITS = Object.freeze({ min: 2, max: 10 });

/** The duration field's limits, the server's (helpers/phase-duration.js). */
export const DURATION_LIMITS = Object.freeze({ min: PHASE_DURATION_MIN_MINUTES, max: PHASE_DURATION_MAX_MINUTES });

/**
 * The translation keys of the grouping choice's problems, which the server
 * reports as completeness errors (#1325): no method chosen; keeping the
 * groups in the first phase; keeping them with no earlier team phase that
 * forms groups (the rule of ../preserveGrouping.js, the server's). Empty for
 * an individual phase.
 * @param {object} document
 * @param {number} phaseIndex
 * @returns {string[]}
 */
export function groupingProblemKeys(document, phaseIndex) {
  const phase = phasesOf(document)[phaseIndex];
  if (phase?.mode !== 'team') {
    return [];
  }
  const algorithm = phase.grouping_algorithm ?? null;
  if (algorithm === null || algorithm === '') {
    return ['error_must_select_grouping_algorithm'];
  }
  if (algorithm !== 'preserve') {
    return [];
  }
  if (phaseIndex === 0) {
    return ['error_cannot_preserve_groups_phase1'];
  }
  const marked = phasesPreservingWithoutTeamPhase(document).some((entry) => entry.phaseKey === phase.key);
  return marked ? ['error_no_previous_grouping'] : [];
}

/**
 * The whole number a field holds, or null for anything else (empty, a
 * decimal, a sign, letters).
 * @param {string} text
 * @returns {number|null}
 */
export function wholeNumberOf(text) {
  const trimmed = String(text ?? '').trim();
  return /^[0-9]+$/u.test(trimmed) ? Number(trimmed) : null;
}

/** Whether `value` is a whole number within `{ min, max }`. */
export function isWithin(value, { min, max }) {
  return Number.isInteger(value) && value >= min && value <= max;
}

/**
 * The value a step button gives: `value` plus `delta`, within the limits; a
 * field without a valid value starts from the nearest limit.
 * @param {number|null|undefined} value
 * @param {number} delta - +1 or -1.
 * @param {{ min: number, max: number }} limits
 */
export function steppedValue(value, delta, limits) {
  if (!isWithin(value, limits)) {
    return delta > 0 ? limits.min : limits.max;
  }
  return Math.min(limits.max, Math.max(limits.min, value + delta));
}

/**
 * The earlier phases whose responses the phase may show, numbered as the
 * editor numbers them, with their mode: `{ key, number, team }`.
 * @param {object} document
 * @param {number} phaseIndex
 */
export function previousPhaseRows(document, phaseIndex) {
  const phases = phasesOf(document);
  return previousPhaseChoices(document, phaseIndex)
    .map((choice) => ({ ...choice, team: phases[choice.number - 1]?.mode === 'team' }));
}
