import { useTranslation } from '../../i18n/useTranslation.js';
import DesignLink from '../../designs/DesignLink.jsx';
import { activityDashboardTarget } from '../model/index.js';
import ActivityRowMenu from './ActivityRowMenu.jsx';

const STATUS_ICONS = Object.freeze({
  'not-started': 'fa-regular fa-circle',
  'in-progress': 'fa-solid fa-circle',
  finished: 'fa-solid fa-square'
});

/** A label of the row model: a translation key with its parameters, or plain text. */
function labelText(t, label) {
  if (!label) {
    return '';
  }
  return label.key ? t(label.key, label.params) : (label.text ?? '');
}

function RowTitle({ row }) {
  const { name, description } = row.title;
  return (
    <DesignLink target={activityDashboardTarget(row.id)} className="activities-row-title">
      <span className="activities-row-name">{name}</span>
      {description && (
        <span className="activities-row-description">{name ? ' · ' : ''}{description}</span>
      )}
    </DesignLink>
  );
}

function RowStatus({ status }) {
  const { t } = useTranslation();
  // "Fase 2 de 3 · Grupal": the phase's mode is a key of its own.
  const params = status.modeKey ? { ...status.params, mode: t(status.modeKey) } : status.params;

  return (
    <>
      <span className={`activities-status activities-status-${status.id}`}>
        <i className={STATUS_ICONS[status.id]} aria-hidden="true" /> {t(status.key, params)}
      </span>
      {status.ai && (
        <abbr className="activities-ai-mark" title={t('activities_ai_mark_title')}>{t('activities_ai_mark')}</abbr>
      )}
    </>
  );
}

/**
 * A row of a tab's table (#1579, epic #1503), from buildActivityRow
 * (helpers/activities-table.js): the title, which opens the dashboard, with
 * the design and case under it; the status with its "IA" mark; the
 * participants; the code with its copy button ("En curso" only); the launch
 * or the end, with the full date on hover; the one visible action and the
 * "⋯" menu. Below 1200 px the styles draw it as a compact row.
 *
 * - `showCode`: the tab has the code's column.
 * - `dateField`: `launched` or `finished`, the row's field for the date
 *   column.
 * - `busy`: an action on the row is running.
 * - `onAction(row, action)`, `onCopyCode(row)`.
 */
export default function ActivityRow({ row, showCode, dateField, busy, onAction, onCopyCode }) {
  const { t } = useTranslation();
  const date = row[dateField];

  return (
    <tr className="activities-row" data-session-id={row.id}>
      <td className="activities-cell activities-cell-activity">
        <RowTitle row={row} />
        <span className="activities-row-meta">
          {row.meta.map((part) => `${t(part.key)}${part.text ? ` ${part.text}` : ''}`).join(' · ')}
        </span>
      </td>
      <td className="activities-cell activities-cell-status">
        <RowStatus status={row.status} />
      </td>
      <td className="activities-cell activities-cell-participants">
        <span className={`activities-participants${row.participants.none ? ' activities-participants-none' : ''}`}>
          {t(row.participants.key, row.participants.params)}
        </span>
      </td>
      {showCode && (
        <td className="activities-cell activities-cell-code">
          {row.code && (
            <span className="activities-code-group">
              <code className="activities-code">{row.code}</code>
              <button
                type="button"
                className="btn btn-link btn-sm activities-copy-code"
                title={t('activities_action_copy_code')}
                aria-label={`${t('activities_action_copy_code')}: ${row.code}`}
                onClick={() => onCopyCode(row)}
              >
                <i className="fa-regular fa-copy" aria-hidden="true" />
              </button>
            </span>
          )}
        </td>
      )}
      <td className="activities-cell activities-cell-date" title={labelText(t, date.hint) || undefined}>
        {labelText(t, date.label)}
      </td>
      <td className="activities-cell activities-cell-actions">
        <button
          type="button"
          className="btn btn-outline-secondary btn-sm activities-row-primary"
          data-action={row.primary.id}
          disabled={busy}
          onClick={() => onAction(row, row.primary)}
        >
          <i className={row.primary.icon} aria-hidden="true" /> {t(row.primary.key)}
        </button>
        <ActivityRowMenu
          title={row.titleText}
          entries={row.menu}
          disabled={busy}
          onRun={(entry) => onAction(row, entry)}
        />
      </td>
    </tr>
  );
}
