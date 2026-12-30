import { useTranslation } from '../../../i18n/useTranslation.js';

/**
 * The server's completeness errors of a field, under it (#1559, frame F:
 * "the field with the problem, outlined, with its message under it"), as
 * Bootstrap's `invalid-feedback`. `problems` from useFieldProblems; nothing
 * when empty. A field that shows its own check of the same rule passes
 * `hidden` while it does, so the message is not shown twice.
 *
 * Props: `{ id, problems, hidden }`; `id` for the field's `aria-describedby`.
 */
export default function FieldProblems({ id, problems, hidden = false }) {
  const { t } = useTranslation();
  if (hidden || problems.length === 0) {
    return null;
  }
  return (
    <div className="invalid-feedback d-block design-editor-field-problems" id={id} data-problems="server">
      {problems.map((problem) => <div key={problem.id}>{t(problem.messageKey, problem.params)}</div>)}
    </div>
  );
}
