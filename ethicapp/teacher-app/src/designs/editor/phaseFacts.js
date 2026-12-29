// What the editor shows about a phase without opening it (#1555, epic
// #1505): the outline row, the phase pills, the settings chips and the
// design's summary all read these facts, so they say the same thing. Plain
// functions over an ethicapp-design/v2 document.
import { isValidPhaseDuration } from '@ethicapp/teacher-helpers/phase-duration.js';
import { itemsOf, phasesOf } from '../model/designDocument.js';

function enabledServiceIdsOf(phase) {
  const ids = phase?.externalServices?.enabledServiceIds;
  return Array.isArray(ids) ? ids.filter((id) => typeof id === 'string' && id !== '') : [];
}

/**
 * The facts of the phase at `phaseIndex`.
 * @returns {{ phaseKey: string, phaseNumber: number, team: boolean,
 *     teamSize: number|null, grouping: string|null, chat: boolean,
 *     anonymous: boolean, durationMinutes: number|null,
 *     previousPhaseNumbers: number[], serviceIds: string[], itemCount: number }}
 */
export function phaseFacts(document, phaseIndex) {
  const phases = phasesOf(document);
  const phase = phases[phaseIndex];
  const team = phase?.mode === 'team';
  const numberOfKey = new Map(phases.map((candidate, index) => [candidate?.key, index + 1]));
  const previous = Array.isArray(phase?.prevPhasesResponse) ? phase.prevPhasesResponse : [];
  return {
    phaseKey: phase?.key,
    phaseNumber: phaseIndex + 1,
    team,
    teamSize: team && Number.isInteger(phase.stdntAmount) ? phase.stdntAmount : null,
    grouping: team && typeof phase.grouping_algorithm === 'string' ? phase.grouping_algorithm : null,
    chat: team && phase.chat === true,
    anonymous: team && phase.anonymous === true,
    durationMinutes: isValidPhaseDuration(phase?.durationMinutes) ? phase.durationMinutes : null,
    previousPhaseNumbers: previous
      .map((key) => numberOfKey.get(key))
      .filter((number) => Number.isInteger(number))
      .sort((left, right) => left - right),
    serviceIds: enabledServiceIdsOf(phase),
    itemCount: itemsOf(phase).length
  };
}

/** The facts of every phase, in order. */
export function allPhaseFacts(document) {
  return phasesOf(document).map((phase, index) => phaseFacts(document, index));
}

/**
 * The design's summary (frame H of docs/design/design-editor/): how many
 * phases of each mode, how many items of each type in the order types first
 * appear, and the phases where each AI service is on.
 * @returns {{ phaseCount: number, individualCount: number, teamCount: number,
 *     itemTypes: Array<{ type: string, count: number }>,
 *     services: Array<{ serviceId: string, phaseNumbers: number[] }> }}
 */
export function designSummary(document) {
  const facts = allPhaseFacts(document);
  const itemTypes = new Map();
  const services = new Map();
  phasesOf(document).forEach((phase, index) => {
    for (const item of itemsOf(phase)) {
      const type = typeof item?.type === 'string' ? item.type : '';
      itemTypes.set(type, (itemTypes.get(type) ?? 0) + 1);
    }
    for (const serviceId of facts[index].serviceIds) {
      services.set(serviceId, [...(services.get(serviceId) ?? []), index + 1]);
    }
  });
  const teamCount = facts.filter((fact) => fact.team).length;
  return {
    phaseCount: facts.length,
    individualCount: facts.length - teamCount,
    teamCount,
    itemTypes: [...itemTypes].map(([type, count]) => ({ type, count })),
    services: [...services].map(([serviceId, phaseNumbers]) => ({ serviceId, phaseNumbers }))
  };
}
