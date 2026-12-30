import { useId } from 'react';
import { plannedDesignDurationText } from '@ethicapp/teacher-helpers/phase-duration.js';
import { useTranslation } from '../../../i18n/useTranslation.js';
import { useReorderDrag } from '../common/useReorderDrag.js';
import { allPhaseFacts } from '../phaseFacts.js';
import { describedByOf } from '../problems/describedBy.js';
import FieldProblems from '../problems/FieldProblems.jsx';
import { useFieldProblems, useProblemTarget } from '../problems/problemsContext.js';
import { designTarget } from '../problems/problemTargets.js';
import OutlinePhaseRow from './OutlinePhaseRow.jsx';

/**
 * "Estructura", the outline (#1555, frames A, D and H of
 * docs/design/design-editor/): "Datos del diseño", one row per phase, the
 * selected phase's questions, "Agregar fase" and the planned duration.
 * Rows reorder by dragging their handle, or from their "⋯" menu.
 * `onNavigate()` runs after a selection, to close the outline's drawer
 * below 1200 px.
 */
export default function Outline({ store, state, slots, onNavigate, showTitle = true }) {
  const { t } = useTranslation();
  const headingId = useId();
  const { document } = state;
  const phases = document.phases;
  const facts = allPhaseFacts(document);
  const planned = plannedDesignDurationText(phases);
  const designDataSelected = state.selection.phaseKey === null;
  const { handleProps, rowProps } = useReorderDrag({
    keys: phases.map((phase) => phase.key),
    onMove: (phaseKey, toIndex) => store.movePhase(phaseKey, toIndex),
    disabled: state.readOnly
  });
  // A design without phases (#1559): "Ir" focuses "Agregar fase".
  const addPhaseRef = useProblemTarget(designTarget('phases'));
  const noPhasesProblems = useFieldProblems(state, designTarget('phases'));
  const noPhasesId = `${headingId}-problems`;

  return (
    <nav className="design-editor-outline" aria-labelledby={headingId}>
      <div className={`design-editor-area-head${showTitle ? '' : ' visually-hidden'}`}>
        <h2 className="h6 mb-0" id={headingId}>{t('design_editor_outline_title')}</h2>
        <span className="text-body-secondary small">
          {phases.length === 1
            ? t('design_editor_outline_phase_count_one')
            : t('design_editor_outline_phase_count', { count: phases.length })}
        </span>
      </div>
      <div className="design-editor-area-scroll">
        <button
          type="button"
          className={`design-editor-outline-design${designDataSelected ? ' is-selected' : ''}`}
          aria-current={designDataSelected ? 'true' : undefined}
          onClick={() => {
            store.selectDesignData();
            onNavigate?.();
          }}
        >
          <span className="fw-semibold">
            <i className="fa-solid fa-circle-info me-2" aria-hidden="true" />
            {t('design_editor_design_data')}
          </span>
          <span className="small text-body-secondary">{t('design_editor_design_data_hint')}</span>
        </button>
        <ol className="design-editor-outline-phases">
          {phases.map((phase, index) => (
            <OutlinePhaseRow
              key={phase.key}
              store={store}
              state={state}
              slots={slots}
              phase={phase}
              facts={facts[index]}
              phaseCount={phases.length}
              dragRowProps={rowProps(phase.key)}
              dragHandleProps={handleProps(phase.key)}
              onNavigate={onNavigate}
            />
          ))}
        </ol>
        <button
          ref={addPhaseRef}
          type="button"
          className="btn design-editor-add-button w-100"
          disabled={state.readOnly}
          aria-describedby={describedByOf(noPhasesProblems.length > 0 && noPhasesId)}
          onClick={() => {
            store.addPhase();
            onNavigate?.();
          }}
        >
          <i className="fa-solid fa-plus me-1" aria-hidden="true" />
          {t('add_phase_button_text')}
        </button>
        <FieldProblems id={noPhasesId} problems={noPhasesProblems} />
      </div>
      {planned && (
        <p className="design-editor-outline-footer small mb-0">
          <strong>{`${t('design_planned_duration_label')}: `}</strong>
          {t(planned.key, planned.values)}
        </p>
      )}
    </nav>
  );
}
