// What "Agregar pregunta" offers in a phase (#1558): each type of the
// registry, and whether it can be chosen there.
import { itemLimitReachedNote } from '@ethicapp/teacher-helpers/item-type-limit-messages.js';
import { addItemRefusal, OPERATION_REFUSALS } from '../../model/index.js';
import { ITEM_TYPES } from './registry.js';

/**
 * What the picker offers for each type in the phase: `ready`; `soon`, a type
 * not available yet; `full`, a type the phase holds the limit of, with the
 * limit's note (item-type-limit-messages.js, as the AngularJS editor says
 * it).
 * @returns {Array<{ itemType: object, status: 'ready'|'soon'|'full', note: object|null }>}
 */
export function pickerOptions(document, phaseKey) {
  return ITEM_TYPES.map((itemType) => {
    if (!itemType.available) {
      return { itemType, status: 'soon', note: null };
    }
    const refusal = addItemRefusal(document, phaseKey, itemType.type);
    if (refusal?.reason === OPERATION_REFUSALS.ITEM_LIMIT_REACHED) {
      return { itemType, status: 'full', note: itemLimitReachedNote(itemType.type) };
    }
    return { itemType, status: refusal ? 'soon' : 'ready', note: null };
  });
}
