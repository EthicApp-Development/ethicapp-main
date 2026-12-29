// Phase operations of the design editor's model (#1552, epic #1505): add,
// duplicate, move to a position and delete, on an ethicapp-design/v2
// document, each answering as operationResults.js says. The document passed
// in is never changed: each operation edits a copy with the AngularJS
// editor's helpers (helpers/phase-edition-helpers.js), so both editors keep
// the same rules:
//
// - phases keep their keys when they move and when others are added or
//   deleted; a duplicate gets new keys, for the phase and each item;
// - `prevPhasesResponse` names earlier phases only: deleting a phase removes
//   its key from the later phases, and a move keeps in each phase only the
//   phases that still come before it (keepEarlierPreviousPhases);
// - a duplicate's `externalServices.contextItemKeys` name its own copies.
import {
  duplicatePhaseAt,
  keepEarlierPreviousPhases,
  removePhaseAt
} from '@ethicapp/teacher-helpers/phase-edition-helpers.js';
import { newPhase } from '@ethicapp/common/design-templates/design-v2.template.js';
import { CHANGE_KINDS } from './changes.js';
import { findPhase, isDesignDocument, itemsOf, phasesOf } from './designDocument.js';
import { OPERATION_REFUSALS, applied, refused, unchanged } from './operationResults.js';

function clampIndex(index, length) {
  const whole = Number.isInteger(index) ? index : length - 1;
  return Math.min(Math.max(whole, 0), Math.max(length - 1, 0));
}

function previousPhasesOf(phase) {
  return Array.isArray(phase?.prevPhasesResponse) ? phase.prevPhasesResponse : [];
}

// The later phases that stopped showing a phase's responses between two
// versions of the design, by key: `[{ phaseKey, phaseNumber, droppedKeys }]`.
function previousPhasesDropped(before, after) {
  const kept = new Map(phasesOf(after).map((phase, index) => [phase.key, { phase, index }]));
  const dropped = [];
  for (const phase of phasesOf(before)) {
    const now = kept.get(phase.key);
    if (!now) {
      continue;
    }
    const remaining = previousPhasesOf(now.phase);
    const droppedKeys = previousPhasesOf(phase).filter((key) => !remaining.includes(key));
    if (droppedKeys.length > 0) {
      dropped.push({ phaseKey: phase.key, phaseNumber: now.index + 1, droppedKeys });
    }
  }
  return dropped;
}

/**
 * Adds a new individual phase with no items at the end of the design
 * (design-v2.template.js newPhase).
 */
export function addPhase(document) {
  if (!isDesignDocument(document)) {
    return refused(OPERATION_REFUSALS.NOT_A_DESIGN);
  }
  const phase = newPhase();
  const next = { ...document, phases: [...document.phases, phase] };
  return applied(next, {
    kind: CHANGE_KINDS.PHASE_ADDED,
    phaseKey: phase.key,
    phaseNumber: next.phases.length
  });
}

/**
 * Copies the phase right after it, with new keys for the copy and its
 * items. The copy shows the responses of the same earlier phases.
 */
export function duplicatePhase(document, phaseKey) {
  const found = findPhase(document, phaseKey);
  if (!found) {
    return refused(OPERATION_REFUSALS.PHASE_NOT_FOUND, { phaseKey });
  }
  const next = { ...document, phases: [...document.phases] };
  // The helper inserts a deep copy, so the source phase is never touched.
  const copy = duplicatePhaseAt(next, found.phaseIndex);
  return applied(next, {
    kind: CHANGE_KINDS.PHASE_DUPLICATED,
    phaseKey: copy.key,
    phaseNumber: found.phaseNumber + 1,
    sourceKey: phaseKey,
    sourceNumber: found.phaseNumber,
    itemCount: itemsOf(copy).length
  });
}

/**
 * Moves the phase to `toIndex` (from 0; clamped to the design's phases), the
 * others keeping their order. Each phase then keeps only the previous phases
 * that still come before it.
 */
export function movePhase(document, phaseKey, toIndex) {
  const found = findPhase(document, phaseKey);
  if (!found) {
    return refused(OPERATION_REFUSALS.PHASE_NOT_FOUND, { phaseKey });
  }
  const target = clampIndex(toIndex, document.phases.length);
  if (target === found.phaseIndex) {
    return unchanged(document);
  }
  const phases = document.phases.filter((phase) => phase !== found.phase);
  phases.splice(target, 0, found.phase);
  // keepEarlierPreviousPhases writes into the phases it trims: copy them.
  const next = { ...document, phases: phases.map((phase) => ({ ...phase })) };
  keepEarlierPreviousPhases(next);
  // Untouched phases keep the object they had.
  next.phases = next.phases.map((phase, index) => (
    previousPhasesOf(phase) === previousPhasesOf(phases[index]) ? phases[index] : phase
  ));
  return applied(next, {
    kind: CHANGE_KINDS.PHASE_MOVED,
    phaseKey,
    from: { phaseNumber: found.phaseNumber },
    to: { phaseNumber: target + 1 },
    previousPhasesDropped: previousPhasesDropped(document, next)
  });
}

/**
 * Deletes the phase, with its items, and removes its key from the later
 * phases' previous phases. Nothing else changes.
 */
export function deletePhase(document, phaseKey) {
  const found = findPhase(document, phaseKey);
  if (!found) {
    return refused(OPERATION_REFUSALS.PHASE_NOT_FOUND, { phaseKey });
  }
  // removePhaseAt rewrites the later phases' lists: give it copies.
  const next = {
    ...document,
    phases: document.phases.map((phase, index) => (index > found.phaseIndex ? { ...phase } : phase))
  };
  removePhaseAt(next, found.phaseIndex);
  return applied(next, {
    kind: CHANGE_KINDS.PHASE_DELETED,
    phaseKey,
    phaseNumber: found.phaseNumber,
    itemCount: itemsOf(found.phase).length,
    previousPhasesDropped: previousPhasesDropped(document, next)
  });
}
