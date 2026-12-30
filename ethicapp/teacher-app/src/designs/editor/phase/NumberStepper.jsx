import { useTranslation } from '../../../i18n/useTranslation.js';
import { isWithin, steppedValue, wholeNumberOf } from './phaseSettings.js';

/**
 * A whole number field with − and + buttons (#1557), the port of the
 * AngularJS `numeric-input-with-spinbutton`, over a draft of
 * useWholeNumberDraft. The buttons stay within `limits`; the field takes any
 * text, which the caller marks with `invalid`.
 *
 * Props: `id`, `draft` (useWholeNumberDraft's answer), `limits`, `unit` (the
 * text after the field), `label` (the field's accessible name, for the
 * buttons' names), `invalid` (whether the field is marked), `describedBy`,
 * `disabled`, and `inputRef`, the field's ref (where "Ir" goes, #1559).
 */
export default function NumberStepper({
  id, draft, limits, unit, label, invalid = false, describedBy, disabled = false, inputRef
}) {
  const { t } = useTranslation();
  const current = wholeNumberOf(draft.text);
  const valid = isWithin(current, limits);
  const step = (delta) => draft.setValue(steppedValue(valid ? current : null, delta, limits));

  return (
    <div className="design-editor-stepper">
      <div className="input-group input-group-sm">
        <button
          type="button"
          className="btn btn-outline-secondary"
          aria-label={t('design_editor_phase_decrease', { field: label })}
          disabled={disabled || (valid && current <= limits.min)}
          onClick={() => step(-1)}
        >
          <i className="fa-solid fa-minus" aria-hidden="true" />
        </button>
        <input
          ref={inputRef}
          id={id}
          type="text"
          inputMode="numeric"
          className={`form-control text-center${invalid ? ' is-invalid' : ''}`}
          value={draft.text}
          disabled={disabled}
          aria-invalid={invalid ? 'true' : undefined}
          aria-describedby={describedBy}
          onChange={(event) => draft.setText(event.target.value)}
        />
        <button
          type="button"
          className="btn btn-outline-secondary"
          aria-label={t('design_editor_phase_increase', { field: label })}
          disabled={disabled || (valid && current >= limits.max)}
          onClick={() => step(1)}
        >
          <i className="fa-solid fa-plus" aria-hidden="true" />
        </button>
      </div>
      {unit && <span className="design-editor-stepper-unit">{unit}</span>}
    </div>
  );
}
