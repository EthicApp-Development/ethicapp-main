// What the response detail panel (#1531, epic #1502) reads from the
// dashboard state, over the AngularJS helpers of response-detail.js and
// hidden-names.js. Plain functions.
//
// The panel opens on a target, `{ kind, id, phaseId, initialTab }`: `kind`
// is 'participant' or 'group' as the response table's `onOpenRow` names it,
// `id` the participant's or the group's id, `phaseId` the phase whose table
// row opened it and `initialTab` the tab a group opens on when the panel has
// tabs, 'answers' unless a participant's link to the group's chat opened it.
import { findDetailRow } from '@ethicapp/teacher-helpers/response-detail.js';
import { hiddenChatAuthorName } from '@ethicapp/teacher-helpers/hidden-names.js';
import { selectCurrentPhaseId, selectDesign, selectIsFinished } from '../state/selectors.js';

export const DETAIL_KINDS = Object.freeze({ PARTICIPANT: 'participant', GROUP: 'group' });
export const DETAIL_TABS = Object.freeze({ ANSWERS: 'answers', CHAT: 'chat' });

const TEACHER_AUTHOR_ROLE = 'P';

function positiveId(value) {
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : null;
}

/**
 * The panel's target for an `onOpenRow` argument of the phase `phaseId`, or
 * null when it names nothing the panel can open.
 * @param {{ kind: string, id: unknown }} row
 * @param {number|null} phaseId
 * @param {{ initialTab?: string }} [options]
 */
export function detailTarget({ kind, id } = {}, phaseId, { initialTab } = {}) {
  const targetId = positiveId(id);
  const targetPhaseId = positiveId(phaseId);
  if (targetId === null || targetPhaseId === null || !Object.values(DETAIL_KINDS).includes(kind)) {
    return null;
  }
  return Object.freeze({
    kind,
    id: targetId,
    phaseId: targetPhaseId,
    initialTab: kind === DETAIL_KINDS.GROUP && initialTab === DETAIL_TABS.CHAT ? DETAIL_TABS.CHAT : DETAIL_TABS.ANSWERS
  });
}

/** The target of a table row (a participant's or a group's summary row). */
export function rowDetailTarget(row, phaseId, options) {
  if (row?.groupStatistics) {
    return detailTarget({ kind: DETAIL_KINDS.GROUP, id: row.groupId }, phaseId, options);
  }
  return detailTarget({ kind: DETAIL_KINDS.PARTICIPANT, id: row?.userId }, phaseId, options);
}

/**
 * The key the table and the helpers know the target's row by
 * (response-detail.js detailRowKey): `student:<id>` or `group:<id>`.
 */
export function detailTargetKey(target) {
  if (!target) {
    return null;
  }
  return target.kind === DETAIL_KINDS.GROUP ? `group:${target.id}` : `student:${target.id}`;
}

/** The target's row among a phase's rows, or null. */
export function targetRow(rows, target) {
  return findDetailRow(rows, detailTargetKey(target));
}

/**
 * What the response table needs to mark the rows the panel shows
 * (response-detail.js isRowInDetail): the participant's row, or every row
 * of the group.
 */
export function detailSelection(target) {
  if (!target) {
    return null;
  }
  return target.kind === DETAIL_KINDS.GROUP
    ? { kind: 'group', key: detailTargetKey(target), groupId: target.id, groupNumber: null, userId: null }
    : { kind: 'student', key: detailTargetKey(target), groupId: null, groupNumber: null, userId: target.id };
}

// The design's phase of a started phase: by its key in the design (#1374),
// or else by its number.
function designPhaseOf(state, descriptor) {
  const phases = selectDesign(state)?.phases;
  if (!Array.isArray(phases)) {
    return null;
  }
  const byKey = typeof descriptor?.phaseKey === 'string'
    ? phases.find((phase) => phase?.key === descriptor.phaseKey)
    : null;
  return byKey ?? phases[Number(descriptor?.number) - 1] ?? null;
}

/**
 * Whether a started phase has a chat, as DashboardController
 * isChatEnabledForPhase tells: the started phase's `chat`, or else its
 * design phase's.
 */
export function phaseHasChat(state, phaseData) {
  const descriptor = phaseData?.descriptor;
  const started = (Array.isArray(state?.phases) ? state.phases : [])
    .find((phase) => positiveId(phase?.id) !== null && positiveId(phase.id) === positiveId(descriptor?.id));
  if (typeof started?.chat === 'boolean') {
    return started.chat;
  }
  if (typeof descriptor?.chat === 'boolean') {
    return descriptor.chat;
  }
  return designPhaseOf(state, descriptor)?.chat === true;
}

/**
 * Whether the teacher can write in a group's chat of this phase: only in
 * the current phase, with a chat, of an activity that is not finished
 * (DashboardController canUseLiveGroupChat). Otherwise the chat is
 * read-only.
 */
export function canUseLiveGroupChat(state, phaseData) {
  const phaseId = positiveId(phaseData?.descriptor?.id);
  return phaseId !== null && phaseHasChat(state, phaseData) && !selectIsFinished(state) &&
    phaseId === selectCurrentPhaseId(state);
}

/** The group's chat room in the phase, as the descriptor lists it, or null. */
export function descriptorChatRoomId(descriptor, groupId) {
  const rooms = Array.isArray(descriptor?.chatRooms) ? descriptor.chatRooms : [];
  const room = rooms.find((candidate) => positiveId(candidate?.groupId) === positiveId(groupId));
  return positiveId(room?.chatRoomId);
}

/** Whether a chat message is the teacher's own. */
export function isTeacherMessage(message) {
  return message?.authorRole === TEACHER_AUTHOR_ROLE;
}

/**
 * A chat message's author as the panel names it. The teacher's messages
 * read `teacherLabel` and an AI agent's its own name. A participant is named
 * by `memberNames` (participant id to the name the table shows, a pseudonym
 * while names are hidden); while names show, by the name the server sent
 * otherwise. With names hidden, a participant the group does not list gets
 * the pending pseudonym, never the server's name.
 * @param {object} message - A message as normalizeChatMessage reads it.
 * @param {{ namesHidden: boolean, memberNames: Map<number, string>,
 *     teacherLabel: string, translate: (key: string, params?: object) => string }} options
 */
export function chatAuthorName(message, { namesHidden, memberNames, teacherLabel, translate }) {
  if (namesHidden) {
    return hiddenChatAuthorName(message, {
      memberLabels: Object.fromEntries(memberNames),
      teacherLabel,
      translate
    });
  }
  if (isTeacherMessage(message)) {
    return teacherLabel;
  }
  return memberNames.get(positiveId(message?.uid)) || message?.authorName || '';
}

/**
 * A participant's answer to an item as the item details take it (see
 * itemDetails/itemDetails.js), from the participant's table row: the value
 * and comment its columns show, named as the table names the participant.
 */
export function rowAnswer(row, item) {
  const value = row?.[`r${item?.number}`];
  const comment = row?.[`commentR${item?.number}`];
  return {
    key: row?.userId ?? null,
    name: row?.userName ?? null,
    value: value === undefined || value === '' ? null : value,
    comment: typeof comment === 'string' && comment !== '' ? comment : null
  };
}
