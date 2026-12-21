// Rows of the generic item, response and chat model (V56, epic #1364) for
// the integration tests of forgetting (#1370). `query(sql, params)` resolves
// to the rows of a statement on the test database.

import { randomUUID } from 'node:crypto';

const FINISHED = 3;

export const SEMANTIC_DIFFERENTIAL_DEFINITION = Object.freeze({
  q_text: 'Should the pharmacist sign the record?',
  l_pole: 'No',
  r_pole: 'Yes',
  points: 7,
  just_required: false,
  justification_minimum_length_required: false,
  min_just_length: 0
});

/**
 * A finished activity of `teacherId` with one team phase, one semantic
 * differential item in it, and a group and an open chat room per entry of
 * `groups` (the number of groups).
 * @returns {Promise<{ sessionId: number, phaseId: number, itemInstanceId: number,
 *     groupIds: number[], roomIds: number[] }>}
 */
export async function insertGenericActivity(query, teacherId, { groups = 1 } = {}) {
  const [session] = await query(
    "INSERT INTO sessions (name, creator, status, type) VALUES ('Activity', $1, $2, 'T') RETURNING id",
    [teacherId, FINISHED]
  );
  const sessionId = Number(session.id);
  const [stage] = await query(
    "INSERT INTO stages (number, type, sesid) VALUES (1, 'team', $1) RETURNING id",
    [sessionId]
  );
  const phaseId = Number(stage.id);
  const [item] = await query(
    `
      INSERT INTO item_instances (session_id, phase_id, item_key, position, item_type, definition_schema, definition)
      VALUES ($1, $2, $3, 0, 'semantic-differential', 'semantic-differential/v1', $4::jsonb)
      RETURNING id
    `,
    [sessionId, phaseId, randomUUID(), JSON.stringify(SEMANTIC_DIFFERENTIAL_DEFINITION)]
  );
  const groupIds = [];
  const roomIds = [];
  for (let index = 0; index < groups; index += 1) {
    const [team] = await query('INSERT INTO teams (sesid, stageid) VALUES ($1, $2) RETURNING id', [sessionId, phaseId]);
    const [room] = await query(
      'INSERT INTO chat_rooms (session_id, phase_id, group_id) VALUES ($1, $2, $3) RETURNING id',
      [sessionId, phaseId, team.id]
    );
    groupIds.push(Number(team.id));
    roomIds.push(Number(room.id));
  }
  return { sessionId, phaseId, itemInstanceId: Number(item.id), groupIds, roomIds };
}

/** A semantic differential response; `body` follows semantic-differential-response/v1. */
export async function insertResponse(query, { itemInstanceId, userId, groupId = null, body, iteration = 1 }) {
  const [row] = await query(
    `
      INSERT INTO responses (item_instance_id, user_id, group_id, response_schema, body, item_revision, iteration)
      VALUES ($1, $2, $3, 'semantic-differential-response/v1', $4::jsonb, 1, $5)
      RETURNING id
    `,
    [itemInstanceId, userId, groupId, JSON.stringify(body), iteration]
  );
  return Number(row.id);
}

/** A participant's or teacher's chat message in a room. */
export async function insertChatMessage(query, { roomId, userId, content, contentType = 'text/plain' }) {
  const [row] = await query(
    `
      INSERT INTO chat_messages (chat_room_id, user_id, content, content_type)
      VALUES ($1, $2, $3, $4)
      RETURNING id
    `,
    [roomId, userId, content, contentType]
  );
  return Number(row.id);
}
