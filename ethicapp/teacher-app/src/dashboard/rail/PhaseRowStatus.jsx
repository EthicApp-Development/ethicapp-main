import { useTranslation } from '../../i18n/useTranslation.js';

// What a phase of the navigator says to screen readers after its name, in
// its rows, pills and dots alike: how many answered, whether it is the
// current phase, or that it has not started. The accessible name of each
// phase starts with "Phase N · Mode" (`dashboard_phase_name`), which the
// browser tests look for (e2e/teacher/support/dashboard.js).
export default function PhaseRowStatus({ row }) {
  const { t } = useTranslation();

  return (
    <>
      {row.started && (
        <span className="visually-hidden">
          {` ${t('dashboard_answered_count', { answered: row.answered, participants: row.participants })}`}
        </span>
      )}
      {row.current && <span className="visually-hidden">{` ${t('dashboard_phase_current')}`}</span>}
      {!row.started && <span className="visually-hidden">{` ${t('dashboard_phase_not_started')}`}</span>}
    </>
  );
}

