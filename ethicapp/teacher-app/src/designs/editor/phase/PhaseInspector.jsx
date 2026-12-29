import { useTranslation } from '../../../i18n/useTranslation.js';
import { phaseFacts } from '../phaseFacts.js';
import { phaseChips } from './phaseChips.js';

/**
 * The inspector's "Fase" tab (slot `PhaseInspector`, #1555). A read-only
 * list of the phase's settings for now; sub-issue 09 (#1557) owns this
 * folder and puts the settings' fields here (frame B of
 * docs/design/design-editor/).
 *
 * Props: `{ store, state, phase, phaseIndex }`.
 */
export default function PhaseInspector({ state, phaseIndex }) {
  const { t } = useTranslation();
  const chips = phaseChips(phaseFacts(state.document, phaseIndex), t);

  return (
    <ul className="list-unstyled design-editor-inspector-list">
      {chips.map((chip) => (
        <li key={chip.id}>
          <i className={`${chip.icon} me-2`} aria-hidden="true" />
          {chip.text}
        </li>
      ))}
    </ul>
  );
}
