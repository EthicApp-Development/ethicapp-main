import { useTranslation } from '../../../i18n/useTranslation.js';
import { phaseFacts } from '../phaseFacts.js';
import { phaseChips } from './phaseChips.js';
import { CATALOG_STATUS, serviceLabel, useServiceCatalog } from './phaseServices.js';

/**
 * The phase's settings chips (slot `PhaseChips`, #1555, #1557): a summary of
 * the "Fase" tab's settings, its AI services named as the catalog names
 * them, or by id when the installation does not offer them. A click on any
 * of them opens the phase's settings in the inspector.
 *
 * Props: `{ store, state, phase, phaseIndex, onOpenSettings() }`.
 */
export default function PhaseChips({ store, state, phaseIndex, onOpenSettings }) {
  const { t, locale } = useTranslation();
  const facts = phaseFacts(state.document, phaseIndex);
  const catalog = useServiceCatalog(store, locale);
  const listed = (serviceId) => catalog.services.find((service) => service.id === serviceId) ?? { id: serviceId };
  const serviceName = catalog.status === CATALOG_STATUS.READY
    ? (serviceId) => serviceLabel(listed(serviceId), locale)
    : undefined;

  return (
    <ul className="design-editor-chips" aria-label={t('design_editor_chips_label')}>
      {phaseChips(facts, t, { serviceName }).map((chip) => (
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
