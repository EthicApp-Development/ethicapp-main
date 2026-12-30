import { useId } from 'react';
import { isPreviousPhaseSelected, togglePreviousPhase } from '@ethicapp/teacher-helpers/phase-edition-helpers.js';
import { useTranslation } from '../../../i18n/useTranslation.js';
import { previousPhaseRows } from './phaseSettings.js';

/**
 * "Respuestas de fases anteriores" in the "Fase" tab (#1557, frame B): the
 * earlier phases whose responses participants see in this phase,
 * `prevPhasesResponse`, keys kept in the design's order
 * (`togglePreviousPhase`), as the AngularJS `previous-phases-selector`. The
 * first phase has none to offer, and shows nothing.
 */
export default function PreviousPhasesSection({ store, state, phase, phaseIndex }) {
  const { t } = useTranslation();
  const baseId = useId();
  const rows = previousPhaseRows(state.document, phaseIndex);
  if (rows.length === 0) {
    return null;
  }

  return (
    <fieldset className="design-editor-settings-group">
      <legend className="h6">{t('design_editor_phase_previous_title')}</legend>
      {rows.map((row) => (
        <div className="form-check" key={row.key}>
          <input
            id={`${baseId}-${row.key}`}
            type="checkbox"
            className="form-check-input"
            checked={isPreviousPhaseSelected(phase, row.key)}
            disabled={state.readOnly}
            onChange={() => store.editPhase(
              phase.key,
              (copy, document) => togglePreviousPhase(document, copy, row.key),
              { path: ['prevPhasesResponse'] }
            )}
          />
          <label className="form-check-label" htmlFor={`${baseId}-${row.key}`}>
            {t('design_editor_phase_previous_choice', {
              number: row.number,
              mode: t(row.team ? 'design_editor_phase_mode_team' : 'design_editor_mode_individual')
            })}
          </label>
        </div>
      ))}
    </fieldset>
  );
}
