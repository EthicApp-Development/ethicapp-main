import { useTranslation } from '../../i18n/useTranslation.js';
import DesignLink from '../DesignLink.jsx';
import { designViewerTarget } from '../designLinks.js';
import DesignShareSwitch from '../share/DesignShareSwitch.jsx';
import DesignRowMeta from './DesignRowMeta.jsx';
import RowMenu from './RowMenu.jsx';

const STATUS_ICONS = Object.freeze({
  ready: 'fa-solid fa-circle',
  errors: 'fa-solid fa-triangle-exclamation',
  'in-use': 'fa-solid fa-lock',
  unavailable: 'fa-regular fa-clock'
});

function DesignStatus({ status }) {
  const { t } = useTranslation();
  const tooltip = status.tooltipKey ? t(status.tooltipKey) : null;

  // A design that is not available yet (#1331) shows a badge whose tooltip
  // says why; screen readers read it too.
  return (
    <span className={`designs-status designs-status-${status.tone}`} title={tooltip ?? undefined}>
      <i className={STATUS_ICONS[status.tone]} aria-hidden="true" /> {t(status.key, status.params)}
      {tooltip && <span className="visually-hidden"> {tooltip}</span>}
    </span>
  );
}

/**
 * A row of "My designs" or "Archived" (#1553, epic #1505), from
 * buildDesignRow() of designs-table.js: the title, which opens the viewer,
 * with its details; the status; the share switch; the one visible action
 * chosen by the state, and the "⋯" menu. Below 1200 px the styles draw it
 * as a compact row.
 *
 * - `busy`: an action on the design is running.
 * - `onAction(row, action)`: the visible action or a menu entry.
 * - `onSharingChanged(row, change)`, `onNotice(notice)`: the share switch's.
 * - `services`: the page's API modules, which the share switch calls.
 */
export default function DesignRow({ row, busy, onAction, onSharingChanged, onNotice, services }) {
  const { t } = useTranslation();

  return (
    <tr className="designs-row">
      <td className="designs-cell designs-cell-design">
        <DesignLink target={designViewerTarget(row.id)} className="designs-row-title">{row.title}</DesignLink>
        <DesignRowMeta row={row} />
      </td>
      <td className="designs-cell designs-cell-status">
        <DesignStatus status={row.status} />
      </td>
      <td className="designs-cell designs-cell-sharing">
        <span className="designs-sharing-label" aria-hidden="true">{t('designs_col_shared')}</span>
        <DesignShareSwitch
          design={row.design}
          title={row.title}
          disabled={busy}
          designsApi={services.designsApi}
          casesApi={services.casesApi}
          onChanged={(change) => onSharingChanged(row, change)}
          onNotice={onNotice}
        />
      </td>
      <td className="designs-cell designs-cell-actions">
        <button
          type="button"
          className="btn btn-outline-secondary btn-sm designs-row-primary"
          disabled={busy}
          onClick={() => onAction(row, row.primary)}
        >
          <i className={row.primary.icon} aria-hidden="true" /> {t(row.primary.key)}
        </button>
        <RowMenu title={row.title} entries={row.menu} disabled={busy} onRun={(entry) => onAction(row, entry)} />
      </td>
    </tr>
  );
}
