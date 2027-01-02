// What the rail's cards show of the activity (#1528, epic #1502), as plain
// functions over the descriptor, its design snapshot and a started phase's
// data. The labels and the reading of a design phase come from the design
// tab's helpers (src/dashboard/tabs/), which the design view also uses.
import { groupingAlgorithmLabelKey } from '../tabs/phaseLabels.js';
import { previousPhaseNumbers } from '../tabs/phaseDescriptionView.js';
import { phaseHasInstructions } from '@ethicapp/common/phase-instructions.js';

/** The rail's layouts: the left column from 1200 px, or sections below it. */
export const RAIL_LAYOUTS = Object.freeze({ WIDE: 'wide', NARROW: 'narrow' });

/**
 * The design phase of a started phase: by its key, else by its number, as
 * DashboardController.getDesignPhaseForDescriptor finds it. Null without one.
 * @param {{ phases?: object[] }|null} design
 * @param {{ number?: number, phaseKey?: string }|null} phaseDescriptor
 */
export function designPhaseOf(design, phaseDescriptor) {
  const phases = Array.isArray(design?.phases) ? design.phases : [];
  const phaseKey = phaseDescriptor?.phaseKey;
  const byKey = typeof phaseKey === 'string' ? phases.find((phase) => phase?.key === phaseKey) : null;
  if (byKey) {
    return byKey;
  }

  const number = Number(phaseDescriptor?.number);
  return phases.find((phase, index) => Number(phase?.number || index + 1) === number) ?? null;
}

/** Whether a navigator row is the selected phase: only a started one. */
export function isSelectedRow(row, selectedPhaseId) {
  return Boolean(row?.started) && selectedPhaseId !== null && selectedPhaseId !== undefined &&
    Number(row.phaseId) === Number(selectedPhaseId);
}

function hasText(value) {
  return typeof value === 'string' && value.trim() !== '';
}

/**
 * The features of a phase as the "This phase" card's chips, in order. Each chip
 * is `{ id, key, params?, labelKey?, titleKey? }`: `key` is the chip's text,
 * `labelKey` a label before it ("Duration: 15 min") and `titleKey` its tip.
 */
export function phaseChips(design, designPhase) {
  if (!designPhase) {
    return [];
  }

  const team = designPhase.mode === 'team';
  const chips = [{
    id: 'mode',
    key: team ? 'activity_bar_phase_mode_team' : 'activity_bar_phase_mode_individual'
  }];

  const minutes = Number(designPhase.durationMinutes);
  if (Number.isFinite(minutes) && minutes > 0) {
    chips.push({ id: 'duration', key: 'phase_duration_minutes', params: { minutes }, labelKey: 'phase_duration_label' });
  }
  if (team) {
    chips.push({ id: 'anonymity', key: designPhase.anonymous ? 'dashboard_chip_anonymous' : 'dashboard_chip_identified' });
    if (designPhase.chat) {
      chips.push({ id: 'chat', key: 'dashboard_chip_chat' });
    }
    const size = Number(designPhase.stdntAmount);
    if (Number.isFinite(size) && size > 0) {
      chips.push({ id: 'group-size', key: 'dashboard_chip_group_size', params: { size } });
    }
    const grouping = groupingAlgorithmLabelKey(designPhase.grouping_algorithm);
    if (grouping) {
      chips.push({ id: 'grouping', key: grouping, titleKey: 'grouping_algorithm_label' });
    }
  }

  const previous = previousPhaseNumbers(design, designPhase);
  if (previous.length > 0) {
    chips.push({
      id: 'previous-phases',
      key: 'dashboard_chip_previous_phases',
      params: { phases: previous.join(', ') },
      titleKey: 'previous_phases_label'
    });
  }
  return chips;
}

/**
 * The phase's instructions, `{ text, contentType }`, or null without any: a
 * blank text, or a phase without instructions (`hasInstructions: false`,
 * #1491), whatever text it keeps.
 */
export function phaseInstructions(designPhase) {
  if (!phaseHasInstructions(designPhase) || !hasText(designPhase?.instructions)) {
    return null;
  }
  return { text: designPhase.instructions, contentType: designPhase.instructionsContentType ?? null };
}

/**
 * The phase's items as the legend of the response table's columns: the
 * started phase's items (phaseItems(), numbered as the columns, corrections
 * included), each with `minWords`, the justification's minimum length that
 * the design's item asks for, or 0.
 * @param {object[]} items - A started phase's `items`.
 * @param {object|null} designPhase
 */
export function phaseLegend(items, designPhase) {
  const designItems = Array.isArray(designPhase?.items) ? designPhase.items : [];
  return (Array.isArray(items) ? items : []).map((item) => {
    const designItem = designItems.find((candidate) => candidate?.key && candidate.key === item.itemKey);
    const minWords = Number(designItem?.definition?.min_just_length);
    return { ...item, minWords: item.justify && Number.isInteger(minWords) && minWords > 0 ? minWords : 0 };
  });
}

/**
 * What a collapsed "AI services" section says: "turned off", the number of
 * services, or nothing. `{ key, params }` or null.
 */
export function aiServicesSummary(serviceCount, turnedOff) {
  if (turnedOff) {
    return { key: 'dashboard_ai_services_summary_off', params: {} };
  }
  if (serviceCount === 1) {
    return { key: 'dashboard_ai_services_summary_one', params: { count: 1 } };
  }
  if (serviceCount > 1) {
    return { key: 'dashboard_ai_services_summary_other', params: { count: serviceCount } };
  }
  return null;
}

/** A case's title with its author, as the activity card shows it. */
export function caseLabel(caseItem) {
  if (!caseItem) {
    return '';
  }
  const author = [caseItem.authorFirstname, caseItem.authorLastname].filter(Boolean).join(' ');
  return author ? `${caseItem.title} (${author})` : String(caseItem.title ?? '');
}

/** Whether a clamped element hides part of its content. */
export function isClampedOverflowing(element) {
  return Boolean(element) && element.scrollHeight > element.clientHeight + 1;
}
