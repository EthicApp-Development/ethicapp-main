/**
 * A participant's answer to a semantic differential item (#1377, epic
 * #1364): a value on the scale and a justification. Shared by the item's
 * view and the drafts kept on the device (#1118), so both apply the rules
 * the server's item type registry applies
 * (ethicapp/backend/services/item-types/semantic-differential-responses.js)
 * to a response of `semantic-differential-response/v1`:
 *
 * - the value is an integer from 1 to the definition's `points`;
 * - the justification is trimmed, and an empty one counts as none;
 * - a definition with `just_required` needs one;
 * - a justification, when there is one, has at least the minimum number of
 *   words, which applies only when
 *   `justification_minimum_length_required` is true (the server's
 *   `justificationMinimumWords`).
 *
 * The item's definition is the item instance's `definition`
 * (`semantic-differential/v1`), and its stored response the latest
 * iteration's `body`, as the student's state carries them.
 */

export const SEMANTIC_DIFFERENTIAL_ITEM_TYPE = 'semantic-differential';

export const ANSWER_PROBLEMS = Object.freeze({
  MISSING_VALUE: 'missingValue',
  MISSING_JUSTIFICATION: 'missingJustification',
  JUSTIFICATION_TOO_SHORT: 'justificationTooShort'
});

export function countWords(text) {
  if (typeof text !== 'string') {
    return 0;
  }

  const normalizedText = text.trim();
  if (normalizedText.length === 0) {
    return 0;
  }

  return normalizedText.split(/\s+/u).length;
}

/** The number of points of the scale, or 0 when the definition has none. */
export function scalePoints(definition) {
  const points = Number(definition?.points);
  return Number.isInteger(points) && points > 0 ? points : 0;
}

/**
 * The minimum number of words of a justification, or null when there is
 * none: `min_just_length` only when `justification_minimum_length_required`
 * is true, as the server's `justificationMinimumWords`.
 */
export function minimumJustificationWords(definition) {
  if (definition?.justification_minimum_length_required !== true) {
    return null;
  }

  const minimum = Number(definition?.min_just_length);
  return Number.isInteger(minimum) && minimum > 0 ? minimum : null;
}

/**
 * The answer a stored response holds: its body's value (an integer or null)
 * and justification (a string, empty when the body has none).
 * @param {{ body?: { value?: number, justification?: string } }|undefined} response
 * @returns {{ value: number|null, justification: string }|null} null without a response.
 */
export function savedAnswer(response) {
  if (!response) {
    return null;
  }

  const body = response.body ?? {};
  return {
    value: Number.isInteger(body.value) ? body.value : null,
    justification: typeof body.justification === 'string' ? body.justification : ''
  };
}

/**
 * What the item shows: the draft's value and justification where the
 * participant changed them, the stored answer's otherwise.
 *
 * @param {{ value?: number, justification?: string }|undefined} draft
 * @param {{ value: number|null, justification: string }|null|undefined} saved
 * @returns {{ value: number|null, justification: string }}
 */
export function effectiveAnswer(draft, saved) {
  const value = Number.isInteger(draft?.value)
    ? draft.value
    : (Number.isInteger(saved?.value) ? saved.value : null);
  const justification = typeof draft?.justification === 'string'
    ? draft.justification
    : (typeof saved?.justification === 'string' ? saved.justification : '');

  return { value, justification };
}

/** The answer as the server stores it: an integer value or null, a trimmed justification. */
export function normalizeAnswer(answer) {
  return {
    value: Number.isInteger(answer?.value) ? answer.value : null,
    justification: typeof answer?.justification === 'string' ? answer.justification.trim() : ''
  };
}

export function sameAnswer(left, right) {
  const a = normalizeAnswer(left);
  const b = normalizeAnswer(right);
  return a.value === b.value && a.justification === b.justification;
}

export function isEmptyAnswer(answer) {
  const { value, justification } = normalizeAnswer(answer);
  return value === null && justification.length === 0;
}

/**
 * The body of a response to send (`semantic-differential-response/v1`):
 * `value`, an integer, and `justification`, trimmed and left out when it is
 * empty. The schema refuses a `null` justification, so none is ever sent.
 *
 * @param {{ value: number, justification?: string }} answer
 * @returns {{ value: number, justification?: string }}
 */
export function responseBody(answer) {
  const { value, justification } = normalizeAnswer(answer);
  return justification.length > 0 ? { value, justification } : { value };
}

/**
 * Why the server would refuse this answer to the item, or null when it
 * would accept it.
 *
 * @param {object} definition - The item instance's `semantic-differential/v1` definition.
 * @param {{ value?: number|null, justification?: string }} answer
 * @returns {string|null} One of ANSWER_PROBLEMS.
 */
export function answerProblem(definition, answer) {
  const { value, justification } = normalizeAnswer(answer);
  const points = scalePoints(definition);

  if (value === null || value < 1 || (points > 0 && value > points)) {
    return ANSWER_PROBLEMS.MISSING_VALUE;
  }

  if (justification.length === 0) {
    return definition?.just_required === true ? ANSWER_PROBLEMS.MISSING_JUSTIFICATION : null;
  }

  const minimumWords = minimumJustificationWords(definition);
  if (minimumWords !== null && countWords(justification) < minimumWords) {
    return ANSWER_PROBLEMS.JUSTIFICATION_TOO_SHORT;
  }

  return null;
}
