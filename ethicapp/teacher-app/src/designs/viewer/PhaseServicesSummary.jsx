import { phaseEnabledServiceIds } from '@ethicapp/teacher-helpers/service-configuration-summary.js';
import { usePhaseServices } from '../../dashboard/rail/hooks.js';
import PhaseServiceList from '../../dashboard/rail/PhaseServiceList.jsx';
import { useTranslation } from '../../i18n/useTranslation.js';

/**
 * A phase's AI services in the design viewer (#1554, epic #1505), the port
 * of the AngularJS `phase-external-services-summary` the design view shows
 * under each phase: a heading, then each enabled service with its settings,
 * in the page's language. It reads them with the dashboard's reader
 * (src/dashboard/rail/phaseServices.js) and draws them with its list, the
 * described settings open. A phase without services shows nothing.
 *
 * `api` is the viewer's services API (viewerServicesApi.js), shared by
 * the page's phases.
 */
export default function PhaseServicesSummary({ designPhase, api }) {
  const { t, locale } = useTranslation();
  const enabled = phaseEnabledServiceIds(designPhase).length > 0;
  const { services, loading } = usePhaseServices(api, designPhase, locale, enabled);

  if (!enabled) {
    return null;
  }
  return (
    <section className="design-viewer-phase-services">
      <h5 className="dashboard-design-section-title">{t('external_services_title')}</h5>
      <PhaseServiceList services={services} loading={loading} expandReady />
    </section>
  );
}
