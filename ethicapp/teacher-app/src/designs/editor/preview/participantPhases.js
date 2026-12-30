// The phases of a draft design as the student app's state carries them once
// each phase has started (#1560, epic #1505): what the participant preview
// hands to the shared participant views (frontend-shared/participant-items/,
// frontend-shared/participant-phase/).
//
// It follows the server field by field, so the preview shows what a launch
// would give participants:
//
// - a phase is what GET /activities/:id/full_state lists
//   (getStudentActivityPhases in backend/helpers/student-activity-state-helper.js):
//   its number, its instructions (`phaseInstructions` of the common
//   text-content-types.js, the same function, with the `stages.question` a v2
//   phase leaves null), and `features`: the mode, chat and anonymity of its
//   `stages` row (`phaseColumns` of backend/helpers/phase-start-helper.js) and
//   the numbers of the phases whose responses it shows
//   (`previousResponsePhaseNumbers` of backend/helpers/student-item-state.js);
// - its tasks are its item instances (`materializePhaseItems` of
//   backend/helpers/phase-items-helper.js, then `studentTask` of
//   student-item-state.js): the item's key, type, definition schema and
//   definition, revision 1 and its order from 1.
//
// The backend test helpers/__tests__/preview-launch-fixture.node-test.mjs
// writes the server's answer for one design into
// preview/__tests__/fixtures/launch-phases.json, and
// preview/__tests__/participantPhases.test.js checks this module against it.
//
// Two differences, both on purpose: an item instance id is the database's
// at launch, here a positive integer from `instanceIdOf` (stable per item
// key in the editor, so what the teacher typed in the preview follows the
// question when it moves); and an item of a type the server cannot launch
// (a rankable list today) is listed anyway, so the preview shows the
// unavailable-item notice where the launch would refuse the phase.
import { phaseInstructions } from '@ethicapp/common/text-content-types.js';

/**
 * The phase numbers (from 1) whose responses `phase` shows: its
 * `prevPhasesResponse` keys, each resolved to the number of the design's
 * phase with that key, unknown keys left out, repetitions dropped, in the
 * order the phase lists them. The server's `previousResponsePhaseNumbers`.
 * @param {object} document
 * @param {object} phase
 * @returns {number[]}
 */
export function previousResponsePhaseNumbers(document, phase) {
  const entries = Array.isArray(phase?.prevPhasesResponse) ? phase.prevPhasesResponse : [];
  const phases = Array.isArray(document?.phases) ? document.phases : [];
  const numbers = entries.map((entry) => {
    const index = typeof entry === 'string' ? phases.findIndex((candidate) => candidate?.key === entry) : -1;
    return index >= 0 ? index + 1 : null;
  });
  return [...new Set(numbers.filter((number) => number !== null))];
}

/**
 * The item instances of a phase, as the student's state lists them as tasks.
 * @param {object} phase A phase of an `ethicapp-design/v2` document.
 * @param {(itemKey: string, position: number) => number} instanceIdOf
 * @returns {Array<{ itemInstanceId: number, itemKey: string, itemType: string,
 *     definitionSchema: string, definition: object, revision: number, order: number }>}
 */
export function phaseItemInstances(phase, instanceIdOf) {
  const items = Array.isArray(phase?.items) ? phase.items : [];
  return items.map((item, position) => ({
    itemInstanceId: instanceIdOf(item.key, position),
    itemKey: item.key,
    itemType: item.type,
    definitionSchema: item.definitionSchema,
    definition: item.definition,
    revision: 1,
    order: position + 1
  }));
}

/**
 * The student's phase for phase `phaseIndex` (from 0) of `document`, as it is
 * right after the phase started: no responses yet.
 * @param {object} document
 * @param {number} phaseIndex
 * @param {(itemKey: string, position: number) => number} instanceIdOf
 */
export function participantPhase(document, phaseIndex, instanceIdOf) {
  const phase = document.phases[phaseIndex];
  return {
    number: phaseIndex + 1,
    ...phaseInstructions(phase, null),
    features: {
      mode: phase.mode,
      chat: phase.chat || false,
      anonymity: phase.anonymous || false,
      previousResponses: previousResponsePhaseNumbers(document, phase)
    },
    tasks: phaseItemInstances(phase, instanceIdOf),
    responses: [],
    peerResponses: []
  };
}

/**
 * Item instance ids numbered in order of first use from 1, one per item key:
 * the ids a fresh database gives the instances of phases started in order.
 * The editor keeps one per editor, so an item keeps its id while it moves.
 * @returns {(itemKey: string) => number}
 */
export function createInstanceIds() {
  const ids = new Map();
  return (itemKey) => {
    if (!ids.has(itemKey)) {
      ids.set(itemKey, ids.size + 1);
    }
    return ids.get(itemKey);
  };
}

/**
 * Every phase of `document` as the student's state carries it once started.
 * @param {object} document An `ethicapp-design/v2` document.
 * @param {{ instanceIdOf?: (itemKey: string, position: number) => number }} [options]
 */
export function participantPhases(document, { instanceIdOf = createInstanceIds() } = {}) {
  const phases = Array.isArray(document?.phases) ? document.phases : [];
  return phases.map((_, phaseIndex) => participantPhase(document, phaseIndex, instanceIdOf));
}
