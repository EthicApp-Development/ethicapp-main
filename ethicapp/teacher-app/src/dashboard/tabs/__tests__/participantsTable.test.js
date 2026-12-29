// The rows of the Participantes tab (#1530), as the AngularJS connected-users
// directive builds and orders them.
import { describe, expect, it } from 'vitest';
import {
  PARTICIPANT_SORT_FIELDS,
  participantRoleKey,
  participantRows,
  sortParticipantRows
} from '../participantsTable.js';

const translate = (key, params) => (params ? `${key} ${JSON.stringify(params)}` : key);
const USERS = Object.freeze([
  { id: 1, name: 'ana', role: 'A', mail: 'ana@example.cl' },
  { id: 2, name: 'Beto', role: 'A', mail: 'beto@example.cl' },
  { id: 9, name: 'Álvaro', role: 'P', mail: 'alvaro@example.cl' }
]);
const NUMBERS = new Map([[1, 37], [2, 4]]);

describe('participantRows', () => {
  it('keeps the users as they are while names show', () => {
    expect(participantRows(USERS, { namesHidden: false, numbers: NUMBERS, translate })).toEqual(USERS);
    expect(participantRows(null, { namesHidden: false, numbers: NUMBERS, translate })).toEqual([]);
  });

  it('names students by number, without email, while names are hidden', () => {
    const rows = participantRows(USERS, { namesHidden: true, numbers: NUMBERS, translate });

    expect(rows.map((row) => [row.id, row.name, row.mail, row.hiddenOrder])).toEqual([
      [9, 'Álvaro', 'alvaro@example.cl', 0],
      [2, 'dashboard_hidden_name_participant {"number":"04"}', null, 1],
      [1, 'dashboard_hidden_name_participant {"number":"37"}', null, 2]
    ]);
  });
});

describe('sortParticipantRows', () => {
  it('orders by name ignoring case and accents, each way', () => {
    const ascending = sortParticipantRows(USERS, { field: PARTICIPANT_SORT_FIELDS.NAME, namesHidden: false, locale: 'es-CL' });
    const descending = sortParticipantRows(USERS, {
      field: PARTICIPANT_SORT_FIELDS.NAME, reverse: true, namesHidden: false, locale: 'es-CL'
    });

    expect(ascending.map((row) => row.id)).toEqual([9, 1, 2]);
    expect(descending.map((row) => row.id)).toEqual([2, 1, 9]);
  });

  it('orders by role, keeping the list\'s order among equals', () => {
    const rows = sortParticipantRows(USERS, { field: PARTICIPANT_SORT_FIELDS.ROLE, namesHidden: false });

    expect(rows.map((row) => row.id)).toEqual([1, 2, 9]);
  });

  it('orders the name column by number while names are hidden, never by name', () => {
    const hidden = participantRows(USERS, { namesHidden: true, numbers: NUMBERS, translate });
    const rows = sortParticipantRows(hidden, { field: PARTICIPANT_SORT_FIELDS.NAME, reverse: true, namesHidden: true });

    expect(rows.map((row) => row.id)).toEqual([1, 2, 9]);
  });
});

describe('participantRoleKey', () => {
  it('names students as participants, and a user without a role too', () => {
    expect(participantRoleKey('A')).toBe('dashboard_participants_role_participant');
    expect(participantRoleKey(undefined)).toBe('dashboard_participants_role_participant');
    expect(participantRoleKey('P')).toBe('role_teacher');
    expect(participantRoleKey('X')).toBeNull();
  });
});
