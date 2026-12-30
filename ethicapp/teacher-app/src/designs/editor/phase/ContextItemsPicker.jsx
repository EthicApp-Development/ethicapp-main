import { useId } from 'react';
import {
  canUnselectContextItem,
  contextItemChoices,
  isContextItemSelected,
  setContextItemSelected
} from '@ethicapp/teacher-helpers/context-items.js';
import { useTranslation } from '../../../i18n/useTranslation.js';

/**
 * "Preguntas que reciben los servicios de IA" (#1557, frame B), the port of
 * the AngularJS `context-items-picker` (#1329):
 * `phase.externalServices.contextItemKeys` through helpers/context-items.js.
 * Every question is selected by default, a list holding every question is
 * removed, and the last selected question cannot be unselected, since an
 * empty list would mean every question.
 */
export default function ContextItemsPicker({ store, state, phase }) {
  const { t } = useTranslation();
  const baseId = useId();
  const choices = contextItemChoices(phase);

  return (
    <fieldset className="design-editor-settings-group context-items-picker" aria-describedby={`${baseId}-help`}>
      <legend className="h6">{t('context_items_title')}</legend>
      <p className="form-text mt-0" id={`${baseId}-help`}>{t('context_items_help')}</p>
      {choices.length === 0 && <p className="form-text">{t('context_items_none')}</p>}
      {choices.map((choice) => {
        const selected = isContextItemSelected(phase, choice.key);
        const locked = selected && !canUnselectContextItem(phase, choice.key);
        return (
          <div className="form-check" key={choice.key}>
            <input
              id={`${baseId}-${choice.key}`}
              type="checkbox"
              className="form-check-input"
              checked={selected}
              disabled={state.readOnly || locked}
              onChange={() => store.editPhase(
                phase.key,
                (copy) => setContextItemSelected(copy, choice.key, !selected),
                { path: ['externalServices', 'contextItemKeys'] }
              )}
            />
            <label className="form-check-label" htmlFor={`${baseId}-${choice.key}`}>
              <strong className="me-1">{t('design_editor_item_code', { number: choice.number })}</strong>
              {choice.text || <span className="text-body-secondary">{t('context_items_question_without_text')}</span>}
            </label>
          </div>
        );
      })}
      {choices.length > 1 && <p className="form-text mb-0">{t('context_items_at_least_one')}</p>}
    </fieldset>
  );
}
