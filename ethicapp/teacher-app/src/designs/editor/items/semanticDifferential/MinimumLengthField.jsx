import { useEffect, useRef, useState } from 'react';
import { MIN_JUSTIFICATION_LENGTH } from '@ethicapp/common/design-templates/sd.template.js';
import { isMinimumLengthTooShort } from '@ethicapp/teacher-helpers/sd-item-definition.js';
import { useTranslation } from '../../../../i18n/useTranslation.js';
import FieldProblems from '../../problems/FieldProblems.jsx';
import { useFieldProblems, useProblemTarget } from '../../problems/problemsContext.js';
import { itemTarget } from '../../problems/problemTargets.js';
import { definitionPath, typingProblemId } from '../itemFields.js';
import { MINIMUM_LENGTH_PROBLEM, typedMinimumLength } from './sdFieldValues.js';

function shownValue(value) {
  return Number.isInteger(value) ? String(value) : '';
}

/**
 * The minimum justification length of a semantic differential question, in
 * words (#1558). It stores what the AngularJS editor stores:
 *
 * - a whole number of at least five words, as it is typed;
 * - anything else is not stored: the field reports a typing problem, so
 *   saving waits (`store.reportTypingProblem`), and when it loses the focus
 *   it becomes five words, as the AngularJS editor's blur does;
 * - a stored value under five words (0, after the minimum is turned on) is
 *   shown as it is and marked; the server reports it as incomplete.
 *
 * The problem is cleared once the value is valid, and when the field goes.
 * The field is where "Ir" goes for its problems (problems/, #1559); the
 * server's errors show only while its own mark does not, so a message is
 * not shown twice.
 */
export default function MinimumLengthField({ store, state, phase, item, id }) {
  const { t } = useTranslation();
  const stored = item.definition.min_just_length;
  const [draft, setDraft] = useState(shownValue(stored));
  const [shown, setShown] = useState(stored);
  const [invalid, setInvalid] = useState(false);
  const problemId = typingProblemId(item.key, 'min_just_length');
  const path = definitionPath(phase.key, item.key, 'min_just_length');
  const target = itemTarget(item.key, 'definition/min_just_length');
  const inputRef = useRef(null);
  useProblemTarget(target, inputRef);
  const serverProblems = useFieldProblems(state, target);

  // A value that did not come from this field (undo, reload) replaces the draft.
  if (stored !== shown) {
    setShown(stored);
    if (typedMinimumLength(draft) !== stored) {
      setDraft(shownValue(stored));
      setInvalid(false);
    }
  }

  useEffect(() => {
    if (!invalid) {
      store.reportTypingProblem(problemId, null);
    }
  }, [invalid, store, problemId]);
  useEffect(() => () => store.reportTypingProblem(problemId, null), [store, problemId]);

  const change = (raw) => {
    setDraft(raw);
    const value = typedMinimumLength(raw);
    if (value === null) {
      setInvalid(true);
      store.reportTypingProblem(problemId, MINIMUM_LENGTH_PROBLEM);
      return;
    }
    setInvalid(false);
    store.setField(path, value);
  };

  const blur = () => {
    if (!invalid) {
      return;
    }
    setDraft(String(MIN_JUSTIFICATION_LENGTH));
    setInvalid(false);
    store.setField(path, MIN_JUSTIFICATION_LENGTH, { typing: false });
  };

  const marked = invalid || isMinimumLengthTooShort(item.definition);
  const shownServerProblems = marked ? [] : serverProblems;
  const describedBy = marked || shownServerProblems.length > 0 ? `${id}-problem` : undefined;

  return (
    <div className="design-editor-sd-minimum">
      <label className="form-label" htmlFor={id}>{t('min_words_label')}</label>
      <input
        ref={inputRef}
        type="number"
        id={id}
        className={`form-control form-control-sm design-editor-sd-minimum-input${marked ? ' border-warning' : ''}${
          shownServerProblems.length > 0 ? ' is-invalid' : ''}`}
        min={MIN_JUSTIFICATION_LENGTH}
        step={1}
        inputMode="numeric"
        value={draft}
        disabled={state.readOnly}
        aria-invalid={marked || shownServerProblems.length > 0 ? 'true' : undefined}
        aria-describedby={describedBy}
        onChange={(event) => change(event.target.value)}
        onBlur={blur}
      />
      {marked && (
        <p className="form-text text-warning-emphasis mb-0" id={`${id}-problem`}>
          {t(MINIMUM_LENGTH_PROBLEM.messageKey)}
        </p>
      )}
      <FieldProblems id={`${id}-problem`} problems={shownServerProblems} />
    </div>
  );
}
