import { useTranslation } from '../../../i18n/useTranslation.js';
import { phaseFacts } from '../phaseFacts.js';
import { phaseChips } from './phaseChips.js';

/**
 * The phase's settings chips (slot `PhaseChips`, #1555): a click on any of
 * them opens the phase's settings in the inspector.
 *
 * Props: `{ store, state, phase, phaseIndex, onOpenSettings() }`.
 */
export default function PhaseChips({ state, phaseIndex, onOpenSettings }) {
  const { t } = useTranslation();
  const facts = phaseFacts(state.document, phaseIndex);

  return (
    <ul className="design-editor-chips" aria-label={t('design_editor_chips_label')}>
      {phaseChips(facts, t).map((chip) => (
        <li key={chip.id}>
          <button
            type="button"
            className="design-editor-chip"
            title={t('design_editor_chip_open')}
            onClick={onOpenSettings}
          >
            <i className={`${chip.icon} me-1`} aria-hidden="true" />
            {chip.text}
          </button>
        </li>
      ))}
    </ul>
  );
}
