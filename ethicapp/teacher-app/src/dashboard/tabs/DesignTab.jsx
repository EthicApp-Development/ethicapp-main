import { useMemo } from 'react';
import { activityDesignView } from '@ethicapp/teacher-helpers/activity-design-view.js';
import { useTranslation } from '../../i18n/useTranslation.js';
import DesignPhase from './DesignPhase.jsx';
import './dashboard-tabs.scss';

/**
 * A design, read-only, phase by phase (#1530, epic #1502): the Diseño tab
 * of the activity dashboard, and the design preview of the design editor
 * later (roadmap #904, epic 5). It ports the AngularJS `activity-design`
 * component's view, built by the same helper (activityDesignView,
 * helpers/activity-design-view.js), without its correction actions (11/12 of
 * the epic adds them) or its history.
 *
 * - `design`: the design snapshot, `{ phases: [...] }`.
 * - `descriptor`: the activity's descriptor, when the design runs in an
 *   activity. A started phase then shows its item instances (corrected
 *   items marked) and every phase where it stands; without it, every phase
 *   shows its snapshot items and no status.
 *
 * Rich texts read the case's videos from a CaseVideosProvider around it.
 */
export default function DesignTab({ design, descriptor = null }) {
  const { t } = useTranslation();
  const view = useMemo(() => activityDesignView(design, descriptor), [design, descriptor]);

  if (!design) {
    return <p className="text-body-secondary dashboard-design-tab" role="status">{t('loading')}</p>;
  }

  return (
    <section className="dashboard-design-tab" aria-label={t('activity_design_tab_title')}>
      <p className="dashboard-design-explanation">{t('design_explanation_text')}</p>
      <ol className="dashboard-design-phase-list">
        {view.phases.map((phase) => (
          <li key={phase.key ?? phase.number}>
            <DesignPhase phase={phase} showStatus={descriptor !== null} />
          </li>
        ))}
      </ol>
    </section>
  );
}
