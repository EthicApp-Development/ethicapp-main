// Designs as GET /designs lists them and earlier activities, for the launch
// wizard's tests (#1581).

function phase({ team = false, minutes = null, services = [] } = {}) {
  const value = {
    mode: team ? 'team' : 'individual',
    instructions: 'Answer.',
    items: [{ key: 'q1', type: 'semantic-differential' }]
  };
  if (team) {
    value.stdntAmount = 3;
    value.chat = true;
  }
  if (minutes !== null) {
    value.durationMinutes = minutes;
  }
  if (services.length > 0) {
    value.externalServices = { enabledServiceIds: services };
  }
  return value;
}

/**
 * A design of the teacher's as GET /designs lists it: an individual phase,
 * then a team phase of three with chat. `minutes` gives each phase that
 * duration; `services` are the first phase's AI services.
 */
export function listedDesign({
  id,
  title,
  createdAt = '2026-12-01T10:00:00Z',
  minutes = null,
  services = [],
  associatedCase = null,
  ...row
}) {
  return {
    id,
    design: {
      schemaVersion: 'ethicapp-design/v2',
      title,
      phases: [phase({ minutes, services }), phase({ team: true, minutes })]
    },
    userOwned: true,
    archived: false,
    complete: true,
    available: true,
    usesAiServices: services.length > 0,
    associatedCase,
    tags: [],
    createdAt,
    ...row
  };
}

export const READY = listedDesign({ id: 7, title: 'Decir la verdad', createdAt: '2026-12-10T10:00:00Z' });
export const OLDER = listedDesign({ id: 8, title: 'Privacidad en salud', createdAt: '2026-11-01T10:00:00Z' });
export const WITH_ERRORS = listedDesign({ id: 9, title: 'Con errores', complete: false });
export const ARCHIVED = listedDesign({ id: 10, title: 'Archivado', archived: true });
export const TIMED = listedDesign({ id: 11, title: 'Con tiempo', minutes: 10, createdAt: '2026-10-01T10:00:00Z' });
export const WITH_AI = listedDesign({
  id: 12, title: 'Con IA', services: ['mock-ai-response-review'], createdAt: '2026-09-01T10:00:00Z'
});

export const EARLIER_ACTIVITIES = Object.freeze([
  { sessionId: 30, designId: 8, description: 'Sección 2', time: '2026-12-20T10:00:00Z' },
  { sessionId: 31, designId: 8, description: 'Sección 3', time: '2026-12-21T10:00:00Z' }
]);
