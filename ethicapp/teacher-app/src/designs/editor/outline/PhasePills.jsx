import { useTranslation } from '../../../i18n/useTranslation.js';
import { allPhaseFacts } from '../phaseFacts.js';
import { useProblemTarget } from '../problems/problemsContext.js';
import { designTarget } from '../problems/problemTargets.js';

/**
 * The strip of phase pills below 1200 px (#1555, frame G of
 * docs/design/design-editor/): "Estructura", which opens the outline as a
 * drawer, one pill per phase, and "+" to add a phase.
 */
export default function PhasePills({ store, state, slots, onOpenOutline }) {
  const { t } = useTranslation();
  const { PhaseProblemsMark } = slots;
  const facts = allPhaseFacts(state.document);
  // A design without phases (#1559): "Ir" focuses "+".
  const addPhaseRef = useProblemTarget(designTarget('phases'));

  return (
    <div className="design-editor-pills">
      <button type="button" className="btn btn-sm btn-outline-secondary" onClick={onOpenOutline}>
        <i className="fa-solid fa-bars me-1" aria-hidden="true" />
        {t('design_editor_outline_title')}
      </button>
      <ul className="design-editor-pill-list" aria-label={t('design_editor_phase_pills_label')}>
        {facts.map((fact) => {
          const selected = state.selection.phaseKey === fact.phaseKey;
          return (
            <li key={fact.phaseKey}>
              <button
                type="button"
                className={`design-editor-pill${selected ? ' is-selected' : ''}`}
                aria-current={selected ? 'true' : undefined}
                onClick={() => store.selectPhase(fact.phaseKey)}
              >
                {fact.team
                  ? t('design_editor_pill_team', { number: fact.phaseNumber, size: fact.teamSize ?? '?' })
                  : t('design_editor_pill_individual', { number: fact.phaseNumber })}
                <PhaseProblemsMark state={state} phaseKey={fact.phaseKey} phaseNumber={fact.phaseNumber} />
              </button>
            </li>
          );
        })}
        <li>
          <button
            ref={addPhaseRef}
            type="button"
            className="design-editor-pill design-editor-pill-add"
            aria-label={t('add_phase_button_text')}
            title={t('add_phase_button_text')}
            disabled={state.readOnly}
            onClick={() => store.addPhase()}
          >
            <i className="fa-solid fa-plus" aria-hidden="true" />
          </button>
        </li>
      </ul>
    </div>
  );
}
