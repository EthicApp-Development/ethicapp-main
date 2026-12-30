import { useId } from 'react';
import {
  isPhaseDurationEnabled,
  isValidPhaseDuration,
  setPhaseDurationEnabled
} from '@ethicapp/teacher-helpers/phase-duration.js';
import { useTranslation } from '../../../i18n/useTranslation.js';
import { useProblemTarget } from '../problems/problemsContext.js';
import { phaseTarget } from '../problems/problemTargets.js';
import NumberStepper from './NumberStepper.jsx';
import { DURATION_LIMITS } from './phaseSettings.js';
import SettingSwitch from './SettingSwitch.jsx';
import { useTypingProblem, useWholeNumberDraft } from './useTypingProblem.js';

/**
 * "Tiempo" in the "Fase" tab (#1557, frame B): the phase's optional
 * duration (#1107), `durationMinutes`, whole minutes from 1 to 180. "Definir
 * duración" turns it on with 10 minutes (or the valid value it had) and off
 * by deleting the key (helpers/phase-duration.js). A duration the server
 * would refuse holds saving; the minutes are where "Ir" goes for it
 * (problems/, #1559).
 */
export default function DurationSection({ store, state, phase }) {
  const { t } = useTranslation();
  const baseId = useId();
  const { readOnly } = state;
  const enabled = isPhaseDurationEnabled(phase);

  return (
    <section className="design-editor-settings-group" aria-labelledby={`${baseId}-title`}>
      <h3 className="h6" id={`${baseId}-title`}>{t('design_editor_phase_time')}</h3>
      <SettingSwitch
        id={`${baseId}-switch`}
        label={t('phase_duration_switch_label')}
        checked={enabled}
        disabled={readOnly}
        onChange={(checked) => store.editPhase(
          phase.key,
          (copy) => setPhaseDurationEnabled(copy, checked),
          { path: ['durationMinutes'] }
        )}
      />
      {enabled && <DurationField store={store} phase={phase} readOnly={readOnly} />}
    </section>
  );
}

function DurationField({ store, phase, readOnly }) {
  const { t } = useTranslation();
  const baseId = useId();
  const draft = useWholeNumberDraft(phase.durationMinutes, DURATION_LIMITS,
    (value) => store.setField(['phases', phase.key, 'durationMinutes'], value, { typing: true }));
  const marked = draft.typing ? draft.invalid : !isValidPhaseDuration(phase.durationMinutes);
  useTypingProblem(store, `${phase.key}:duration`, marked ? { messageKey: 'save_design_invalid_phase_duration' } : null);
  const minutesRef = useProblemTarget(phaseTarget(phase.key, 'durationMinutes'));

  return (
    <div className="mt-2">
      <label className="visually-hidden" htmlFor={`${baseId}-minutes`}>{t('phase_duration_label')}</label>
      <NumberStepper
        inputRef={minutesRef}
        id={`${baseId}-minutes`}
        draft={draft}
        limits={DURATION_LIMITS}
        unit={t('phase_duration_unit')}
        label={t('phase_duration_label')}
        invalid={marked}
        describedBy={marked ? `${baseId}-problem` : undefined}
        disabled={readOnly}
      />
      {marked && (
        <div className="invalid-feedback d-block" id={`${baseId}-problem`} role="alert">
          {t('error_phase_duration_invalid')}
        </div>
      )}
    </div>
  );
}
