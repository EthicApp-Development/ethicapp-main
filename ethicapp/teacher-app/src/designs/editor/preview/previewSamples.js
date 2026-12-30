// What the participant preview (#1560) shows in place of what a running
// activity would load: the timer at the start of the phase, the group, the
// group's responses to earlier phases and a few chat messages. All of it is
// sample content, marked as such in the panel's notice and in its texts;
// nothing here reads or sends anything. Every function is pure.
import { formatRemaining, TIMER_STATES } from '@ethicapp/shared/participant-phase/phaseTimerText.js';
import { isValidPhaseDuration } from '@ethicapp/teacher-helpers/phase-duration.js';

// A sample group never shows more members than this, whatever its size.
const MAX_SAMPLE_MEMBERS = 3;

// The participant the preview stands for, and their sample teammates.
export const PREVIEW_USER_ID = 1;

/**
 * The timer's snapshot as the phase starts (PhaseTimer of
 * frontend-shared/participant-phase/): its whole duration, still; hidden for
 * a phase without a valid duration, as the student app hides it.
 * @param {object|null} phase A design phase.
 */
export function previewTimer(phase) {
  if (!isValidPhaseDuration(phase?.durationMinutes)) {
    return { state: TIMER_STATES.HIDDEN, announcement: null };
  }
  const seconds = phase.durationMinutes * 60;
  return {
    state: TIMER_STATES.RUNNING,
    display: formatRemaining(seconds),
    remainingSeconds: seconds,
    extended: false,
    announcement: null
  };
}

/** The member letter at `index` (0-based), as the server masks members. */
function memberLetter(index) {
  return String.fromCharCode('A'.charCodeAt(0) + index);
}

/**
 * The participant's sample group in a team phase, the participant first:
 * `{ user_id, anon_mask, name }`, as the chat reads `groupParticipants`.
 * An individual phase has no group.
 * @param {object|null} phase A design phase.
 * @param {(key: string, params?: object) => string} t
 */
export function sampleGroup(phase, t) {
  if (phase?.mode !== 'team') {
    return [];
  }
  const size = Number.isInteger(phase.stdntAmount) && phase.stdntAmount > 1 ? phase.stdntAmount : 2;
  return Array.from({ length: Math.min(size, MAX_SAMPLE_MEMBERS) }, (_, index) => ({
    user_id: PREVIEW_USER_ID + index,
    anon_mask: memberLetter(index),
    name: t('design_editor_preview_sample_member', { letter: memberLetter(index) })
  }));
}

/** A sample answer to a semantic differential definition, by member. */
function sampleAnswer(definition, memberIndex, memberCount, t) {
  const points = Number.isInteger(definition?.points) && definition.points > 1 ? definition.points : 7;
  const value = Math.max(1, Math.min(points, Math.round((points * (memberIndex + 1)) / (memberCount + 1))));
  return {
    value,
    justification: definition?.just_required === true ? t('design_editor_preview_sample_justification') : ''
  };
}

/**
 * The group's sample responses to earlier phases, shaped as GET
 * /phases/:id/user_group/:user_id/previous_responses answers: for each phase
 * number the current phase shows, that phase's item instances, each with
 * one response per sample member (the participant's own first). Only the
 * semantic differential has answers to show; other items get none.
 *
 * @param {Array<object>} phases The participants' phases (participantPhases.js).
 * @param {object} phase The participants' phase shown.
 * @param {Array<object>} group sampleGroup() of the phase, empty for an individual one.
 * @param {(key: string, params?: object) => string} t
 */
export function samplePreviousResponses(phases, phase, group, t) {
  const members = group.length > 0 ? group : [{ user_id: PREVIEW_USER_ID, anon_mask: null, name: '' }];
  return {
    phaseAnonymous: phase.features.anonymity === true,
    phases: phase.features.previousResponses
      .map((number) => phases[number - 1])
      .filter(Boolean)
      .map((previous) => ({
        phaseId: previous.number,
        phaseNumber: previous.number,
        tasks: previous.tasks.map((task) => ({
          ...task,
          responses: task.itemType === 'semantic-differential'
            ? members.map((member, index) => ({
              userId: member.user_id,
              authorName: member.name,
              anonMask: member.anon_mask,
              isSelf: index === 0,
              iteration: 1,
              body: sampleAnswer(task.definition, index, members.length, t),
              submittedAt: null
            }))
            : []
        }))
      }))
  };
}

/**
 * The sample messages of the group's chat, in the chat's message shape
 * (frontend-shared/participant-phase/chatMessageView.js): two teammates and
 * the participant, then, when the phase enables an AI service, a note where
 * its agent would intervene, which the preview never calls.
 * @param {object|null} phase A design phase.
 * @param {Array<object>} group sampleGroup() of the phase.
 * @param {(key: string, params?: object) => string} t
 */
export function sampleChatMessages(phase, group, t) {
  const peers = group.slice(1);
  const messages = [
    { id: 1, authorId: peers[0]?.user_id ?? null, authorRole: 'A', content: t('design_editor_preview_chat_sample_first') },
    { id: 2, authorId: PREVIEW_USER_ID, authorRole: 'A', content: t('design_editor_preview_chat_sample_second'), parentId: 1 },
    ...(peers[1]
      ? [{ id: 3, authorId: peers[1].user_id, authorRole: 'A', content: t('design_editor_preview_chat_sample_third') }]
      : [])
  ];
  const services = phase?.externalServices?.enabledServiceIds;
  if (Array.isArray(services) && services.length > 0) {
    messages.push({
      id: 4,
      authorId: null,
      authorRole: 'external_service',
      authorName: t('design_editor_preview_agent_name'),
      content: t('design_editor_preview_agent_note')
    });
  }
  return messages.map((message) => ({
    parentId: null,
    contentType: 'text/plain',
    createdAt: null,
    atsFeedback: null,
    ...message
  }));
}
