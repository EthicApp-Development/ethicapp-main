// A fake API client and an activity for the dashboard state tests (#1526).
// The activity matches the AngularJS dashboard's test of the generic model
// (ethicapp/frontend/assets/js/controllers/teacher/__tests__/
// dashboard-generic-model.node-test.mjs), plus a third phase to start.
import { vi } from 'vitest';
import { API_ERROR_KINDS, ApiError } from '../../../api/apiError.js';
import { createFakeSocket } from '../../../realtime/__tests__/fakeSocket.js';
import { createTeacherRealtime } from '../../../realtime/teacherRealtime.js';
import { createActivityApi } from '../activityApi.js';
import { createActivityStore } from '../activityStore.js';

export const SESSION_ID = 10;

export function item(itemInstanceId, position, itemType = 'semantic-differential') {
  return {
    itemInstanceId,
    itemKey: `k${itemInstanceId}`,
    itemType,
    position,
    definitionSchema: `${itemType}/v1`,
    definition: itemType === 'semantic-differential'
      ? { q_text: `Q${itemInstanceId}`, points: 5, just_required: true }
      : { q_text: 'Ordena', elements: [] },
    revision: 1
  };
}

export function response(itemInstanceId, userId, value, justification, iteration = 1) {
  return {
    itemInstanceId,
    itemKey: `k${itemInstanceId}`,
    userId,
    groupId: null,
    body: justification ? { value, justification } : { value },
    iteration,
    submittedAt: null
  };
}

const PHASE_1 = { id: 40, number: 1, mode: 'individual', phaseKey: 'p1', items: [item(80, 0)], chatRooms: [] };
const PHASE_2 = {
  id: 41,
  number: 2,
  mode: 'team',
  phaseKey: 'p2',
  // A phase mixing item types (decision J).
  items: [item(91, 1, 'rankable-list'), item(90, 0)],
  chatRooms: [{ chatRoomId: 88, groupId: 7, closed: false }]
};
export const PHASE_3 = {
  id: 42,
  number: 3,
  mode: 'team',
  phaseKey: 'p3',
  items: [item(95, 0)],
  chatRooms: [{ chatRoomId: 89, groupId: 8, closed: false }]
};

export const DESIGN = Object.freeze({
  schemaVersion: 'ethicapp-design/v2',
  phases: [
    { key: 'p1', mode: 'individual', chat: false, items: [] },
    { key: 'p2', mode: 'team', chat: true, items: [] },
    { key: 'p3', mode: 'team', chat: true, items: [] }
  ]
});

export function clock(phaseId, phaseNumber, serverNow, extra = {}) {
  return {
    sessionId: SESSION_ID,
    timeMode: 'soft',
    finished: false,
    phaseId,
    phaseNumber,
    startedAt: '2026-12-29T10:00:00.000Z',
    endsAt: null,
    isLastPhase: false,
    serverNow,
    ...extra
  };
}

/**
 * The server's side of the activity, which tests change between calls:
 * `server.startPhase3()` moves it to the third phase.
 */
export function createServer() {
  const server = {
    users: [{ id: 1, name: 'Ana', role: 'A' }, { id: 2, name: 'Beto', role: 'A' }],
    descriptor: {
      status: 'in_progress',
      designId: 7,
      design: DESIGN,
      currentPhase: { id: 41, number: 2 },
      phases: [PHASE_1, PHASE_2]
    },
    phases: [{ id: 40, number: 1, chat: false }, { id: 41, number: 2, chat: true }],
    responses: [
      { phaseId: 40, phaseNumber: 1, responses: [response(80, 1, 2, 'Porque')] },
      { phaseId: 41, phaseNumber: 2, responses: [response(90, 1, 4), response(90, 2, 2)] }
    ],
    groups: {
      41: [{ id: 7, number: 1, participants: [1, 2], members: [{ id: 1, anon_mask: 'A' }, { id: 2, anon_mask: 'B' }] }],
      42: [{ id: 8, number: 1, participants: [1, 2], members: [{ id: 1, anon_mask: 'B' }, { id: 2, anon_mask: 'A' }] }]
    },
    messageCount: {
      41: [
        { chatRoomId: 88, phaseId: 41, groupId: 7, userId: 1, messageCount: 3 },
        { chatRoomId: 88, phaseId: 41, groupId: 7, userId: null, messageCount: 1 }
      ],
      42: []
    },
    pseudonyms: [{ userId: 1, number: 37 }, { userId: 2, number: 4 }],
    clock: clock(41, 2, '2026-12-29T10:05:00.000Z'),

    startPhase3() {
      server.descriptor = {
        ...server.descriptor,
        currentPhase: { id: 42, number: 3 },
        phases: [...server.descriptor.phases, PHASE_3]
      };
      server.phases = [...server.phases, { id: 42, number: 3, chat: true }];
      server.clock = clock(42, 3, '2026-12-29T10:10:00.000Z');
    },

    finish() {
      server.descriptor = { ...server.descriptor, status: 'finished' };
      server.clock = { ...server.clock, finished: true, serverNow: '2026-12-29T10:20:00.000Z' };
    }
  };
  return server;
}

/** An ApiError as the API client throws it for a refused call. */
export function refusal(status, body = null, kind = API_ERROR_KINDS.APPLICATION) {
  return new ApiError({ kind, status, code: body?.code ?? null, body });
}

/**
 * A fake API client over `server`. `handlers['POST /path']` (or 'GET ...',
 * 'PUT ...', 'PATCH ...')
 * answers a call in place of the server: a function of the body, whose
 * result is the answer and whose throw is the refusal. `calls` lists every
 * call as 'GET /path'.
 */
export function createFakeApiClient(server) {
  const calls = [];
  const handlers = {};

  const routes = [
    [/^\/sessions\/\d+\/users$/, () => ({ users: server.users })],
    [/^\/activities\/\d+\/descriptor$/, () => ({ descriptor: server.descriptor })],
    [/^\/activities\/\d+\/phases$/, () => ({ phases: server.phases })],
    [/^\/activities\/\d+\/responses$/, () => ({ phases: server.responses })],
    [/^\/activities\/\d+\/clock$/, () => server.clock],
    [/^\/phases\/(\d+)\/groups$/, (match) => ({ groups: server.groups[match[1]] ?? [] })],
    [/^\/phases\/(\d+)\/message_count$/, (match) => ({ messageCount: server.messageCount[match[1]] ?? [] })],
    [/^\/sessions\/\d+\/pseudonyms$/, () => ({ pseudonyms: server.pseudonyms })]
  ];

  async function request(method, url, body) {
    const key = `${method} ${url}`;
    calls.push(key);
    // Answers arrive later, as over the network.
    await Promise.resolve();

    if (handlers[key]) {
      return handlers[key](body);
    }
    if (method === 'GET') {
      for (const [pattern, answer] of routes) {
        const match = pattern.exec(url);
        if (match) {
          // A copy, as each answer is parsed anew.
          return structuredClone(answer(match));
        }
      }
    }
    throw refusal(404, { error: `No route for ${key}` });
  }

  return {
    calls,
    handlers,
    get: (url) => request('GET', url),
    post: (url, body) => request('POST', url, body),
    put: (url, body) => request('PUT', url, body),
    patch: (url, body) => request('PATCH', url, body)
  };
}

/** A store over a fake server, API client and socket, not started. */
export function setupStore({ server = createServer(), now = () => Date.parse('2026-12-29T10:05:00.000Z'), timers } = {}) {
  const client = createFakeApiClient(server);
  const socket = createFakeSocket();
  const logger = { warn: vi.fn(), error: vi.fn() };
  const realtime = createTeacherRealtime({ connect: () => socket, checkSession: async () => ({}), logger });
  const store = createActivityStore({
    sessionId: SESSION_ID,
    api: createActivityApi(client),
    realtime,
    now,
    logger,
    ...(timers ? { timers } : {})
  });
  const notices = [];
  store.onNotice((notice) => notices.push(notice));
  return { server, client, socket, realtime, store, notices, logger };
}
