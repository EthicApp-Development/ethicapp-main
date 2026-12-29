// How the dashboard names participants while "Ocultar nombres" is on (#1529,
// epic #1502), over the AngularJS helpers of hidden-names.js (#897). The
// rules are the dashboard proposal's (docs/design/teacher-activity-dashboard/,
// "Hiding names", decisions of 2026-10-30):
//
// - in a phase with groups, the participant's letter within their group
//   ("Integrante B"); in a phase without groups, their activity-wide number
//   ("Participante 04"); never both for the same phase;
// - rows are ordered by pseudonym, never by name.
//
// Plain functions; hiddenNames.jsx hands them the page's state.
import {
  hiddenNameRows,
  participantId,
  participantPseudonym,
  pseudonymLabel
} from '@ethicapp/teacher-helpers/hidden-names.js';

function positiveId(value) {
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : null;
}

/** Whether a started phase's data (selectPhaseData) is a phase with groups. */
export function isGroupPhase(phase) {
  return phase?.descriptor?.mode === 'team';
}

function phaseRows(phase) {
  return Array.isArray(phase?.state) ? phase.state : [];
}

// A participant's table row in the phase: the row itself when it carries the
// group letter, else the phase's row of the same participant, else the bare
// id. `participant` is a table row (`userId`) or a session user (`id`).
function participantRow(participant, phase) {
  const userId = participantId(participant) ?? positiveId(participant?.id);
  if (userId === null) {
    return null;
  }
  if (participant?.groupLetter) {
    return participant;
  }
  return phaseRows(phase).find((row) => !row?.groupStatistics && participantId(row) === userId) ?? { userId };
}

/**
 * A participant's name as the dashboard shows it: their name while names
 * show; while they are hidden, their letter in a phase with groups and their
 * number otherwise ("Participante …" until the number arrives).
 * @param {object} participant - A table row (`userId`, `userName`) or a
 *     session user (`id`, `name`).
 * @param {object|null} phase - The started phase's data the name is shown
 *     in, or null outside a phase (the Participantes tab): numbers then.
 * @param {{ namesHidden: boolean, numbers: Map<number, number>,
 *     translate: (key: string, params?: object) => string }} options
 */
export function participantDisplayName(participant, phase, { namesHidden, numbers, translate }) {
  const name = participant?.userName ?? participant?.name ?? '';
  if (!namesHidden) {
    return name;
  }
  const row = participantRow(participant, phase);
  return pseudonymLabel(participantPseudonym(row, { groupPhase: isGroupPhase(phase), numbers }), translate);
}

/**
 * A phase's rows ordered by pseudonym, each participant named by it: by
 * letter within each group (the group's summary row after its members) in a
 * phase with groups, by number otherwise. The phase's own rows are left as
 * they are.
 * @param {object|null} phase - A started phase's data.
 * @param {{ numbers: Map<number, number>,
 *     translate: (key: string, params?: object) => string }} options
 */
export function rowsByPseudonym(phase, { numbers, translate }) {
  return hiddenNameRows(phaseRows(phase), { groupPhase: isGroupPhase(phase), numbers, translate });
}
