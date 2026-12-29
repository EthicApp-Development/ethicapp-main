import { aiServicesTurnedOff } from '@ethicapp/teacher-helpers/activity-dashboard.js';
import { phaseEnabledServiceIds } from '@ethicapp/teacher-helpers/service-configuration-summary.js';
import { useTranslation } from '../../i18n/useTranslation.js';
import { useActivitySnapshot, usePhaseData } from '../state/hooks.js';
import { selectDescriptor, selectDesign } from '../state/selectors.js';
import { useLaunchNotice, usePhaseServices, useTutorModeNotices } from './hooks.js';
import { notRunningServiceName } from './phaseServices.js';
import PhaseServiceList from './PhaseServiceList.jsx';
import { aiServicesSummary, designPhaseOf } from './railData.js';
import RailCard from './RailCard.jsx';
import TutorModeNotices from './TutorModeNotices.jsx';

// The services the design enables that will not run in this activity
// (GET /activities/:id/launch-notice, #1524), until the teacher closes it.
function NotRunningNotice({ services, onDismiss }) {
  const { t, locale } = useTranslation();

  return (
    <div className="alert alert-warning alert-dismissible dashboard-services-not-running" role="alert">
      <p>{t('activity_services_not_running_text')}</p>
      <ul className="dashboard-services-not-running-list mb-0">
        {services.map((service) => <li key={service.id}>{notRunningServiceName(service, locale)}</li>)}
      </ul>
      <button
        type="button"
        className="btn-close"
        aria-label={t('activity_services_not_running_dismiss')}
        onClick={onDismiss}
      />
    </div>
  );
}

/**
 * "AI services" (#1528, epic #1502): at the top, the services that will not
 * run in the activity, which stays while the section is collapsed; then the
 * selected phase's services, one line each with details on demand, and its
 * tutor-mode notices. An activity launched with its AI services turned off
 * (#970) says so instead. Shown while there is a notice or the phase enables
 * a service.
 */
export default function AiServicesCard({ store, api, selectedPhaseId, collapsible, open, onToggle }) {
  const { t, locale } = useTranslation();
  const state = useActivitySnapshot(store);
  const phaseData = usePhaseData(store, selectedPhaseId);
  const notice = useLaunchNotice(store, api);

  const turnedOff = aiServicesTurnedOff(selectDescriptor(state));
  const designPhase = phaseData ? designPhaseOf(selectDesign(state), phaseData.descriptor) : null;
  const serviceCount = phaseEnabledServiceIds(designPhase).length;
  const describing = !turnedOff && serviceCount > 0;
  const { services, loading } = usePhaseServices(api, designPhase, locale, describing);
  const tutorNotices = useTutorModeNotices(store, api, phaseData?.descriptor?.id ?? null, describing);

  if (notice.services.length === 0 && serviceCount === 0) {
    return null;
  }

  const summary = aiServicesSummary(serviceCount, turnedOff);

  return (
    <RailCard
      className="dashboard-ai-services"
      title={t('dashboard_ai_services_title')}
      collapsible={collapsible}
      open={open}
      onToggle={onToggle}
      summary={summary ? t(summary.key, summary.params) : null}
      lead={notice.services.length > 0 && <NotRunningNotice services={notice.services} onDismiss={notice.dismiss} />}
    >
      {turnedOff ? (
        <p className="text-body-secondary dashboard-ai-services-off">
          <i className="fa-solid fa-power-off" aria-hidden="true" />
          {` ${t('dashboard_ai_services_turned_off')}`}
        </p>
      ) : (
        <>
          <PhaseServiceList services={services} loading={loading} />
          <TutorModeNotices notices={tutorNotices} />
        </>
      )}
    </RailCard>
  );
}
