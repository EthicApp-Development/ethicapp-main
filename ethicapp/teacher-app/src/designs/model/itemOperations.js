// Item operations of the design editor's model (#1552, epic #1505): add by
// type, duplicate, move and delete, on an ethicapp-design/v2 document, each
// answering as operationResults.js says. The document passed in is never
// changed. The rules are the AngularJS editor's
// (helpers/phase-edition-helpers.js, helpers/context-items.js):
//
// - items keep their keys when they move and when others are added or
//   deleted; a duplicate gets a new key;
// - a phase holds at most the limit of items of each type
//   (common/modules/item-type-limits.js): an add, a duplicate or a move into
//   another phase past it is refused with ITEM_LIMIT_REACHED;
// - `externalServices.contextItemKeys` names items of the same phase: a new,
//   copied or arriving item joins an explicit list, so it is selected by
//   default, and a deleted or departing item leaves it (a list left empty is
//   removed, which means every item).
//
// moveItem(itemKey, toPhaseKey, toIndex) is one operation, also between
// phases (decision 6 of the editor proposal): the item keeps its key and its
// content, and nothing else in either phase changes.
import { duplicateItemAt, removeItemAt } from '@ethicapp/teacher-helpers/phase-edition-helpers.js';
import { forgetContextItem, selectNewContextItem } from '@ethicapp/teacher-helpers/context-items.js';
import { fitsAnotherItemOfType, itemLimitPerPhase } from '@ethicapp/common/item-type-limits.js';
import { CHANGE_KINDS } from './changes.js';
import { findItem, findPhase, itemLabel, itemsOf } from './designDocument.js';
import { isAddableItemType, newItemOfType } from './itemTemplates.js';
import { OPERATION_REFUSALS, applied, refused, unchanged } from './operationResults.js';

// A copy of the phase that the helpers may write into: its own items list
// and its own externalServices object (the context items list is rewritten
// there). Items and every other value are shared.
function editablePhase(phase) {
  const copy = { ...phase, items: [...itemsOf(phase)] };
  if (phase.externalServices && typeof phase.externalServices === 'object') {
    copy.externalServices = { ...phase.externalServices };
  }
  return copy;
}

function withPhases(document, replacements) {
  return {
    ...document,
    phases: document.phases.map((phase, index) => replacements.get(index) ?? phase)
  };
}

function limitRefusal(phase, itemType) {
  if (fitsAnotherItemOfType(phase, itemType)) {
    return null;
  }
  return refused(OPERATION_REFUSALS.ITEM_LIMIT_REACHED, {
    phaseKey: phase.key,
    itemType,
    limit: itemLimitPerPhase(itemType)
  });
}

/**
 * Why an item of `itemType` cannot be added to the phase, or null when it
 * can: for the type picker, which offers only the types that fit.
 */
export function addItemRefusal(document, phaseKey, itemType) {
  const found = findPhase(document, phaseKey);
  if (!found) {
    return refused(OPERATION_REFUSALS.PHASE_NOT_FOUND, { phaseKey });
  }
  if (!isAddableItemType(itemType)) {
    return refused(OPERATION_REFUSALS.UNKNOWN_ITEM_TYPE, { itemType });
  }
  return limitRefusal(found.phase, itemType);
}

/** Why the item cannot be duplicated, or null when it can. */
export function duplicateItemRefusal(document, itemKey) {
  const found = findItem(document, itemKey);
  if (!found) {
    return refused(OPERATION_REFUSALS.ITEM_NOT_FOUND, { itemKey });
  }
  return limitRefusal(found.phase, found.item.type);
}

/**
 * Why the item cannot move to the phase, or null when it can. A move within
 * its phase is always possible.
 */
export function moveItemRefusal(document, itemKey, toPhaseKey) {
  const found = findItem(document, itemKey);
  if (!found) {
    return refused(OPERATION_REFUSALS.ITEM_NOT_FOUND, { itemKey });
  }
  const target = findPhase(document, toPhaseKey);
  if (!target) {
    return refused(OPERATION_REFUSALS.PHASE_NOT_FOUND, { phaseKey: toPhaseKey });
  }
  return target.phase === found.phase ? null : limitRefusal(target.phase, found.item.type);
}

/**
 * Adds a new item of the type to the phase, at `index` (from 0; the end when
 * left out or past it), selected as context for the phase's agents.
 * @param {object} document
 * @param {string} phaseKey
 * @param {string} itemType - One of ADDABLE_ITEM_TYPES.
 * @param {{ index?: number }} [options]
 */
export function addItem(document, phaseKey, itemType, { index } = {}) {
  const refusal = addItemRefusal(document, phaseKey, itemType);
  if (refusal) {
    return refusal;
  }
  const { phase, phaseIndex, phaseNumber } = findPhase(document, phaseKey);
  const item = newItemOfType(itemType);
  const copy = editablePhase(phase);
  const at = Number.isInteger(index) ? Math.min(Math.max(index, 0), copy.items.length) : copy.items.length;
  copy.items.splice(at, 0, item);
  selectNewContextItem(copy, item.key);
  return applied(withPhases(document, new Map([[phaseIndex, copy]])), {
    kind: CHANGE_KINDS.ITEM_ADDED,
    itemKey: item.key,
    itemType,
    itemNumber: at + 1,
    phaseKey,
    phaseNumber
  });
}

/**
 * Copies the item right after it, with a new key, selected as context for
 * the phase's agents.
 */
export function duplicateItem(document, itemKey) {
  const refusal = duplicateItemRefusal(document, itemKey);
  if (refusal) {
    return refusal;
  }
  const found = findItem(document, itemKey);
  const copy = editablePhase(found.phase);
  // The helper inserts a deep copy of the item, with a new key.
  const duplicate = duplicateItemAt(copy, found.itemIndex);
  return applied(withPhases(document, new Map([[found.phaseIndex, copy]])), {
    kind: CHANGE_KINDS.ITEM_DUPLICATED,
    itemKey: duplicate.key,
    itemType: duplicate.type,
    itemNumber: found.itemNumber + 1,
    itemLabel: itemLabel(duplicate),
    sourceKey: itemKey,
    phaseKey: found.phase.key,
    phaseNumber: found.phaseNumber
  });
}

/**
 * Moves the item to `toIndex` (from 0, clamped) among the items of the phase
 * `toPhaseKey`: its own phase or another one.
 */
export function moveItem(document, itemKey, toPhaseKey, toIndex) {
  const refusal = moveItemRefusal(document, itemKey, toPhaseKey);
  if (refusal) {
    return refusal;
  }
  const found = findItem(document, itemKey);
  const target = findPhase(document, toPhaseKey);
  const samePhase = target.phase === found.phase;

  const source = editablePhase(found.phase);
  source.items.splice(found.itemIndex, 1);
  const destination = samePhase ? source : editablePhase(target.phase);
  const last = destination.items.length;
  const at = Number.isInteger(toIndex) ? Math.min(Math.max(toIndex, 0), last) : last;
  if (samePhase && at === found.itemIndex) {
    return unchanged(document);
  }
  destination.items.splice(at, 0, found.item);
  if (!samePhase) {
    forgetContextItem(source, itemKey);
    selectNewContextItem(destination, itemKey);
  }

  const replacements = new Map([[found.phaseIndex, source], [target.phaseIndex, destination]]);
  return applied(withPhases(document, replacements), {
    kind: CHANGE_KINDS.ITEM_MOVED,
    itemKey,
    itemType: found.item.type,
    itemLabel: itemLabel(found.item),
    from: { phaseKey: found.phase.key, phaseNumber: found.phaseNumber, itemNumber: found.itemNumber },
    to: { phaseKey: toPhaseKey, phaseNumber: target.phaseNumber, itemNumber: at + 1 }
  });
}

/**
 * Deletes the item, and removes its key from the phase's context items. The
 * other items keep their keys.
 */
export function deleteItem(document, itemKey) {
  const found = findItem(document, itemKey);
  if (!found) {
    return refused(OPERATION_REFUSALS.ITEM_NOT_FOUND, { itemKey });
  }
  const copy = editablePhase(found.phase);
  removeItemAt(copy, found.itemIndex);
  return applied(withPhases(document, new Map([[found.phaseIndex, copy]])), {
    kind: CHANGE_KINDS.ITEM_DELETED,
    itemKey,
    itemType: found.item.type,
    itemNumber: found.itemNumber,
    itemLabel: itemLabel(found.item),
    phaseKey: found.phase.key,
    phaseNumber: found.phaseNumber
  });
}
