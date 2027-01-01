// The values the semantic differential fields store (#1558).
import { MIN_JUSTIFICATION_LENGTH } from '@ethicapp/common/design-templates/sd.template.js';

/**
 * A pole as stored: without line breaks, and trimmed. The field keeps what
 * the teacher types, spaces included, and stores it trimmed.
 * @param {string} raw
 * @returns {string}
 */
export function poleValue(raw) {
  return String(raw ?? '').replace(/[\r\n]/gu, '').trim();
}

export const MINIMUM_LENGTH_PROBLEM = Object.freeze({ messageKey: 'edit_error_sd_min_justification_length' });

/**
 * The minimum length typed in the field, as an `<input type="number"
 * min="5" step="1">` accepts it: a whole number of at least five words; null
 * for anything else, which is not stored until the field loses the focus.
 * @param {string} raw
 * @returns {number|null}
 */
export function typedMinimumLength(raw) {
  const text = String(raw ?? '').trim();
  if (text === '') {
    return null;
  }
  const number = Number(text);
  return Number.isInteger(number) && number >= MIN_JUSTIFICATION_LENGTH ? number : null;
}
