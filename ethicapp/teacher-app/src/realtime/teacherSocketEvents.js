// The /teacher namespace's rooms and events (#1510, epic #1501). The server
// side, with each payload, is documented in
// ethicapp/backend/sockets/teacher.socket.js.

/**
 * The rooms a teacher joins, by their join and leave events. The server
 * checks access on each join: the session's creator for `session-<id>`, the
 * creator of the group's session for `teacher-group-<id>`.
 */
export const TEACHER_ROOMS = Object.freeze({
  SESSION: Object.freeze({ join: 'joinSession', leave: 'leaveSession' }),
  GROUP_CHAT: Object.freeze({ join: 'joinGroupChat', leave: 'leaveGroupChat' })
});

/** Server-to-client events. */
export const TEACHER_SOCKET_EVENTS = Object.freeze({
  // Room `session-<sessionId>`.
  STUDENT_JOINED: 'onStudentJoined',
  RESPONSE_SUBMITTED: 'onResponseSubmitted',
  CHAT_MESSAGE: 'onChatMessage',
  EXTERNAL_SERVICE_INSTANTIATED: 'onExternalServiceInstantiated',
  PHASE_TRANSITION: 'onPhaseTransition',
  PHASE_CLOCK: 'onPhaseClock',
  ITEMS_CORRECTED: 'onItemsCorrected',
  PHASE_DEADLINE_REACHED: 'onPhaseDeadlineReached',
  ACTIVITY_FINISHED: 'onActivityFinished',
  // Room `teacher-group-<groupId>`.
  GROUP_CHAT_MESSAGE: 'onGroupChatMessage'
});
