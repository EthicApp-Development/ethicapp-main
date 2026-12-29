import { useMemo } from 'react';
import { activityDesignView } from '@ethicapp/teacher-helpers/activity-design-view.js';
import { useTranslation } from '../../i18n/useTranslation.js';
import DesignPhase from './DesignPhase.jsx';
import './dashboard-tabs.scss';

// What the tab says first: what a design is, or, with the change actions,
// what may change while the activity runs, or that it no longer takes
// changes (the AngularJS activity-design template).
function DesignIntroduction({ takesChanges, actions, descriptor }) {
  const { t } = useTranslation();

  if (!actions || !descriptor) {
    return <p className="dashboard-design-explanation">{t('design_explanation_text')}</p>;
  }
  if (takesChanges) {
    return <p className="dashboard-design-explanation">{t('corrections_intro')}</p>;
  }
  return <div className="alert alert-info" role="status">{t('corrections_activity_closed')}</div>;
}

/**
 * A design, phase by phase (#1530, epic #1502): the Diseño tab
 * of the activity dashboard, and the design preview of the design editor
 * later (roadmap #904, epic 5). It ports the AngularJS `activity-design`
 * component's view, built by the same helper (activityDesignView,
 * helpers/activity-design-view.js).
 *
 * - `design`: the design snapshot, `{ phases: [...] }`.
 * - `descriptor`: the activity's descriptor, when the design runs in an
 *   activity. A started phase then shows its item instances (corrected
 *   items marked) and every phase where it stands; without it, every phase
 *   shows its snapshot items and no status.
 * - `actions`: the change actions of a running activity (11/12 of the
 *   epic, src/dashboard/corrections/useDesignCorrections.js):
 *   `{ onEditItem(phase, item), onEditInstructions(phase),
 *   onEditQuestions(phase) }`. Each element shows its action only
 *   when it carries the capability; without `actions` the tab is read-only,
 *   as the design editor's preview uses it.
 * - `footer`: what follows the phases, such as the history of changes.
 *
 * Rich texts read the case's videos from a CaseVideosProvider around it.
 */
export default function DesignTab({ design, descriptor = null, actions = null, footer = null }) {
  const { t } = useTranslation();
  const view = useMemo(() => activityDesignView(design, descriptor), [design, descriptor]);

  if (!design) {
    return <p className="text-body-secondary dashboard-design-tab" role="status">{t('loading')}</p>;
  }

  return (
    <section className="dashboard-design-tab" aria-label={t('activity_design_tab_title')}>
      <DesignIntroduction takesChanges={view.takesChanges} actions={actions} descriptor={descriptor} />
      <ol className="dashboard-design-phase-list">
        {view.phases.map((phase) => (
          <li key={phase.key ?? phase.number}>
            <DesignPhase phase={phase} showStatus={descriptor !== null} actions={actions} />
          </li>
        ))}
      </ol>
      {footer}
    </section>
  );
}
