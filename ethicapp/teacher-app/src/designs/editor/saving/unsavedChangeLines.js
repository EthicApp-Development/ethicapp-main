// The unsaved changes as sentences (#1556), for the banner of a save refused
// with DESIGN_CHANGED and for "Copiar mis cambios". The model lists the
// changes (unsavedChanges of editHistory.js); changeText.js gives most of
// them a sentence. A text or a setting says where it was edited, so the
// teacher knows what to redo after reloading.
import { CHANGE_KINDS } from '../../model/index.js';
import { changeText } from '../changeText.js';

function fieldText(change, t) {
  if (change.itemKey && Number.isInteger(change.itemNumber)) {
    return t('design_editor_saving_change_field_item', {
      code: t('design_editor_item_code', { number: change.itemNumber }),
      phase: change.phaseNumber
    });
  }
  if (change.phaseKey && Number.isInteger(change.phaseNumber)) {
    return t('design_editor_saving_change_field_phase', { phase: change.phaseNumber });
  }
  return t('design_editor_saving_change_field_design');
}

function lineOf(change, t) {
  switch (change?.kind) {
    case CHANGE_KINDS.FIELD_SET:
      return fieldText(change, t);
    case CHANGE_KINDS.UNDO:
    case CHANGE_KINDS.REDO: {
      const inner = lineOf(change.change, t);
      if (!inner) {
        return null;
      }
      return t(change.kind === CHANGE_KINDS.UNDO ? 'design_editor_change_undone' : 'design_editor_change_redone', {
        change: inner
      });
    }
    default:
      return changeText(change, t);
  }
}

/**
 * One sentence per unsaved change, in order, without repeating a sentence.
 * @param {object[]} changes - unsavedChanges(history).
 * @param {(key: string, params?: object) => string} t
 * @returns {string[]}
 */
export function unsavedChangeLines(changes, t) {
  const lines = [];
  for (const change of changes) {
    const line = lineOf(change, t);
    if (line && !lines.includes(line)) {
      lines.push(line);
    }
  }
  return lines;
}
