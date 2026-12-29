import { useTranslation } from '../../i18n/useTranslation.js';
import { usePhaseName, usePhaseNavigatorRows } from './hooks.js';
import PhaseRowStatus from './PhaseRowStatus.jsx';
import { isSelectedRow } from './railData.js';

// The rail folded into a 48 px strip of phase dots (#1528, epic #1502),
// while the response detail panel is open at 1366 px: one dot per phase of
// the design, the current one filled, the selected one ringed, as the
// AngularJS phase-dots. Started phases can still be selected.
export default function PhaseDots({ store, selectedPhaseId, onSelectPhase }) {
  const { t } = useTranslation();
  const rows = usePhaseNavigatorRows(store);
  const phaseName = usePhaseName();

  return (
    <nav className="phase-dots" aria-label={t('dashboard_phases_title')}>
      <ol className="phase-dots-list">
        {rows.map((row) => {
          const selected = isSelectedRow(row, selectedPhaseId);
          const classes = [
            'phase-dot',
            selected && 'phase-dot-selected',
            row.current && 'phase-dot-current',
            !row.started && 'phase-dot-pending'
          ].filter(Boolean).join(' ');

          return (
            <li className="phase-dots-item" key={row.number}>
              <button
                type="button"
                className={classes}
                disabled={!row.started}
                aria-current={selected ? 'true' : undefined}
                title={phaseName(row)}
                onClick={() => onSelectPhase?.(row.phaseId)}
              >
                <span className="visually-hidden">{phaseName(row)}</span>
                <PhaseRowStatus row={row} />
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
