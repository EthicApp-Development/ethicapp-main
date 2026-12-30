import { useLayoutEffect, useRef, useState } from 'react';
import { isBlankText } from '@ethicapp/teacher-helpers/sd-item-definition.js';
import { describedByOf } from '../../problems/describedBy.js';
import FieldProblems from '../../problems/FieldProblems.jsx';
import { useFieldProblems, useProblemTarget } from '../../problems/problemsContext.js';
import { poleValue } from './sdFieldValues.js';

// Grows the field with its text, so a long pole wraps instead of being cut.
function fitHeight(element) {
  if (!element) {
    return;
  }
  element.style.height = 'auto';
  if (element.scrollHeight > 0) {
    element.style.height = `${element.scrollHeight}px`;
  }
}

/**
 * One pole of a semantic differential question in its card (#1558): a text
 * that wraps, marked while empty. `onChange(value)` gets the stored value
 * (poleValue). `target` is the pole's problem target (problems/, #1559):
 * the server's errors show under the field, and "Ir" focuses it; `state`
 * is the editor's.
 */
export default function PoleField({ state, target, id, label, placeholder, value, onChange, disabled = false }) {
  const stored = typeof value === 'string' ? value : '';
  const [draft, setDraft] = useState(stored);
  const [shown, setShown] = useState(stored);
  const fieldRef = useRef(null);
  useProblemTarget(target, fieldRef);
  const problems = useFieldProblems(state, target);
  const problemsId = `${id}-problems`;

  // A value that did not come from this field (undo, reload) replaces the
  // draft; the field's own trimmed value does not.
  if (stored !== shown) {
    setShown(stored);
    if (poleValue(draft) !== stored) {
      setDraft(stored);
    }
  }

  useLayoutEffect(() => {
    fitHeight(fieldRef.current);
  }, [draft]);

  return (
    <div className="design-editor-sd-pole">
      <label className="form-label small mb-1" htmlFor={id}>{label}</label>
      <textarea
        ref={fieldRef}
        id={id}
        rows={1}
        className={`form-control design-editor-sd-pole-input${problems.length > 0 ? ' is-invalid' : ''}${
          isBlankText(stored) && problems.length === 0 ? ' border-warning' : ''}`}
        placeholder={placeholder}
        value={draft}
        disabled={disabled}
        aria-invalid={problems.length > 0 ? 'true' : undefined}
        aria-describedby={describedByOf(problems.length > 0 && problemsId)}
        onKeyDown={(event) => {
          // A pole is one line; it wraps but takes no line break.
          if (event.key === 'Enter') {
            event.preventDefault();
          }
        }}
        onChange={(event) => {
          const raw = event.target.value.replace(/[\r\n]/gu, '');
          setDraft(raw);
          onChange(poleValue(raw));
        }}
      />
      <FieldProblems id={problemsId} problems={problems} />
    </div>
  );
}
