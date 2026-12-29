import { useTranslation } from '../../i18n/useTranslation.js';

/**
 * The line under a row's title: its phases, their planned duration when
 * the phases have one (#1107), and its case, as the AngularJS rows show
 * them.
 */
export default function DesignRowMeta({ row }) {
  const { t } = useTranslation();
  const parts = [t(row.phaseCountKey, { count: row.phaseCount })];
  if (row.plannedDuration) {
    parts.push(t(row.plannedDuration.key, row.plannedDuration.values));
  }
  parts.push(row.caseTitle ? `${t('launch_wizard_case_label')} ${row.caseTitle}` : t('designs_no_case'));

  return <span className="designs-row-meta">{parts.join(' · ')}</span>;
}
