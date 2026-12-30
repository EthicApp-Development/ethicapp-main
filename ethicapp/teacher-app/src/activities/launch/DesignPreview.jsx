import { casePageTarget } from '../../designs/designLinks.js';
import { useTranslation } from '../../i18n/useTranslation.js';
import { reactHref } from '../../shell/navigation.js';
import AiBadge from './AiBadge.jsx';

// A link that opens in a new tab, so the wizard keeps its state.
function NewTabLink({ href, className, children }) {
  const { t } = useTranslation();

  return (
    <a className={className} href={href} target="_blank" rel="noopener">
      {children} <span aria-hidden="true">&#8599;</span>
      <span className="visually-hidden">{t('launch_wizard_opens_new_tab')}</span>
    </a>
  );
}

function phaseMode(phase, t) {
  if (!phase.isTeam) {
    return t('activity_bar_phase_mode_individual');
  }
  return phase.groupSize
    ? t('launch_wizard_phase_team_size', { size: phase.groupSize })
    : t('activity_bar_phase_mode_team');
}

function PreviewPhases({ phases }) {
  const { t } = useTranslation();

  return (
    <ol className="launch-design-phases" aria-label={t('launch_wizard_phases_label')}>
      {phases.map((phase) => (
        <li className="launch-design-phase" key={phase.number}>
          <strong className="launch-design-phase-name">{t('launch_wizard_phase_label', { number: phase.number })}</strong>
          <span>
            {phaseMode(phase, t)}
            {phase.chat && ` · ${t('launch_wizard_phase_chat')}`}
            {` · ${t(phase.questionCountKey, { count: phase.questionCount })}`}
            {phase.durationMinutes && (
              <>
                {' · '}
                <span className="text-nowrap">{t('phase_duration_minutes', { minutes: phase.durationMinutes })}</span>
              </>
            )}
            {phase.services.map((service) => (
              <span className="launch-design-phase-service" key={service.id}>
                <span aria-hidden="true">&#10022;</span> {service.name || t('service_summary_unnamed_service')}
              </span>
            ))}
          </span>
        </li>
      ))}
    </ol>
  );
}

// "Created on … · Launched n times …", or "Never launched".
function previewDates(preview, t) {
  const parts = [];
  if (preview.createdDate) {
    parts.push(t('launch_wizard_created_on', { date: preview.createdDate }));
  }
  if (preview.launch) {
    parts.push(t(preview.launch.key, preview.launch.params));
  } else if (preview.createdDate) {
    parts.push(t('launch_wizard_never_launched_short'));
  } else {
    parts.push(t('launch_wizard_never_launched'));
  }
  return parts.join(' · ');
}

/**
 * The preview of the design chosen in step 1 (#1581), as the AngularJS
 * `launch-design-preview` component drew it (#971): its phases, its case,
 * and when it was created and last launched. From 1200 px it is a panel next
 * to the list; below, it fills the selected row (`inline`), without the
 * title, chips and case the row already shows. "View case" and "View design"
 * open in a new tab.
 *
 * `preview` is designPreview() of launchDesigns.js.
 */
export default function DesignPreview({ preview, inline = false }) {
  const { t } = useTranslation();
  const designHref = reactHref(`/designs/${encodeURIComponent(String(preview.id))}`);

  return (
    <div className={`launch-design-preview${inline ? ' launch-design-preview-inline' : ''}`}>
      {!inline && (
        <div>
          <p className="launch-design-preview-label">{t('launch_wizard_preview')}</p>
          <h3 className="launch-design-preview-title">{preview.title}</h3>
          <ul className="launch-design-chips">
            <li className="launch-design-chip">{t(preview.phaseCountKey, { count: preview.phaseCount })}</li>
            {preview.plannedDurationText && (
              <li className="launch-design-chip">{t(preview.plannedDurationText.key, preview.plannedDurationText.values)}</li>
            )}
            {preview.usesAiServices && <AiBadge as="li" />}
          </ul>
          <div className="launch-design-preview-case">
            {preview.associatedCase ? (
              <>
                <span>
                  <i className="fa fa-book me-1" aria-hidden="true" />
                  {t('launch_wizard_case_label')} <strong>{preview.associatedCase.title}</strong>
                </span>
                <NewTabLink className="launch-design-preview-case-link" href={casePageTarget(preview.associatedCase.id).href}>
                  {t('launch_wizard_view_case')}
                </NewTabLink>
              </>
            ) : (
              <span className="text-body-secondary">{t('design_no_case_associated')}</span>
            )}
          </div>
        </div>
      )}

      <PreviewPhases phases={preview.phases} />

      <p className="launch-design-preview-dates">
        {previewDates(preview, t)}
        {inline && (
          <>
            {' · '}
            <NewTabLink className="launch-design-preview-inline-link" href={designHref}>
              {t('launch_wizard_view_design')}
            </NewTabLink>
          </>
        )}
      </p>

      {!inline && (
        <NewTabLink className="btn btn-outline-secondary btn-sm" href={designHref}>
          {t('launch_wizard_view_design')}
        </NewTabLink>
      )}
    </div>
  );
}

