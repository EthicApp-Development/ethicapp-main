import { useEffect, useRef } from 'react';
import { phasePillMarker, scrollLeftToReveal } from '@ethicapp/teacher-helpers/activity-dashboard.js';
import { useTranslation } from '../../i18n/useTranslation.js';
import { usePhaseName, usePhaseNavigatorRows } from './hooks.js';
import PhaseRowStatus from './PhaseRowStatus.jsx';
import { isSelectedRow } from './railData.js';
import './dashboard-rail.scss';

// The phase navigator below 1200 px (#1528, epic #1502), above the main
// tabs: one pill per phase of the design, the current one with a dot and
// its answered count, the earlier ones with a check, as the AngularJS
// phase-pills. The row scrolls sideways when the pills do not fit, and the
// selected pill is brought into view whenever the selection changes, as when
// the next phase starts.
export default function PhasePills({ store, selectedPhaseId, onSelectPhase }) {
  const { t } = useTranslation();
  const rows = usePhaseNavigatorRows(store);
  const phaseName = usePhaseName();
  const listRef = useRef(null);

  useEffect(() => {
    const list = listRef.current;
    const pill = list?.querySelector('.phase-pill-selected');
    if (pill) {
      // Sideways only: the page does not scroll.
      list.scrollLeft = scrollLeftToReveal(list, pill);
    }
  }, [selectedPhaseId, rows.length]);

  return (
    <nav className="phase-pills" aria-label={t('dashboard_phases_title')}>
      <ol className="phase-pills-list" ref={listRef}>
        {rows.map((row) => {
          const selected = isSelectedRow(row, selectedPhaseId);
          const marker = phasePillMarker(row);
          const classes = [
            'phase-pill',
            selected && 'phase-pill-selected',
            row.current && 'phase-pill-current',
            !row.started && 'phase-pill-pending'
          ].filter(Boolean).join(' ');

          return (
            <li className="phase-pills-item" key={row.number}>
              <button
                type="button"
                className={classes}
                disabled={!row.started}
                aria-current={selected ? 'true' : undefined}
                onClick={() => onSelectPhase?.(row.phaseId)}
              >
                {marker === 'current' && <span className="phase-pill-dot" aria-hidden="true" />}
                {marker === 'done' && <i className="fa-solid fa-check phase-pill-check" aria-hidden="true" />}
                <span aria-hidden="true">
                  {t('dashboard_phase_pill', { number: row.number })}
                  {row.current && <span className="phase-pill-count">{` · ${row.answered}/${row.participants}`}</span>}
                </span>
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
