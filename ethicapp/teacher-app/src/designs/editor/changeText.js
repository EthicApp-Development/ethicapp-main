// A sentence for each change the editor's model describes (#1555, epic
// #1505): the editor announces structural changes to screen readers, and the
// saving of sub-issue 08 can list unsaved changes and fill its "Deshacer"
// notice with the same sentences. The model's change kinds and their fields
// are in src/designs/model/changes.js.
import { CHANGE_KINDS } from '../model/index.js';

const COLUMN_KEYS = Object.freeze({
  caseId: 'design_editor_change_case',
  languageCode: 'design_editor_change_language',
  tagIds: 'design_editor_change_tags'
});

function itemCode(t, number) {
  return t('design_editor_item_code', { number });
}

/**
 * The translated sentence of `change`, or null for a change without one.
 * @param {object} change - A change description of the model.
 * @param {(key: string, params?: object) => string} t
 * @returns {string|null}
 */
export function changeText(change, t) {
  switch (change?.kind) {
    case CHANGE_KINDS.PHASE_ADDED:
      return t('design_editor_change_phase_added', { number: change.phaseNumber });
    case CHANGE_KINDS.PHASE_DUPLICATED:
      return t('design_editor_change_phase_duplicated', { number: change.sourceNumber, copy: change.phaseNumber });
    case CHANGE_KINDS.PHASE_MOVED:
      return t('design_editor_change_phase_moved', { from: change.from.phaseNumber, to: change.to.phaseNumber });
    case CHANGE_KINDS.PHASE_DELETED:
      return t('design_editor_change_phase_deleted', { number: change.phaseNumber });
    case CHANGE_KINDS.ITEM_ADDED:
      return t('design_editor_change_item_added', {
        code: itemCode(t, change.itemNumber),
        phase: change.phaseNumber
      });
    case CHANGE_KINDS.ITEM_DUPLICATED:
      return t('design_editor_change_item_duplicated', {
        code: itemCode(t, change.itemNumber - 1),
        copy: itemCode(t, change.itemNumber),
        phase: change.phaseNumber
      });
    case CHANGE_KINDS.ITEM_MOVED:
      return t('design_editor_change_item_moved', {
        code: itemCode(t, change.from.itemNumber),
        to: change.to.itemNumber,
        phase: change.to.phaseNumber
      });
    case CHANGE_KINDS.ITEM_DELETED:
      return t('design_editor_change_item_deleted', {
        code: itemCode(t, change.itemNumber),
        phase: change.phaseNumber
      });
    case CHANGE_KINDS.COLUMN_SET:
      // design_editor_change_case, design_editor_change_language,
      // design_editor_change_tags
      return COLUMN_KEYS[change.field] ? t(COLUMN_KEYS[change.field]) : null;
    case CHANGE_KINDS.FIELD_SET:
      return t('design_editor_change_field');
    case CHANGE_KINDS.UNDO: {
      const undone = changeText(change.change, t);
      return undone ? t('design_editor_change_undone', { change: undone }) : null;
    }
    case CHANGE_KINDS.REDO: {
      const redone = changeText(change.change, t);
      return redone ? t('design_editor_change_redone', { change: redone }) : null;
    }
    default:
      return null;
  }
}
