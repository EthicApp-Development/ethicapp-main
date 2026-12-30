import { useId } from 'react';
import { useTranslation } from '../../../i18n/useTranslation.js';
import { useReorderDrag } from '../common/useReorderDrag.js';
import { useEditorActions } from '../editorActionsContext.js';
import ItemCard from './ItemCard.jsx';

/**
 * The selected phase (#1555, frames A and G of docs/design/design-editor/):
 * its header with duplicate, move up, move down and delete ("Ajustes" below
 * 1200 px), the settings chips, the instructions, the questions as cards
 * and "Agregar pregunta".
 */
export default function PhaseView({ store, state, slots, phase, phaseIndex, narrow }) {
  const { t } = useTranslation();
  const actions = useEditorActions();
  const headingId = useId();
  const questionsId = useId();
  const { PhaseChips, PhaseInstructions, ItemTypePicker } = slots;
  const phaseCount = state.document.phases.length;
  const phaseNumber = phaseIndex + 1;
  const { readOnly } = state;
  const { handleProps, rowProps } = useReorderDrag({
    keys: phase.items.map((item) => item.key),
    onMove: (itemKey, toIndex) => store.moveItem(itemKey, toIndex),
    disabled: readOnly
  });
  const openPhaseSettings = () => {
    store.showInspectorTab('phase');
    actions.openInspector();
  };

  return (
    <section className="design-editor-phase-view" aria-labelledby={headingId}>
      <header className="design-editor-phase-head">
        <h2 className="h4 mb-0" id={headingId}>
          {t('design_editor_phase_name', { number: phaseNumber })}
          <span className="design-editor-phase-of">{` ${t('design_editor_phase_of', { total: phaseCount })}`}</span>
        </h2>
        <div className="design-editor-phase-actions">
          <button
            type="button"
            className="btn btn-sm btn-outline-secondary"
            aria-label={t('design_editor_duplicate_phase_label', { number: phaseNumber })}
            disabled={readOnly}
            onClick={() => store.duplicatePhase(phase.key)}
          >
            <i className="fa-regular fa-copy me-1" aria-hidden="true" />
            {t('design_editor_duplicate')}
          </button>
          <button
            type="button"
            className="btn btn-sm btn-outline-secondary"
            aria-label={t('design_editor_move_phase_up_label', { number: phaseNumber })}
            title={t('design_editor_move_phase_up_label', { number: phaseNumber })}
            disabled={readOnly || phaseIndex === 0}
            onClick={() => store.movePhase(phase.key, phaseIndex - 1)}
          >
            <i className="fa-solid fa-arrow-up" aria-hidden="true" />
          </button>
          <button
            type="button"
            className="btn btn-sm btn-outline-secondary"
            aria-label={t('design_editor_move_phase_down_label', { number: phaseNumber })}
            title={t('design_editor_move_phase_down_label', { number: phaseNumber })}
            disabled={readOnly || phaseIndex >= phaseCount - 1}
            onClick={() => store.movePhase(phase.key, phaseIndex + 1)}
          >
            <i className="fa-solid fa-arrow-down" aria-hidden="true" />
          </button>
          <button
            type="button"
            className="btn btn-sm btn-outline-danger"
            aria-label={t('design_editor_delete_phase_label', { number: phaseNumber })}
            title={t('design_editor_delete_phase_label', { number: phaseNumber })}
            disabled={readOnly}
            onClick={() => actions.requestDeletePhase(phase.key)}
          >
            <i className="fa-regular fa-trash-can" aria-hidden="true" />
          </button>
          {narrow && (
            <button type="button" className="btn btn-sm btn-outline-primary" onClick={openPhaseSettings}>
              <i className="fa-solid fa-sliders me-1" aria-hidden="true" />
              {t('design_editor_settings')}
            </button>
          )}
        </div>
      </header>

      <PhaseChips
        store={store}
        state={state}
        phase={phase}
        phaseIndex={phaseIndex}
        onOpenSettings={openPhaseSettings}
      />
      <PhaseInstructions store={store} state={state} phase={phase} phaseIndex={phaseIndex} />

      <h3 className="h6 design-editor-questions-title" id={questionsId}>
        {t('design_editor_questions_title')}
        <span className="text-body-secondary ms-2">{phase.items.length}</span>
      </h3>
      {phase.items.length === 0 ? (
        <p className="text-body-secondary">{t('design_editor_no_questions')}</p>
      ) : (
        <ol className="design-editor-items" aria-labelledby={questionsId}>
          {phase.items.map((item, index) => (
            <ItemCard
              key={item.key}
              store={store}
              state={state}
              slots={slots}
              phase={phase}
              item={item}
              itemIndex={index}
              narrow={narrow}
              dragRowProps={rowProps(item.key)}
              dragHandleProps={handleProps(item.key)}
            />
          ))}
        </ol>
      )}
      <ItemTypePicker store={store} state={state} phase={phase} />
    </section>
  );
}
