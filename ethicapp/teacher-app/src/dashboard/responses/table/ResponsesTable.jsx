import { detailRowKey, isRowActivationKey, isRowInDetail } from '@ethicapp/teacher-helpers/response-detail.js';
import { useTranslation } from '../../../i18n/useTranslation.js';
import ItemColumnHeader from './ItemColumnHeader.jsx';
import { GroupItemCell, ParticipantItemCell } from './itemCells.jsx';

function rowKey(row, index) {
  if (row.groupStatistics) {
    return `group:${row.groupId ?? `n${row.groupNumber}`}`;
  }
  return row.userId !== null && row.userId !== undefined ? `participant:${row.userId}` : `row:${index}`;
}

// What a row opens in the side panel (#1531): a participant's row the
// participant, a group's summary row the group.
function rowTarget(row) {
  return row.groupStatistics
    ? { kind: 'group', id: row.groupId ?? null }
    : { kind: 'participant', id: row.userId ?? null };
}

// A row is interactive only when the page gives it something to open: it
// takes the focus, and Enter or Space opens it as a click does.
function rowInteraction(row, onOpenRow) {
  if (typeof onOpenRow !== 'function') {
    return {};
  }
  const open = () => onOpenRow(rowTarget(row));
  return {
    tabIndex: 0,
    // The side panel gives the focus back to the row it showed.
    'data-detail-key': detailRowKey(row) ?? undefined,
    onClick: open,
    onKeyDown: (event) => {
      if (isRowActivationKey(event)) {
        event.preventDefault();
        open();
      }
    }
  };
}

// The rows the side panel shows (#1531): the participant's row, or every
// row of the group, marked as the current ones.
function detailRowProps(row, openDetail, className) {
  const inDetail = isRowInDetail(openDetail, row);
  return {
    className: [className, inDetail && 'responses-row-in-detail'].filter(Boolean).join(' ') || undefined,
    'aria-current': inDetail ? 'true' : undefined
  };
}

function ChatCount({ count }) {
  return (
    <span className="text-nowrap">
      <i className="fa-solid fa-comments text-body-secondary me-1" aria-hidden="true" />
      {count || 0}
    </span>
  );
}

/**
 * A started phase's response table: one row per participant and, in a team
 * phase, each group's summary row after its members, with one column per
 * item of the phase. Its header stays visible while the page scrolls.
 * @param {{
 *   phase: object,
 *   rows: Array<object>,
 *   participantCount: number,
 *   onOpenRow?: (target: { kind: 'participant'|'group', id: number|null }) => void,
 *   highlighted: Set<number>,
 *   openDetail?: object|null
 * }} props - `phase` is the started phase's data (its descriptor and
 *     items); `rows` are the rows to draw, already named, ordered and
 *     filtered; `openDetail` what the side panel shows
 *     (response-detail.js isRowInDetail), or null.
 */
export default function ResponsesTable({ phase, rows, participantCount, onOpenRow, highlighted, openDetail = null }) {
  const { t } = useTranslation();
  const team = phase.descriptor?.mode === 'team';
  const items = Array.isArray(phase.items) ? phase.items : [];
  const columnCount = items.length + (team ? 3 : 1);
  const justifies = items.some((item) => item.justify);
  const interactive = typeof onOpenRow === 'function';

  return (
    <table className={`table table-sm align-middle responses-table${interactive ? ' table-hover' : ''}`}>
      <thead>
        <tr>
          <th scope="col">{t('participant_column_header')}</th>
          {team && <th scope="col">{t('group_column_header')}</th>}
          {items.map((item, index) => (
            <th scope="col" key={item.itemInstanceId || item.number}>
              <ItemColumnHeader item={item} alignEnd={index === items.length - 1 && index > 0} />
            </th>
          ))}
          {team && <th scope="col">{t('chat_column_header')}</th>}
        </tr>
      </thead>
      <tbody>
        {rows.map((row, index) => (row.groupStatistics ? (
          <tr
            key={rowKey(row, index)}
            {...detailRowProps(row, openDetail, 'table-secondary responses-group-row')}
            {...rowInteraction(row, onOpenRow)}
          >
            <td><strong>{row.groupName ?? `${t('group_label')} ${row.groupNumber}`}</strong></td>
            <td><strong>{row.groupNumber}</strong></td>
            {items.map((item) => (
              <td key={item.itemInstanceId || item.number}><GroupItemCell item={item} row={row} /></td>
            ))}
            <td>
              <strong>{`${t('group_chat_total_label')}: `}</strong>
              <ChatCount count={row.totalChatCount} />
            </td>
          </tr>
        ) : (
          <tr
            key={rowKey(row, index)}
            {...detailRowProps(row, openDetail, highlighted.has(Number(row.userId)) && 'responses-row-highlighted')}
            data-highlighted={highlighted.has(Number(row.userId)) ? 'true' : undefined}
            {...rowInteraction(row, onOpenRow)}
          >
            <td>{row.userName}</td>
            {team && <td>{row.groupNumber ?? t('no_group_label')}</td>}
            {items.map((item) => (
              <td key={item.itemInstanceId || item.number}><ParticipantItemCell item={item} row={row} /></td>
            ))}
            {team && <td><ChatCount count={row.totalChatCount} /></td>}
          </tr>
        )))}
      </tbody>
      <tfoot>
        <tr>
          <td colSpan={columnCount} className="small text-body-secondary">
            <strong>{`${t('participants_label')}:`}</strong> {participantCount}
            {team && (
              <>
                {' · '}<strong>A:</strong> {t('average_label')}
                {' · '}<strong>CV:</strong> {t('coefficient_of_variation_label')}
                {' · '}<i className="fa-solid fa-comments" aria-hidden="true" /> {t('chat_messages_label')}
              </>
            )}
            {justifies && (
              <>
                {' · '}<span className="text-danger">*</span> {t('justification_required_caption')}
              </>
            )}
          </td>
        </tr>
      </tfoot>
    </table>
  );
}
