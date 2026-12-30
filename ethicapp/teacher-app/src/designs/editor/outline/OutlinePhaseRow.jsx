import { useTranslation } from '../../../i18n/useTranslation.js';
import ActionMenu from '../common/ActionMenu.jsx';
import { phaseMenuActions } from '../common/menuActions.js';
import { useEditorActions } from '../editorActionsContext.js';
import OutlineItems from './OutlineItems.jsx';

function questionCount(t, count) {
  return count === 1 ? t('design_editor_question_count_one') : t('design_editor_question_count', { count });
}

/**
 * One phase in the outline (#1555, frames A and D): its mode, duration,
 * number of questions, an AI mark and the problems slot; the handle to
 * drag it and the "⋯" menu. The selected phase lists its questions.
 */
export default function OutlinePhaseRow({
  store, state, slots, facts, phase, phaseCount, dragRowProps, dragHandleProps, onNavigate
}) {
  const { t } = useTranslation();
  const actions = useEditorActions();
  const { PhaseProblemsMark } = slots;
  const selected = state.selection.phaseKey === phase.key;
  const name = t('design_editor_phase_name', { number: facts.phaseNumber });

  return (
    <li className={`design-editor-outline-phase${selected ? ' is-selected' : ''}`} {...dragRowProps}>
      <div className="design-editor-outline-row">
        <span className="design-editor-grip" title={t('design_editor_drag_phase', { number: facts.phaseNumber })} aria-hidden="true" {...dragHandleProps}>
          <i className="fa-solid fa-grip-vertical" />
        </span>
        <button
          type="button"
          className="design-editor-outline-phase-button"
          aria-current={selected ? 'true' : undefined}
          onClick={() => {
            store.selectPhase(phase.key);
            onNavigate?.();
          }}
        >
          <span className="design-editor-outline-phase-name">{name}</span>
          <span className="design-editor-facts">
            <span className="design-editor-fact">
              {facts.team ? t('design_editor_mode_team', { size: facts.teamSize ?? '?' }) : t('design_editor_mode_individual')}
            </span>
            <span className="design-editor-fact">
              <i className="fa-regular fa-clock me-1" aria-hidden="true" />
              {facts.durationMinutes === null
                ? t('design_editor_no_duration')
                : t('phase_duration_minutes', { minutes: facts.durationMinutes })}
            </span>
            <span className="design-editor-fact">{questionCount(t, facts.itemCount)}</span>
            {facts.serviceIds.length > 0 && (
              <span className="design-editor-fact" title={t('design_editor_ai_mark_label')}>
                <i className="fa-solid fa-wand-magic-sparkles me-1" aria-hidden="true" />
                {t('design_editor_ai_mark')}
              </span>
            )}
          </span>
        </button>
        <PhaseProblemsMark state={state} phaseKey={phase.key} phaseNumber={facts.phaseNumber} />
        <ActionMenu
          label={t('design_editor_phase_menu_label', { number: facts.phaseNumber })}
          actions={phaseMenuActions({
            store,
            actions,
            t,
            phaseKey: phase.key,
            phaseIndex: facts.phaseNumber - 1,
            phaseCount,
            readOnly: state.readOnly
          })}
        />
      </div>
      {selected && <OutlineItems store={store} state={state} slots={slots} phase={phase} onNavigate={onNavigate} />}
    </li>
  );
}
