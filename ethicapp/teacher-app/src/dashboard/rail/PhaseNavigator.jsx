import { useId } from 'react';
import { useTranslation } from '../../i18n/useTranslation.js';
import { usePhaseName, usePhaseNavigatorRows } from './hooks.js';
import PhaseRowStatus from './PhaseRowStatus.jsx';
import { isSelectedRow } from './railData.js';

// The rail's phase navigator (#1528, epic #1502), as the AngularJS
// phase-navigator: one row per phase of the design with its mode and
// "answered / participants", the current phase marked with a progress
// meter. Started phases can be selected; the ones not started are listed but
// disabled. The page owns the selection (useSelectedPhase), which moves to
// each new phase when it starts.
export default function PhaseNavigator({ store, selectedPhaseId, onSelectPhase }) {
  const { t } = useTranslation();
  const titleId = useId();
  const rows = usePhaseNavigatorRows(store);
  const phaseName = usePhaseName();

  return (
    <section className="dashboard-card phase-navigator" aria-labelledby={titleId}>
      <h3 className="dashboard-card-title" id={titleId}>{t('dashboard_phases_title')}</h3>
      <ol className="phase-navigator-list">
        {rows.map((row) => {
          const selected = isSelectedRow(row, selectedPhaseId);
          const classes = [
            'phase-navigator-row',
            selected && 'phase-navigator-row-selected',
            row.current && 'phase-navigator-row-current',
            !row.started && 'phase-navigator-row-pending'
          ].filter(Boolean).join(' ');

          return (
            <li className="phase-navigator-item" key={row.number}>
              <button
                type="button"
                className={classes}
                disabled={!row.started}
                aria-current={selected ? 'true' : undefined}
                onClick={() => onSelectPhase?.(row.phaseId)}
              >
                <span className="phase-navigator-marker" aria-hidden="true" />
                <span className="phase-navigator-name">{phaseName(row)}</span>
                <span className="phase-navigator-count" aria-hidden="true">
                  {row.started ? `${row.answered}/${row.participants}` : '—'}
                </span>
                <PhaseRowStatus row={row} />
                {row.current && (
                  <span className="phase-navigator-meter" aria-hidden="true">
                    <span className="phase-navigator-meter-fill" style={{ width: `${row.progress}%` }} />
                  </span>
                )}
              </button>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
