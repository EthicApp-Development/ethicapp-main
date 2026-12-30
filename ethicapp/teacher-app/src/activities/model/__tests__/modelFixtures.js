// Activities as GET /activities lists them, for the model's tests (#1578).

export const NOW = new Date('2026-12-30T18:00:00Z');
export const TABLE_OPTIONS = Object.freeze({ uiLanguage: 'es_CL', now: NOW, timeZone: 'America/Santiago' });

export function listedActivity(sessionId, fields = {}) {
  return {
    id: sessionId + 100,
    sessionId,
    name: 'Privacidad en apps de salud',
    description: `Sección ${sessionId}`,
    time: `2026-12-${String(10 + (sessionId % 15)).padStart(2, '0')}T15:00:00Z`,
    code: `k00${sessionId}c`,
    archived: false,
    status: 'initiated',
    designId: 40 + sessionId,
    designTitle: 'Privacidad en apps de salud',
    caseId: 7,
    caseTitle: 'Datos de pacientes en la nube',
    currentPhase: null,
    phaseCount: 3,
    participantCount: 0,
    aiServicesEnabled: false,
    timeMode: 'none',
    finishedAt: null,
    ...fields
  };
}

export const NOT_STARTED = listedActivity(1);
export const IN_PROGRESS = listedActivity(2, { status: 'in_progress', currentPhase: { number: 2, mode: 'team' }, participantCount: 14 });
export const FINISHED = listedActivity(3, { status: 'finished', finishedAt: '2026-12-29T20:30:00Z', participantCount: 1 });
export const ARCHIVED = listedActivity(4, { status: 'finished', archived: true, finishedAt: '2026-12-20T20:30:00Z' });
// No design and no case: the menu's entries for them are disabled.
export const BARE = listedActivity(5, { designId: null, designTitle: null, caseId: null, caseTitle: null, code: '' });
