import { useTranslation } from '../../i18n/useTranslation.js';
import DesignLink from '../../designs/DesignLink.jsx';
import { casePageTarget } from '../caseLinks.js';
import CaseRowMenu from './CaseRowMenu.jsx';
import { labelText } from './labelText.js';

const STATUS_ICONS = Object.freeze({
  ready: 'fa-solid fa-circle',
  processing: 'fa-solid fa-rotate',
  'pdf-error': 'fa-solid fa-triangle-exclamation',
  'in-use': 'fa-solid fa-lock'
});

/** The case's title, which opens its view, and its pages, material and language. */
export function CaseTitleCell({ row }) {
  const { t } = useTranslation();

  return (
    <td className="cases-cell cases-cell-case">
      <DesignLink target={casePageTarget(row.id)} className="cases-row-title">{row.title}</DesignLink>
      <span className="cases-row-meta">{row.meta.map((part) => labelText(t, part)).join(' · ')}</span>
    </td>
  );
}

/**
 * The sharing switch (#939, #1013): on when the case is public. It shows
 * `visibility` (the one being saved, while the save runs), and an archived
 * case's switch is disabled with its reason. A case in use keeps its sharing
 * editable (#1014).
 */
function ShareSwitch({ row, visibility, busy, onToggle }) {
  const { t } = useTranslation();
  const shared = visibility === 'public';
  const reason = row.sharing.reasonKey ? t(row.sharing.reasonKey) : '';
  const reasonId = `cases-sharing-reason-${row.id}`;

  return (
    <span className="cases-switch-wrapper" title={reason || undefined}>
      <button
        type="button"
        role="switch"
        className={`cases-switch${shared ? ' is-on' : ''}`}
        aria-checked={shared ? 'true' : 'false'}
        aria-label={`${t('cases_share_switch_label')}: ${row.title}`}
        aria-describedby={reason ? reasonId : undefined}
        disabled={row.sharing.disabled || busy}
        onClick={() => onToggle(row)}
      >
        <span className="cases-switch-knob" aria-hidden="true" />
      </button>
      {reason && <span className="visually-hidden" id={reasonId}>{reason}</span>}
    </span>
  );
}

/**
 * A row of "My cases" or "Archived" (#1604, epic #1504), from buildCaseRow
 * (the case model's caseTables): the title and its details, the status, the
 * designs that use the case, the sharing switch, the one visible action and
 * the "⋯" menu. Below 1200 px the styles draw it as a compact row.
 *
 * - `visibility`: what the switch shows.
 * - `busy`: an action on the row is running.
 * - `onAction(row, action)`, `onToggleSharing(row)`.
 */
export default function CaseRow({ row, visibility, busy, onAction, onToggleSharing }) {
  const { t } = useTranslation();
  const { status, designs } = row;

  return (
    <tr className="cases-row" data-case-id={row.id}>
      <CaseTitleCell row={row} />
      <td className="cases-cell cases-cell-status">
        <span className={`cases-status cases-status-${status.tone}`}>
          {STATUS_ICONS[status.tone] && <i className={STATUS_ICONS[status.tone]} aria-hidden="true" />}{' '}
          {t(status.key, status.params)}
        </span>
      </td>
      <td className="cases-cell cases-cell-designs">
        <span className={`cases-designs-total${designs.none ? ' cases-designs-none' : ''}`}>
          {t(designs.total.key, designs.total.params)}
        </span>
        {designs.others && (
          <span className="cases-designs-others">{t(designs.others.key, designs.others.params)}</span>
        )}
      </td>
      <td className="cases-cell cases-cell-sharing">
        <span className="cases-sharing-label" aria-hidden="true">{t('cases_col_shared')}</span>
        <ShareSwitch row={row} visibility={visibility} busy={busy} onToggle={onToggleSharing} />
      </td>
      <td className="cases-cell cases-cell-actions">
        <button
          type="button"
          className="btn btn-outline-secondary btn-sm cases-row-primary"
          data-action={row.primary.id}
          disabled={busy}
          onClick={() => onAction(row, row.primary)}
        >
          <i className={row.primary.icon} aria-hidden="true" /> {t(row.primary.key)}
        </button>
        <CaseRowMenu title={row.title} entries={row.menu} disabled={busy} onRun={(entry) => onAction(row, entry)} />
      </td>
    </tr>
  );
}
