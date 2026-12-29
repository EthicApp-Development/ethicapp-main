// The rows of the dashboard's Participantes tab (#1530, epic #1502), as the
// AngularJS `connected-users` directive builds and orders them, over the
// helpers of hidden-names.js (#897). Plain functions; ParticipantsTab.jsx
// hands them the store's users and the page's hidden names.
import { hiddenNameUsers } from '@ethicapp/teacher-helpers/hidden-names.js';

/** The columns the table orders by. */
export const PARTICIPANT_SORT_FIELDS = Object.freeze({
  NAME: 'name',
  ROLE: 'role'
});

// The translation key of a session user's role. People in an activity are
// participants, whatever their role elsewhere.
const ROLE_KEYS = Object.freeze({
  A: 'dashboard_participants_role_participant',
  P: 'role_teacher'
});

/**
 * The key of a role's label, or null for a role without one. A user without
 * a role is a student, as hidden-names.js counts them.
 */
export function participantRoleKey(role) {
  const code = role || 'A';
  return Object.hasOwn(ROLE_KEYS, code) ? ROLE_KEYS[code] : null;
}

/**
 * The session's users as the tab lists them, in the order of the list:
 * as they are while names show; while they are hidden, each student named
 * by their number and without their email, `hiddenOrder` being their place
 * by number (hidden-names.js hiddenNameUsers). The teacher keeps their name.
 * @param {Array<object>} users - The session's users (`id`, `name`, `mail`,
 *     `role`, `device`).
 * @param {{ namesHidden: boolean, numbers: Map<number, number>,
 *     translate: (key: string, params?: object) => string }} options
 */
export function participantRows(users, { namesHidden, numbers, translate }) {
  const list = Array.isArray(users) ? users.filter((user) => user && typeof user === 'object') : [];
  if (!namesHidden) {
    return list;
  }
  return hiddenNameUsers(list, { numbers, translate });
}

function compareText(left, right, locale) {
  return String(left ?? '').localeCompare(String(right ?? ''), locale, { sensitivity: 'base', numeric: true });
}

/**
 * The rows ordered by `field`, ascending or `reverse`, as the AngularJS
 * table: while names are hidden, the name column orders by number
 * (`hiddenOrder`), never by name. Ties keep the list's order. A new array.
 * @param {Array<object>} rows - participantRows' rows.
 * @param {{ field: string, reverse?: boolean, namesHidden: boolean,
 *     locale?: string }} options
 */
export function sortParticipantRows(rows, { field, reverse = false, namesHidden, locale }) {
  const byNumber = namesHidden && field === PARTICIPANT_SORT_FIELDS.NAME;
  const compare = byNumber
    ? (left, right) => left.row.hiddenOrder - right.row.hiddenOrder
    : (left, right) => compareText(left.row[field], right.row[field], locale);
  const direction = reverse ? -1 : 1;

  return rows
    .map((row, index) => ({ row, index }))
    .sort((left, right) => (direction * compare(left, right)) || left.index - right.index)
    .map(({ row }) => row);
}
