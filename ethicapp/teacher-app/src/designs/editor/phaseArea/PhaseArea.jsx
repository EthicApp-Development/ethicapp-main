import { useTranslation } from '../../../i18n/useTranslation.js';
import { findPhase } from '../../model/index.js';
import DesignDataForm from '../designData/DesignDataForm.jsx';
import PhaseView from './PhaseView.jsx';

/**
 * The middle area (#1555): the selected phase, or "Datos del diseño".
 */
export default function PhaseArea({ store, state, slots, apis, narrow }) {
  const { t } = useTranslation();
  const found = state.selection.phaseKey ? findPhase(state.document, state.selection.phaseKey) : null;

  if (!found) {
    return (
      <>
        <DesignDataForm store={store} state={state} apis={apis} />
        {state.document.phases.length === 0 && (
          <p className="text-body-secondary mt-3">{t('design_editor_no_phases')}</p>
        )}
      </>
    );
  }
  return (
    <PhaseView
      key={found.phase.key}
      store={store}
      state={state}
      slots={slots}
      phase={found.phase}
      phaseIndex={found.phaseIndex}
      narrow={narrow}
    />
  );
}
