// The response detail side panel of the activity dashboard (#1531, epic
// #1502), frames D to F of docs/design/teacher-activity-dashboard/: the
// React port of the AngularJS `response-detail-panel`. A row of the response
// table opens it next to the table, which stays visible and live; it shows
// one participant's answers, or one group's answers and chat.
import { useEffect, useId, useRef } from 'react';
import { phaseResponseCounts } from '@ethicapp/teacher-helpers/activity-dashboard.js';
import {
  adjacentDetailRow,
  detailKeyAction,
  detailRows,
  groupMemberRows,
  studentGroupRow
} from '@ethicapp/teacher-helpers/response-detail.js';
import { CaseVideosProvider } from '@ethicapp/shared/videos/CaseVideosContext.jsx';
import { useTranslation } from '../../i18n/useTranslation.js';
import { useHiddenNames } from '../responses/hiddenNames.jsx';
import { useDesignCase } from '../rail/hooks.js';
import { railApi } from '../rail/railApi.js';
import { useActivitySnapshot, usePhaseData } from '../state/hooks.js';
import { selectDescriptor } from '../state/selectors.js';
import {
  DETAIL_KINDS,
  DETAIL_TABS,
  canUseLiveGroupChat,
  detailTargetKey,
  phaseHasChat,
  rowDetailTarget,
  targetRow
} from './detailData.js';
import { useDetailUsesTabs } from './detailLayout.js';
import GroupDetail from './GroupDetail.jsx';
import { groupChatApi } from './groupChatApi.js';
import ParticipantDetail from './ParticipantDetail.jsx';
import './detail.scss';

function groupName(row, t) {
  return row.groupName ?? `${t('group_label')} ${row.groupNumber}`;
}

function scrollRowIntoView(key) {
  document.querySelector(`tr[data-detail-key="${key}"]`)?.scrollIntoView?.({ block: 'nearest' });
}

/**
 * The panel, inside the page's HiddenNamesProvider.
 *
 * - ‹ › and the ↑ ↓ keys move to the previous or next row, participants and
 *   groups alike, in the table's order (`onNavigate`); Escape and × close it
 *   (`onClose({ restoreFocus: true })`, the focus going back to the row).
 * - The focus moves to its heading whenever it shows a row.
 * - Another row replaces the content: each row mounts its own detail, so a
 *   group subscribes to its own chat and leaves the previous one.
 * - In a group phase, a participant's panel links to their group and its
 *   chat.
 * - While names are hidden, a participant's heading also names their group,
 *   since a letter only means something in it.
 * - It stays open when the Respuestas tab switches to "Por ítem" (#1532),
 *   which has no rows: the panel works from both views (dashboard proposal,
 *   "Two views of the responses"), and ↑ ↓ still follow the phase's rows.
 * @param {{
 *   store: object,
 *   target: { kind: 'participant'|'group', id: number, phaseId: number, initialTab: 'answers'|'chat' },
 *   onNavigate: (target: object) => void,
 *   onClose: (options?: { restoreFocus?: boolean }) => void,
 *   api?: object
 * }} props - `target` comes from useResponseDetail, which also says when it
 *     closes; `api` is for tests (groupChatApi.js).
 */
export default function ResponseDetailPanel({ store, target, onNavigate, onClose, api = groupChatApi }) {
  const { t } = useTranslation();
  const state = useActivitySnapshot(store);
  const phase = usePhaseData(store, target.phaseId);
  const { namesHidden, displayRows } = useHiddenNames();
  const designCase = useDesignCase(store, railApi, selectDescriptor(state)?.designId);
  const usesTabs = useDetailUsesTabs();
  const headingId = useId();
  const headingRef = useRef(null);
  const key = detailTargetKey(target);

  useEffect(() => {
    headingRef.current?.focus({ preventScroll: true });
    scrollRowIntoView(key);
  }, [key]);

  const rows = displayRows(phase);
  const row = targetRow(rows, target);
  if (!phase || !row) {
    return null;
  }

  const group = target.kind === DETAIL_KINDS.GROUP;
  const navigationRows = detailRows({ state: rows }, '');
  const previous = adjacentDetailRow(navigationRows, key, -1);
  const next = adjacentDetailRow(navigationRows, key, 1);
  const chatPhase = phaseHasChat(state, phase);
  const live = canUseLiveGroupChat(state, phase);
  const participantGroup = group ? null : studentGroupRow({ state: rows }, row);
  const phaseNumber = phase.descriptor.number;

  const navigate = (adjacent) => {
    if (adjacent) {
      onNavigate(rowDetailTarget(adjacent, target.phaseId));
    }
  };

  const onKeyDown = (event) => {
    const action = detailKeyAction(event);
    if (!action) {
      return;
    }
    event.preventDefault();
    if (action === 'close') {
      onClose({ restoreFocus: true });
    } else {
      navigate(action === 'previous' ? previous : next);
    }
  };

  let heading;
  let meta;
  if (group) {
    const counts = phaseResponseCounts({ state: groupMemberRows({ state: rows }, row) });
    heading = `${groupName(row, t)} · ${t('dashboard_phase_pill', { number: phaseNumber })}`;
    meta = (
      <>
        <span>{t('response_detail_member_count', { count: counts.participants })}</span>
        <span>{t('dashboard_answered_count', counts)}</span>
        {chatPhase && (
          <>
            <span>
              <i className="fa-regular fa-comments me-1" aria-hidden="true" />
              {t('response_detail_message_count', { count: row.totalChatCount || 0 })}
            </span>
            <span className={`badge rounded-pill border response-detail-chat-state${live ? ' response-detail-chat-live' : ''}`}>
              {t(live ? 'response_detail_chat_live' : 'response_detail_chat_read_only')}
            </span>
          </>
        )}
      </>
    );
  } else {
    const modeKey = phase.descriptor.mode === 'team' ? 'activity_bar_phase_mode_team' : 'activity_bar_phase_mode_individual';
    heading = `${t('answerOf')} ${row.userName}${namesHidden && participantGroup ? ` · ${groupName(participantGroup, t)}` : ''}`;
    meta = (
      <>
        <span>{t('dashboard_phase_name', { number: phaseNumber, mode: t(modeKey) })}</span>
        {participantGroup && (
          <button
            type="button"
            className="btn btn-link btn-sm response-detail-group-link"
            onClick={() => onNavigate(
              rowDetailTarget(participantGroup, target.phaseId, { initialTab: DETAIL_TABS.CHAT })
            )}
          >
            {t(chatPhase ? 'response_detail_open_group_chat' : 'response_detail_open_group', {
              group: groupName(participantGroup, t)
            })}
          </button>
        )}
      </>
    );
  }

  return (
    // The keys act anywhere in the panel; the buttons give the same actions.
    <aside className="response-detail-panel" aria-labelledby={headingId} onKeyDown={onKeyDown}>
      <header className="response-detail-header">
        <h3 className="response-detail-heading" id={headingId} ref={headingRef} tabIndex={-1}>{heading}</h3>
        <div className="response-detail-actions">
          <button
            type="button"
            className="btn btn-outline-secondary btn-sm"
            disabled={!previous}
            aria-label={t('response_detail_previous')}
            title={t('response_detail_previous')}
            onClick={() => navigate(previous)}
          >
            <i className="fa-solid fa-chevron-left" aria-hidden="true" />
          </button>
          <button
            type="button"
            className="btn btn-outline-secondary btn-sm"
            disabled={!next}
            aria-label={t('response_detail_next')}
            title={t('response_detail_next')}
            onClick={() => navigate(next)}
          >
            <i className="fa-solid fa-chevron-right" aria-hidden="true" />
          </button>
          <button
            type="button"
            className="btn btn-outline-secondary btn-sm"
            aria-label={t('response_detail_close')}
            title={t('response_detail_close')}
            onClick={() => onClose({ restoreFocus: true })}
          >
            <i className="fa-solid fa-xmark" aria-hidden="true" />
          </button>
        </div>
      </header>
      <div className="response-detail-meta">{meta}</div>
      <div className={`response-detail-body${group ? ' response-detail-body-group' : ''}`}>
        <CaseVideosProvider videos={designCase?.videos}>
          {group ? (
            <GroupDetail
              key={key}
              phase={phase}
              rows={rows}
              groupRow={row}
              chatPhase={chatPhase}
              live={live}
              useTabs={usesTabs}
              initialTab={target.initialTab}
              namesHidden={namesHidden}
              api={api}
            />
          ) : (
            <ParticipantDetail key={key} phase={phase} row={row} />
          )}
        </CaseVideosProvider>
      </div>
    </aside>
  );
}
