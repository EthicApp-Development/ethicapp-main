import { useState } from 'react';
import { itemLimitReachedNote } from '@ethicapp/teacher-helpers/item-type-limit-messages.js';
import { useTranslation } from '../../../i18n/useTranslation.js';
import { ADDABLE_ITEM_TYPES, addItemRefusal, OPERATION_REFUSALS } from '../../model/index.js';
import { itemTypeLabel } from './itemTypeLabels.js';

/**
 * "Agregar pregunta" at the end of the phase (slot `ItemTypePicker`,
 * #1555). With one type the editor can add, it adds a question of it; with
 * more, it lists them. A type the phase is full of is not offered, and the
 * limit's note says why. Sub-issue 10 (#1558) owns this folder and replaces
 * it with the picker of frame C of docs/design/design-editor/.
 *
 * Props: `{ store, state, phase }`.
 */
export default function ItemTypePicker({ store, state, phase }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const fitting = ADDABLE_ITEM_TYPES.filter((type) => !addItemRefusal(state.document, phase.key, type));
  const full = ADDABLE_ITEM_TYPES
    .map((type) => ({ type, refusal: addItemRefusal(state.document, phase.key, type) }))
    .filter(({ refusal }) => refusal?.reason === OPERATION_REFUSALS.ITEM_LIMIT_REACHED);
  const add = (type) => {
    setOpen(false);
    store.addItem(phase.key, type);
  };

  return (
    <div className="design-editor-add-item">
      <button
        type="button"
        className="btn design-editor-add-button w-100"
        disabled={state.readOnly || fitting.length === 0}
        aria-expanded={fitting.length > 1 ? (open ? 'true' : 'false') : undefined}
        onClick={() => (fitting.length === 1 ? add(fitting[0]) : setOpen((value) => !value))}
      >
        <i className="fa-solid fa-plus me-1" aria-hidden="true" />
        {t('add_question_button_text')}
      </button>
      {open && fitting.length > 1 && (
        <div className="list-group mt-2">
          {fitting.map((type) => (
            <button key={type} type="button" className="list-group-item list-group-item-action" onClick={() => add(type)}>
              {t(itemTypeLabel(type).labelKey)}
            </button>
          ))}
        </div>
      )}
      {full.map(({ type }) => {
        const note = itemLimitReachedNote(type);
        return note && <p key={type} className="form-text">{t(note.key, note.params)}</p>;
      })}
    </div>
  );
}
