import { useId, useRef, useState } from 'react';
import RichText from '@ethicapp/shared/rich-text/RichText.jsx';
import { useTranslation } from '../../i18n/useTranslation.js';
import { useActivitySnapshot, usePhaseData } from '../state/hooks.js';
import { selectDesign } from '../state/selectors.js';
import { useClampOverflow } from './hooks.js';
import { designPhaseOf, phaseChips, phaseInstructions, phaseLegend } from './railData.js';
import RailCard from './RailCard.jsx';

// The instructions, clamped to three lines with "show more" when they do not
// fit, as the AngularJS rail's clamp-overflow does.
function ClampedInstructions({ instructions }) {
  const { t } = useTranslation();
  const bodyId = useId();
  const ref = useRef(null);
  const [open, setOpen] = useState(false);
  const overflowing = useClampOverflow(ref, instructions.text);

  return (
    <div className="phase-context-instructions-block">
      <h4 className="phase-context-label">{t('phase_instructions_title')}</h4>
      <div
        ref={ref}
        id={bodyId}
        className={`phase-context-instructions${open ? ' phase-context-instructions-open' : ''}`}
        data-testid="phase-instructions"
      >
        <RichText text={instructions.text} contentType={instructions.contentType} />
      </div>
      {(overflowing || open) && (
        <button
          type="button"
          className="btn btn-link btn-sm phase-context-more"
          aria-expanded={open ? 'true' : 'false'}
          aria-controls={bodyId}
          onClick={() => setOpen((value) => !value)}
        >
          {t(open ? 'dashboard_show_less' : 'dashboard_show_more')}
        </button>
      )}
    </div>
  );
}

function ItemMeta({ item }) {
  const { t } = useTranslation();
  const parts = [];
  if (item.leftPole && item.rightPole) {
    parts.push(`${item.leftPole} ↔ ${item.rightPole}`);
  }
  if (item.range > 0) {
    parts.push(`1–${item.range}`);
  }

  return (
    <p className="phase-context-question-meta">
      {parts.join(' · ')}
      {item.justify && (
        <>
          <span className="text-danger" aria-hidden="true">*</span>
          {` · ${t('dashboard_question_justified')}`}
          {item.minWords > 0 && `, ${t('dashboard_question_min_words', { count: item.minWords })}`}
        </>
      )}
    </p>
  );
}

// The phase's items, numbered I1, I2… as the response table's columns.
function ItemLegend({ items }) {
  const { t } = useTranslation();

  return (
    <>
      <h4 className="phase-context-label">{t('questions_title_text')}</h4>
      <ol className="phase-context-questions">
        {items.map((item) => (
          <li className="phase-context-question" key={item.itemInstanceId || item.number}>
            <abbr className="phase-context-question-number" title={`${t('item_label')} ${item.number}`}>
              {t('dashboard_item_short', { number: item.number })}
            </abbr>
            <div className="phase-context-question-body">
              {item.available ? (
                <>
                  <RichText text={item.text} contentType={item.contentType} />
                  <ItemMeta item={item} />
                </>
              ) : (
                <p className="phase-context-question-meta" title={t('dashboard_item_type_unavailable')}>
                  {t('dashboard_item_type_unavailable_short')}
                </p>
              )}
            </div>
          </li>
        ))}
      </ol>
    </>
  );
}

/**
 * "This phase" (#1528, epic #1502): the selected phase's features as chips,
 * its instructions clamped to three lines and its items as the legend of the
 * table's columns, as the AngularJS rail's compact phase description. In the
 * rail, `expanded` shows the features and instructions above the items, and
 * the card's toggle switches it; as a section below 1200 px, an open section
 * shows everything.
 */
export default function ThisPhaseCard({
  store, selectedPhaseId, collapsible, open, onToggle, expanded, onToggleExpanded
}) {
  const { t } = useTranslation();
  const state = useActivitySnapshot(store);
  const phaseData = usePhaseData(store, selectedPhaseId);

  if (!phaseData) {
    return null;
  }

  const design = selectDesign(state);
  const designPhase = designPhaseOf(design, phaseData.descriptor);
  const chips = phaseChips(design, designPhase);
  const instructions = phaseInstructions(designPhase);
  const legend = phaseLegend(phaseData.items, designPhase);
  const showDetails = collapsible || expanded;

  const toggle = collapsible ? null : (
    <button
      type="button"
      className="btn btn-link btn-sm dashboard-card-toggle"
      aria-expanded={expanded ? 'true' : 'false'}
      onClick={onToggleExpanded}
    >
      {t(expanded ? 'dashboard_this_phase_hide_details' : 'dashboard_this_phase_show_details')}
      {' '}
      <i className={`fa-solid ${expanded ? 'fa-chevron-up' : 'fa-chevron-down'}`} aria-hidden="true" />
    </button>
  );

  return (
    <RailCard
      className="dashboard-phase-context"
      title={t('dashboard_this_phase_title')}
      collapsible={collapsible}
      open={open}
      onToggle={onToggle}
      summary={t('dashboard_this_phase_summary')}
      action={toggle}
    >
      <div className="phase-context">
        {showDetails && (
          <div className="phase-context-details">
            <h4 className="visually-hidden">{t('features_title_text')}</h4>
            <ul className="phase-context-chips">
              {chips.map((chip) => (
                <li className="dashboard-chip" key={chip.id} title={chip.titleKey ? t(chip.titleKey) : undefined}>
                  {chip.labelKey ? `${t(chip.labelKey)}: ${t(chip.key, chip.params)}` : t(chip.key, chip.params)}
                </li>
              ))}
            </ul>
            {instructions && <ClampedInstructions key={phaseData.descriptor.id} instructions={instructions} />}
          </div>
        )}
        <ItemLegend items={legend} />
      </div>
    </RailCard>
  );
}
