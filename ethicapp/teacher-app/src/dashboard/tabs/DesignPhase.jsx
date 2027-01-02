import { useId } from 'react';
import RichText from '@ethicapp/shared/rich-text/RichText.jsx';
import { useTranslation } from '../../i18n/useTranslation.js';
import DesignItem from './DesignItem.jsx';

const MODE_KEYS = Object.freeze({
  team: 'activity_bar_phase_mode_team',
  individual: 'activity_bar_phase_mode_individual'
});

// The phase's parameters, listed under "Features". The team rows only in a
// team phase.
function PhaseParameters({ parameters }) {
  const { t } = useTranslation();
  const rows = [
    parameters.modeLabelKey && [t('phase_mode_label'), t(parameters.modeLabelKey)],
    parameters.durationMinutes && [
      t('phase_duration_label'),
      t('phase_duration_minutes', { minutes: parameters.durationMinutes })
    ],
    parameters.team && [t('interaction_type_label'), t(parameters.anonymous ? 'anonymous_label' : 'identified_label')],
    parameters.team && [t('chat_enabled_label'), t(parameters.chat ? 'yes_label' : 'no_label')],
    parameters.team && parameters.groupingLabelKey && [t('grouping_algorithm_label'), t(parameters.groupingLabelKey)],
    parameters.team && parameters.groupSize && [t('group_size_label'), String(parameters.groupSize)],
    parameters.previousPhaseNumbers?.length > 0 && [
      t('previous_phases_label'),
      parameters.previousPhaseNumbers.join(', ')
    ]
  ].filter(Boolean);

  return (
    <dl className="dashboard-design-parameters">
      {rows.map(([label, value]) => (
        <div className="dashboard-design-parameter" key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * One phase in the Diseño tab (#1530, epic #1502): its number and mode,
 * where it stands (finished, in progress, not started) when `showStatus`,
 * its parameters, its instructions and its items, corrected items marked.
 * A phase without instructions (`hasInstructions: false`, #1491) says so
 * under the heading, where "Edit" still opens the dialog that turns them on,
 * and shows none of the text its snapshot keeps.
 * `phase` is an entry of activityDesignView's `phases`
 * (dashboard/tabs/activityDesignView.js). Items of a type the dashboard cannot
 * show yet are counted instead.
 *
 * With `actions` (DesignTab), the phase says what it takes while the
 * activity runs, and shows "Edit questions", "Edit" on its instructions and
 * on each item, each only when the phase or the item carries the capability.
 *
 * In the design viewer (#1554), `footer` closes the phase's body with its AI
 * services, and `renderItemFooter(phase, item)` adds the claim typology of
 * a question under its item. Without them the phase shows only the above.
 */
export default function DesignPhase({
  phase,
  showStatus = true,
  actions = null,
  footer = null,
  renderItemFooter = null
}) {
  const { t } = useTranslation();
  const titleId = useId();
  const items = phase.items.filter((item) => item.available);
  const statusClass = showStatus ? ` is-${phase.status}` : '';
  const canEditInstructions = Boolean(actions) && phase.capabilities?.instructions === true;
  const canEditQuestions = Boolean(actions) && phase.capabilities?.questions === true;
  const hasInstructions = phase.hasInstructions !== false;

  return (
    <article className={`card dashboard-design-phase${statusClass}`} aria-labelledby={titleId}>
      <header className="card-header dashboard-design-phase-heading">
        <h4 className="dashboard-design-phase-title" id={titleId}>
          {t('dashboard_phase_name', { number: phase.number, mode: t(MODE_KEYS[phase.mode] ?? MODE_KEYS.individual) })}
        </h4>
        {showStatus && (
          // corrections_phase_status_finished, corrections_phase_status_current,
          // corrections_phase_status_pending
          <span className={`dashboard-chip dashboard-design-phase-status is-${phase.status}`}>
            {t(phase.statusKey)}
          </span>
        )}
        {canEditQuestions && (
          <button
            type="button"
            className="btn btn-outline-secondary btn-sm dashboard-design-edit-questions"
            aria-label={t('corrections_edit_items_label', { number: phase.number })}
            onClick={() => actions.onEditQuestions(phase)}
          >
            <i className="fa-solid fa-list-ol me-1" aria-hidden="true" />
            {t('corrections_edit_items')}
          </button>
        )}
      </header>
      <div className="card-body">
        {actions && phase.helpKey && (
          // corrections_phase_help_current, corrections_phase_help_pending,
          // corrections_phase_help_finished
          <p className="form-text mt-0 dashboard-design-phase-help">{t(phase.helpKey)}</p>
        )}
        <h5 className="dashboard-design-section-title">{t('features_title_text')}</h5>
        <PhaseParameters parameters={phase.parameters} />

        {(phase.instructions || canEditInstructions || !hasInstructions) && (
          <>
            <div className="dashboard-design-section-heading">
              <h5 className="dashboard-design-section-title">{t('phase_instructions_title')}</h5>
              {canEditInstructions && (
                <button
                  type="button"
                  className="btn btn-outline-secondary btn-sm dashboard-design-edit-instructions"
                  aria-label={t('corrections_edit_instructions_label', { number: phase.number })}
                  onClick={() => actions.onEditInstructions(phase)}
                >
                  <i className="fa-solid fa-pen me-1" aria-hidden="true" />
                  {t('corrections_edit_instructions')}
                </button>
              )}
            </div>
            {hasInstructions ? (
              <div className="dashboard-design-instructions">
                <RichText text={phase.instructions} contentType={phase.instructionsContentType} />
              </div>
            ) : (
              <p className="text-body-secondary dashboard-design-no-instructions">
                {t('design_editor_phase_without_instructions')}
              </p>
            )}
          </>
        )}

        <h5 className="dashboard-design-section-title">{t('corrections_items_title')}</h5>
        {items.length > 0 && (
          <ol className="dashboard-design-item-list">
            {items.map((item) => (
              <DesignItem
                key={item.key ?? item.number}
                item={item}
                phaseNumber={phase.number}
                onEdit={actions ? (edited) => actions.onEditItem(phase, edited) : null}
                footer={renderItemFooter ? renderItemFooter(phase, item) : null}
              />
            ))}
          </ol>
        )}
        {phase.unavailableItemCount > 0 && (
          <p className="text-body-secondary dashboard-design-unavailable-items">
            <i className="fa-solid fa-circle-info" aria-hidden="true" />
            {` ${t('design_viewer_unavailable_items', { count: phase.unavailableItemCount })}`}
          </p>
        )}
        {footer}
      </div>
    </article>
  );
}
