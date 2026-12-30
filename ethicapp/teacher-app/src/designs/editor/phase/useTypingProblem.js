import { useEffect, useState } from 'react';
import { isWithin, wholeNumberOf } from './phaseSettings.js';

/**
 * Reports to the editor's store that a field holds a value the server would
 * refuse (`problem`: `{ messageKey, params? }`), or that it no longer does
 * (null), so saving waits (src/designs/README.md, "Typing problems"). The
 * problem is cleared when the field unmounts or its `sourceId` changes.
 * @param {object} store
 * @param {string} sourceId - The field's own stable id, such as `${phaseKey}:duration`.
 * @param {{ messageKey: string, params?: object } | null} problem
 */
export function useTypingProblem(store, sourceId, problem) {
  const messageKey = problem?.messageKey ?? null;
  const params = problem?.params ? JSON.stringify(problem.params) : null;

  useEffect(() => {
    store.reportTypingProblem(sourceId, messageKey
      ? { messageKey, ...(params ? { params: JSON.parse(params) } : {}) }
      : null);
  }, [store, sourceId, messageKey, params]);

  useEffect(() => () => store.reportTypingProblem(sourceId, null), [store, sourceId]);
}

/**
 * The text of a whole number field over a stored value: what the teacher
 * types stays shown while it is not a valid value, and a valid value is
 * passed to `onValue` at once. A change of the stored value from elsewhere
 * (undo, another field) shows the stored value again.
 * @param {number|undefined} value - The stored value.
 * @param {{ min: number, max: number }} limits
 * @param {(value: number) => void} onValue
 * @returns {{ text: string, invalid: boolean, typing: boolean,
 *     setText: (text: string) => void, setValue: (value: number) => void }} -
 *     `invalid`: the text is not a whole number within the limits; `typing`:
 *     the text is the teacher's, not the stored value's.
 */
export function useWholeNumberDraft(value, limits, onValue) {
  // `forValue`: the stored value the draft was typed over.
  const [draft, setDraft] = useState(null);
  const shown = draft && Object.is(draft.forValue, value) ? draft.text : null;
  const text = shown ?? (value === undefined || value === null ? '' : String(value));
  const typed = wholeNumberOf(text);
  const invalid = !isWithin(typed, limits);

  const setText = (next) => {
    const number = wholeNumberOf(next);
    if (isWithin(number, limits)) {
      setDraft({ text: next, forValue: number });
      if (number !== value) {
        onValue(number);
      }
      return;
    }
    setDraft({ text: next, forValue: value });
  };

  const setValue = (number) => {
    setDraft(null);
    if (number !== value) {
      onValue(number);
    }
  };

  return { text, invalid, typing: shown !== null, setText, setValue };
}
