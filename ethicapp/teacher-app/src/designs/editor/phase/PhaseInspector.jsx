import { useTranslation } from '../../../i18n/useTranslation.js';
import DurationSection from './DurationSection.jsx';
import ParticipationSection from './ParticipationSection.jsx';
import { useCaseInputs, useServiceCatalog } from './phaseServices.js';
import PreviousPhasesSection from './PreviousPhasesSection.jsx';
import ServicesSection from './ServicesSection.jsx';
import './phase-settings.scss';

function PhaseSettings({ store, state, phase, phaseIndex }) {
  const { locale } = useTranslation();
  const catalog = useServiceCatalog(store, locale);
  const caseInputsOf = useCaseInputs(store, state, catalog.caseServices, locale);
  const sectionProps = { store, state, phase, phaseIndex };

  return (
    <div className="design-editor-phase-settings">
      <ParticipationSection {...sectionProps} />
      <DurationSection {...sectionProps} />
      <PreviousPhasesSection {...sectionProps} />
      <ServicesSection {...sectionProps} catalog={catalog} caseInputsOf={caseInputsOf} />
    </div>
  );
}

/**
 * The inspector's "Fase" tab (slot `PhaseInspector`, #1557, frame B of
 * docs/design/design-editor/), in the order of today's editor: individual or
 * team, and for a team phase the grouping method, group size, chat and
 * anonymity; the duration; the previous phases whose responses are shown;
 * the AI services, each with its switch, settings and needed case analyses;
 * and the questions the agents receive. Each setting is stored as the
 * AngularJS editor stores it (design.edit.html, design-editor.controller.js
 * and its components), through the store's `setField` and `editPhase`.
 *
 * The settings are keyed by phase, so what a field holds while the teacher
 * types never moves to another phase.
 *
 * Props: `{ store, state, phase, phaseIndex }`.
 */
export default function PhaseInspector({ store, state, phase, phaseIndex }) {
  return <PhaseSettings key={phase.key} store={store} state={state} phase={phase} phaseIndex={phaseIndex} />;
}
