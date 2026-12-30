import { useId } from 'react';
import {
  SD_SCALE_POINTS,
  addScaleTick,
  normalizeJustificationSettings,
  removeScaleTick
} from '@ethicapp/teacher-helpers/sd-item-definition.js';
import { useTranslation } from '../../../../i18n/useTranslation.js';
import { describedByOf } from '../../problems/describedBy.js';
import FieldProblems from '../../problems/FieldProblems.jsx';
import { useFieldProblems, useProblemTarget } from '../../problems/problemsContext.js';
import { itemTarget } from '../../problems/problemTargets.js';
import { definitionPath } from '../itemFields.js';
import MinimumLengthField from './MinimumLengthField.jsx';

/**
 * A semantic differential question's settings in the inspector's "Pregunta"
 * tab (#1558): how the question behaves. The scale's points, with the
 * AngularJS editor's minus and plus buttons (2 to 10); whether a
 * justification is required; and whether it has a minimum length, in words.
 * The justification settings stay consistent as the AngularJS editor keeps
 * them (normalizeJustificationSettings, shared with it). The server's errors
 * about the scale and the justification show under their fields, which are
 * where "Ir" goes for them (problems/, #1559): "Requiere justificación" for a
 * minimum length set without one.
 *
 * Props: `{ store, state, phase, item, itemIndex }` (slot `ItemInspector`).
 */
export default function SemanticDifferentialInspector({ store, state, phase, item }) {
  const { t } = useTranslation();
  const id = useId();
  const { definition } = item;
  const { readOnly } = state;
  const { points } = definition;
  const pointsTarget = itemTarget(item.key, 'definition/points');
  const requiredTarget = itemTarget(item.key, 'definition/just_required');
  const moreRef = useProblemTarget(pointsTarget);
  const requiredRef = useProblemTarget(requiredTarget);
  const minimumRequiredRef = useProblemTarget(itemTarget(item.key, 'definition/justification_minimum_length_required'));
  const pointsProblems = useFieldProblems(state, pointsTarget);
  const requiredProblems = useFieldProblems(state, requiredTarget);

  const setPoints = (value) => store.setField(definitionPath(phase.key, item.key, 'points'), value, { typing: false });
  const setJustification = (field, checked) => store.editItem(item.key, (copy) => {
    copy.definition = normalizeJustificationSettings({ ...copy.definition, [field]: checked });
  }, { path: ['definition', field] });

  return (
    <div className="design-editor-sd-inspector">
      <section className="mb-4" aria-labelledby={`${id}-scale`}>
        <h3 className="h6" id={`${id}-scale`}>{t('design_editor_item_scale_title')}</h3>
        <div className="form-label" id={`${id}-points`}>{t('corrections_points')}</div>
        <div className="input-group input-group-sm design-editor-stepper" role="group" aria-labelledby={`${id}-points`}>
          <button
            type="button"
            className="btn btn-outline-secondary"
            aria-label={t('design_editor_item_points_fewer')}
            title={t('design_editor_item_points_fewer')}
            disabled={readOnly || !(points > SD_SCALE_POINTS.MIN)}
            onClick={() => setPoints(removeScaleTick(points))}
          >
            <i className="fa-solid fa-minus" aria-hidden="true" />
          </button>
          <output className="form-control text-center" aria-live="polite">{points}</output>
          <button
            ref={moreRef}
            type="button"
            className="btn btn-outline-secondary"
            aria-label={t('design_editor_item_points_more')}
            aria-describedby={describedByOf(pointsProblems.length > 0 && `${id}-points-problems`)}
            title={t('design_editor_item_points_more')}
            disabled={readOnly || !(points < SD_SCALE_POINTS.MAX)}
            onClick={() => setPoints(addScaleTick(points))}
          >
            <i className="fa-solid fa-plus" aria-hidden="true" />
          </button>
        </div>
        <FieldProblems id={`${id}-points-problems`} problems={pointsProblems} />
      </section>

      <section aria-labelledby={`${id}-justification`}>
        <h3 className="h6" id={`${id}-justification`}>{t('design_editor_item_justification_title')}</h3>
        <div className="form-check form-switch">
          <input
            ref={requiredRef}
            type="checkbox"
            role="switch"
            className={`form-check-input${requiredProblems.length > 0 ? ' is-invalid' : ''}`}
            id={`${id}-required`}
            checked={definition.just_required === true}
            disabled={readOnly}
            aria-describedby={describedByOf(requiredProblems.length > 0 && `${id}-required-problems`)}
            onChange={(event) => setJustification('just_required', event.target.checked)}
          />
          <label className="form-check-label" htmlFor={`${id}-required`}>{t('justification_required_label')}</label>
          <FieldProblems id={`${id}-required-problems`} problems={requiredProblems} />
        </div>
        {definition.just_required === true && (
          <div className="form-check mt-2">
            <input
              ref={minimumRequiredRef}
              type="checkbox"
              className="form-check-input"
              id={`${id}-minimum-required`}
              checked={definition.justification_minimum_length_required === true}
              disabled={readOnly}
              onChange={(event) => setJustification('justification_minimum_length_required', event.target.checked)}
            />
            <label className="form-check-label" htmlFor={`${id}-minimum-required`}>
              {t('ranking_justification_minlength_text')}
            </label>
          </div>
        )}
        {definition.just_required === true && definition.justification_minimum_length_required === true && (
          <MinimumLengthField store={store} state={state} phase={phase} item={item} id={`${id}-minimum`} />
        )}
      </section>
    </div>
  );
}
