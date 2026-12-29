// The fields of a semantic differential's definition in the change dialogs
// (#1534, epic #1502): its texts and its structure, as the AngularJS
// item-correction-modal lays them out. The questions dialog writes a new
// question with the same fields.
import { useId } from 'react';
import { MIN_JUSTIFICATION_LENGTH } from '@ethicapp/common/design-templates/sd.template.js';
import { SCALE_POINTS, normalizeJustification } from '@ethicapp/teacher-helpers/item-corrections.js';
import { useTranslation } from '../../i18n/useTranslation.js';

function isBlank(value) {
  return typeof value !== 'string' || value.trim() === '';
}

// A number field's value as the definition keeps it: an integer, or null.
function integerOf(value) {
  const number = Number.parseInt(value, 10);
  return Number.isInteger(number) ? number : null;
}

/**
 * A semantic differential's texts: the question and its poles, an empty one
 * marked. `onChange(patch)` gets the changed field.
 */
export function TextFields({ definition, onChange, disabled = false, help = true }) {
  const { t } = useTranslation();
  const id = useId();

  return (
    <fieldset className="correction-fieldset" disabled={disabled}>
      <legend className="h6">{t('corrections_text_fields_title')}</legend>
      {help && <p className="form-text mt-0">{t('corrections_text_fields_help')}</p>}
      <div className="mb-3">
        <label className="form-label" htmlFor={`${id}-question`}>{t('questionText')}</label>
        <textarea
          id={`${id}-question`}
          className={`form-control${isBlank(definition.q_text) ? ' border-warning' : ''}`}
          rows={3}
          value={definition.q_text ?? ''}
          onChange={(event) => onChange({ q_text: event.target.value })}
        />
      </div>
      <div className="row">
        <div className="col-sm-6 mb-3">
          <label className="form-label" htmlFor={`${id}-left`}>{t('corrections_left_pole')}</label>
          <input
            type="text"
            id={`${id}-left`}
            className={`form-control${isBlank(definition.l_pole) ? ' border-warning' : ''}`}
            value={definition.l_pole ?? ''}
            onChange={(event) => onChange({ l_pole: event.target.value })}
          />
        </div>
        <div className="col-sm-6 mb-3">
          <label className="form-label" htmlFor={`${id}-right`}>{t('corrections_right_pole')}</label>
          <input
            type="text"
            id={`${id}-right`}
            className={`form-control${isBlank(definition.r_pole) ? ' border-warning' : ''}`}
            value={definition.r_pole ?? ''}
            onChange={(event) => onChange({ r_pole: event.target.value })}
          />
        </div>
      </div>
    </fieldset>
  );
}

/**
 * A semantic differential's structure: its scale and its justification
 * settings, kept consistent as the design editor keeps them
 * (normalizeJustification). `onChange(definition)` gets the whole
 * definition. `children` go under the legend.
 */
export function StructureFields({ definition, onChange, disabled = false, children = null }) {
  const { t } = useTranslation();
  const id = useId();
  const changeJustification = (patch) => onChange(normalizeJustification({ ...definition, ...patch }));

  return (
    <fieldset className="correction-fieldset" disabled={disabled}>
      <legend className="h6">{t('corrections_structural_fields_title')}</legend>
      {children}
      <div className="mb-3 correction-points">
        <label className="form-label" htmlFor={`${id}-points`}>{t('corrections_points')}</label>
        <input
          type="number"
          id={`${id}-points`}
          className="form-control form-control-sm"
          min={SCALE_POINTS.MIN}
          max={SCALE_POINTS.MAX}
          step={1}
          value={definition.points ?? ''}
          onChange={(event) => onChange({ ...definition, points: integerOf(event.target.value) })}
        />
      </div>
      <div className="form-check">
        <input
          type="checkbox"
          className="form-check-input"
          id={`${id}-justify`}
          checked={definition.just_required === true}
          onChange={(event) => changeJustification({ just_required: event.target.checked })}
        />
        <label className="form-check-label" htmlFor={`${id}-justify`}>{t('justification_required_label')}</label>
      </div>
      {definition.just_required === true && (
        <div className="form-check">
          <input
            type="checkbox"
            className="form-check-input"
            id={`${id}-minimum`}
            checked={definition.justification_minimum_length_required === true}
            onChange={(event) => changeJustification({ justification_minimum_length_required: event.target.checked })}
          />
          <label className="form-check-label" htmlFor={`${id}-minimum`}>{t('ranking_justification_minlength_text')}</label>
        </div>
      )}
      {definition.just_required === true && definition.justification_minimum_length_required === true && (
        <div className="mt-2 correction-points">
          <label className="form-label" htmlFor={`${id}-min-length`}>{t('min_words_label')}</label>
          <input
            type="number"
            id={`${id}-min-length`}
            className="form-control form-control-sm"
            min={MIN_JUSTIFICATION_LENGTH}
            step={1}
            value={definition.min_just_length ?? ''}
            onChange={(event) => onChange({ ...definition, min_just_length: integerOf(event.target.value) })}
          />
        </div>
      )}
    </fieldset>
  );
}
