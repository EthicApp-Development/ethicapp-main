// The activity store (#1526): its first load, each event of the session
// room, a reconnection, the next phase and failed actions, over a fake API
// client and the fake socket.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { API_ERROR_KINDS } from '../../../api/apiError.js';
import { ACTIVITY_NOTICES, LOAD_STATUS, NEXT_PHASE_OUTCOMES } from '../activityStore.js';
import { selectPhaseData, selectPseudonymNumbers, selectStartedPhases, selectStudentCount } from '../selectors.js';
import { SESSION_ID, clock, refusal, response, setupStore } from './activityFixtures.js';

const translate = (key) => (key === 'group_label' ? 'Grupo' : key);

async function startLoaded(options) {
  const setup = setupStore(options);
  setup.stop = setup.store.start();
  setup.socket.simulateConnect();
  await vi.waitFor(() => expect(setup.store.getState().status).toBe(LOAD_STATUS.READY));
  setup.client.calls.length = 0;
  return setup;
}

function rowsOf(store, phaseId) {
  return selectPhaseData(store.getState(), phaseId, translate)?.state ?? [];
}

function participantRows(store, phaseId) {
  return rowsOf(store, phaseId).filter((row) => !row.groupStatistics);
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('the first load', () => {
  it('reads the activity as ActivityStateService does, then each team phase\'s groups and counts', async () => {
    const { store, client, socket } = setupStore();
    store.start();
    expect(store.getState().status).toBe(LOAD_STATUS.LOADING);
    expect(socket.emitted).toEqual([['joinSession', SESSION_ID]]);

    await vi.waitFor(() => expect(store.getState().status).toBe(LOAD_STATUS.READY));

    expect(client.calls).toEqual([
      'GET /sessions/10/users',
      'GET /activities/10/descriptor',
      'GET /activities/10/phases',
      'GET /activities/10/responses',
      'GET /activities/10/clock',
      'GET /phases/41/groups',
      'GET /phases/41/message_count'
    ]);
    expect(store.getState().clock).toMatchObject({ phaseId: 41, offsetMs: 0 });
  });

  it('gives the rows the AngularJS dashboard shows for the same activity', async () => {
    const { store } = await startLoaded();
    const started = selectStartedPhases(store.getState(), translate);

    // dashboard-generic-model.node-test.mjs, "builds every started phase's
    // table from its items and responses".
    expect(started.map((phase) => phase.descriptor.id)).toEqual([40, 41]);
    const [individual, team] = started;
    expect(individual.items.map((phaseItem) => phaseItem.itemInstanceId)).toEqual([80]);
    expect(individual.state.map((row) => [row.userId, row.r1, row.commentR1])).toEqual([[1, 2, 'Porque'], [2, null, null]]);
    expect(team.items.map((phaseItem) => [phaseItem.number, phaseItem.itemType, phaseItem.available]))
      .toEqual([[1, 'semantic-differential', true], [2, 'rankable-list', false]]);
    expect(team.state.filter((row) => !row.groupStatistics)
      .map((row) => [row.userId, row.r1, 'r2' in row, row.totalChatCount, row.groupLetter]))
      .toEqual([[1, 4, false, 3, 'A'], [2, 2, false, 0, 'B']]);
    const summary = team.state.find((row) => row.groupStatistics);
    expect([summary.groupName, summary.totalChatCount, summary.averageR1]).toEqual(['Grupo 1', 4, '3.00']);
  });

  it('fails with the error, and loads again when the socket reconnects', async () => {
    const { store, client, socket, logger } = setupStore();
    client.handlers['GET /activities/10/descriptor'] = () => {
      throw refusal(500, { error: 'boom' });
    };
    store.start();
    socket.simulateConnect();
    await vi.waitFor(() => expect(store.getState().status).toBe(LOAD_STATUS.FAILED));
    expect(store.getState().error).toMatchObject({ status: 500 });
    expect(logger.error).toHaveBeenCalled();

    delete client.handlers['GET /activities/10/descriptor'];
    socket.simulateDisconnect();
    socket.simulateConnect();
    await vi.waitFor(() => expect(store.getState().status).toBe(LOAD_STATUS.READY));
    expect(selectStartedPhases(store.getState(), translate)).toHaveLength(2);
  });

  it('keeps a participant who joins while the activity is read', async () => {
    const { store, client, socket } = setupStore();
    const users = deferred();
    client.handlers['GET /sessions/10/users'] = () => users.promise;
    store.start();

    socket.serverEmit('onStudentJoined', { id: 3, name: 'Carla', role: 'A' });
    users.resolve({ users: [{ id: 1, name: 'Ana', role: 'A' }, { id: 2, name: 'Beto', role: 'A' }] });
    await vi.waitFor(() => expect(store.getState().status).toBe(LOAD_STATUS.READY));

    expect(store.getState().users.map((user) => user.id)).toEqual([1, 2, 3]);
  });

  it('does not log an expired session, which the expiry flow handles', async () => {
    const { store, client, logger } = setupStore();
    client.handlers['GET /sessions/10/users'] = () => {
      throw refusal(401, null, API_ERROR_KINDS.EXPIRED);
    };
    store.start();
    await vi.waitFor(() => expect(store.getState().status).toBe(LOAD_STATUS.FAILED));
    expect(logger.error).not.toHaveBeenCalled();
  });
});

describe('the session room\'s events', () => {
  it('adds a participant who joins and reads the team phase again', async () => {
    const { store, socket, client, server } = await startLoaded();
    server.users = [...server.users, { id: 3, name: 'Carla', role: 'A' }];
    server.groups[41][0].participants.push(3);

    socket.serverEmit('onStudentJoined', { id: 3, name: 'Carla', mail: 'c@x.cl' });
    socket.serverEmit('onStudentJoined', { id: 3, name: 'Carla' });

    expect(store.getState().users.map((user) => [user.id, user.role])).toEqual([[1, 'A'], [2, 'A'], [3, 'A']]);
    expect(selectStudentCount(store.getState())).toBe(3);
    await vi.waitFor(() => expect(participantRows(store, 41).find((row) => row.userId === 3)?.groupNumber).toBe(1));
    expect(client.calls.filter((call) => call === 'GET /phases/41/groups').length).toBeGreaterThanOrEqual(1);
  });

  it('reads the pseudonyms again for a participant who joins while names are hidden', async () => {
    const { store, socket, client, server } = await startLoaded();
    const release = store.followPseudonyms();
    await vi.waitFor(() => expect(selectPseudonymNumbers(store.getState()).get(1)).toBe(37));

    server.pseudonyms = [...server.pseudonyms, { userId: 3, number: 12 }];
    socket.serverEmit('onStudentJoined', { id: 3, name: 'Carla', role: 'A' });
    await vi.waitFor(() => expect(selectPseudonymNumbers(store.getState()).get(3)).toBe(12));

    release();
    client.calls.length = 0;
    socket.serverEmit('onStudentJoined', { id: 4, name: 'Dani', role: 'A' });
    await Promise.resolve();
    expect(client.calls).not.toContain('GET /sessions/10/pseudonyms');
  });

  it('merges a submitted response into its phase\'s rows', async () => {
    const { store, socket } = await startLoaded();
    const before = store.getState().responses;

    socket.serverEmit('onResponseSubmitted', { ...response(80, 2, 5, 'Sí'), phaseId: 40 });

    expect(participantRows(store, 40).map((row) => [row.userId, row.r1, row.commentR1]))
      .toEqual([[1, 2, 'Porque'], [2, 5, 'Sí']]);
    // The previous state is left as it was.
    expect(before[0].responses).toHaveLength(1);
  });

  it('ignores a response of another activity and an older iteration', async () => {
    const { store, socket } = await startLoaded();
    const responses = store.getState().responses;

    socket.serverEmit('onResponseSubmitted', { ...response(80, 2, 5), phaseId: 999 });
    socket.serverEmit('onResponseSubmitted', { ...response(80, 1, 1, null, 0), phaseId: 40 });

    expect(store.getState().responses).toBe(responses);
  });

  it('reads a team phase\'s chat counts once per interval while messages arrive, and once after', async () => {
    let nowMs = 0;
    vi.useFakeTimers();
    const { store, socket, client, server } = await startLoaded({ now: () => nowMs });

    server.messageCount[41] = [{ chatRoomId: 88, phaseId: 41, groupId: 7, userId: 2, messageCount: 5 }];
    socket.serverEmit('onChatMessage', { phaseId: 41, chatRoomId: 88, groupId: 7 });
    nowMs = 1000;
    socket.serverEmit('onChatMessage', { phaseId: 41, chatRoomId: 88, groupId: 7 });
    socket.serverEmit('onChatMessage', { phaseId: 41, chatRoomId: 88, groupId: 7 });
    socket.serverEmit('onChatMessage', { phaseId: 999 });
    await vi.advanceTimersByTimeAsync(0);
    expect(client.calls.filter((call) => call === 'GET /phases/41/message_count')).toHaveLength(1);
    expect(participantRows(store, 41).find((row) => row.userId === 2).totalChatCount).toBe(5);

    nowMs = 3000;
    await vi.advanceTimersByTimeAsync(2000);
    expect(client.calls.filter((call) => call === 'GET /phases/41/message_count')).toHaveLength(2);
  });

  it('reads the current phase\'s chat counts after a quiet interval', async () => {
    let nowMs = 0;
    vi.useFakeTimers();
    const { client } = await startLoaded({ now: () => nowMs });

    nowMs = 10000;
    await vi.advanceTimersByTimeAsync(10000);
    expect(client.calls).toEqual(['GET /phases/41/groups', 'GET /phases/41/message_count']);
  });

  it('keeps the newer phase clock', async () => {
    const { store, socket } = await startLoaded();

    socket.serverEmit('onPhaseClock', clock(41, 2, '2026-12-29T10:06:00.000Z', { endsAt: '2026-12-29T10:15:00.000Z' }));
    socket.serverEmit('onPhaseClock', clock(41, 2, '2026-12-29T10:05:30.000Z'));
    socket.serverEmit('onPhaseClock', { ...clock(41, 2, '2026-12-29T10:07:00.000Z'), sessionId: 99 });

    expect(store.getState().clock).toMatchObject({ endsAt: '2026-12-29T10:15:00.000Z', offsetMs: 60000 });
  });

  it('follows a phase started from another dashboard once, then notifies it', async () => {
    const { store, socket, client, server, notices } = await startLoaded();
    server.startPhase3();

    socket.serverEmit('onPhaseTransition', { sessionId: SESSION_ID, phaseId: 42, phaseNumber: 3, reason: 'deadline' });
    socket.serverEmit('onPhaseTransition', { sessionId: SESSION_ID, phaseId: 42, phaseNumber: 3, reason: 'deadline' });
    socket.serverEmit('onPhaseTransition', { sessionId: 99, phaseId: 7, phaseNumber: 1, reason: 'teacher' });
    await vi.waitFor(() => expect(notices).toHaveLength(1));

    expect(notices[0]).toEqual({
      type: ACTIVITY_NOTICES.PHASE_TRANSITION,
      sessionId: SESSION_ID,
      phaseId: 42,
      phaseNumber: 3,
      reason: 'deadline',
      own: false
    });
    expect(client.calls).toEqual([
      'GET /activities/10/phases',
      'GET /activities/10/descriptor',
      'GET /activities/10/responses',
      'GET /phases/42/groups',
      'GET /phases/42/message_count'
    ]);
    expect(selectStartedPhases(store.getState(), translate).map((phase) => phase.descriptor.id)).toEqual([40, 41, 42]);
    expect(participantRows(store, 42).map((row) => [row.userName, row.groupLetter])).toEqual([['Ana', 'B'], ['Beto', 'A']]);
  });

  it('reads a restarted phase\'s counts again and notifies the restart', async () => {
    const { socket, client, notices } = await startLoaded();

    socket.serverEmit('onPhaseTransition', { sessionId: SESSION_ID, phaseId: 41, phaseNumber: 2, reason: 'restart' });
    await vi.waitFor(() => expect(notices).toHaveLength(1));

    expect(notices[0]).toMatchObject({ phaseId: 41, reason: 'restart', own: false });
    expect(client.calls).toContain('GET /phases/41/message_count');
  });

  it('reads the activity again after a correction and notifies it', async () => {
    const { store, socket, server, notices } = await startLoaded();
    server.descriptor = {
      ...server.descriptor,
      phases: server.descriptor.phases.map((phase) => (phase.id === 40
        ? { ...phase, items: [{ ...phase.items[0], revision: 2 }] }
        : phase))
    };

    socket.serverEmit('onItemsCorrected', {
      sessionId: SESSION_ID, phaseId: 40, phaseNumber: 1, items: [{ itemInstanceId: 80, revision: 2 }]
    });
    await vi.waitFor(() => expect(notices).toHaveLength(1));

    expect(notices[0]).toEqual({
      type: ACTIVITY_NOTICES.ITEMS_CORRECTED,
      sessionId: SESSION_ID,
      phaseId: 40,
      phaseNumber: 1,
      items: [{ itemInstanceId: 80, revision: 2 }],
      instructionsCorrected: false
    });
    expect(selectPhaseData(store.getState(), 40, translate).items[0].revision).toBe(2);
  });

  it('keeps the last phase\'s reached deadline', async () => {
    const { store, socket, notices } = await startLoaded();

    socket.serverEmit('onPhaseDeadlineReached', { sessionId: SESSION_ID, phaseId: 41, isLastPhase: true });
    socket.serverEmit('onPhaseDeadlineReached', { sessionId: SESSION_ID, phaseId: 41, isLastPhase: false });

    expect(store.getState().deadlineReached).toEqual({ phaseId: 41, endsAt: null });
    expect(notices).toEqual([{ type: ACTIVITY_NOTICES.DEADLINE_REACHED, phaseId: 41, endsAt: null }]);
  });

  it('reads a finished activity again once', async () => {
    const { store, socket, client, server, notices } = await startLoaded();
    server.finish();

    socket.serverEmit('onActivityFinished', { sessionId: SESSION_ID, finishedAt: '2026-12-29T10:20:00.000Z' });
    await vi.waitFor(() => expect(notices).toHaveLength(1));
    socket.serverEmit('onActivityFinished', { sessionId: SESSION_ID, finishedAt: '2026-12-29T10:20:00.000Z' });
    await Promise.resolve();

    expect(notices[0]).toEqual({ type: ACTIVITY_NOTICES.RESYNCED, sessionId: SESSION_ID });
    expect(store.getState().descriptor.status).toBe('finished');
    expect(store.getState().clock.finished).toBe(true);
    expect(client.calls.filter((call) => call === 'GET /activities/10/descriptor')).toHaveLength(1);
  });

  it('passes on the AI service instantiations of this activity only', async () => {
    const { socket, notices } = await startLoaded();

    socket.serverEmit('onExternalServiceInstantiated', { serviceId: 'tutor', sessionId: SESSION_ID, phaseId: 41 });
    socket.serverEmit('onExternalServiceInstantiated', { serviceId: 'tutor', sessionId: 99, phaseId: 7 });

    expect(notices).toEqual([{
      type: ACTIVITY_NOTICES.SERVICE_INSTANTIATED, serviceId: 'tutor', sessionId: SESSION_ID, phaseId: 41
    }]);
  });

  it('stops following the room when stopped, and keeps the data', async () => {
    const { store, socket, stop } = await startLoaded();
    stop();

    socket.serverEmit('onStudentJoined', { id: 3, name: 'Carla', role: 'A' });

    expect(socket.emitted).toContainEqual(['leaveSession', SESSION_ID]);
    expect(store.getState().users).toHaveLength(2);
    expect(selectStartedPhases(store.getState(), translate)).toHaveLength(2);
  });
});

describe('a reconnection', () => {
  it('joins the room again, reads the activity again, notifies the move and follows new events', async () => {
    const { store, socket, client, server, notices } = await startLoaded();
    server.users = [...server.users, { id: 3, name: 'Carla', role: 'A' }];
    server.startPhase3();

    socket.simulateDisconnect();
    socket.simulateConnect();
    await vi.waitFor(() => expect(notices.map((notice) => notice.type))
      .toEqual([ACTIVITY_NOTICES.PHASE_TRANSITION, ACTIVITY_NOTICES.RESYNCED]));

    expect(socket.emitted.filter(([name]) => name === 'joinSession')).toHaveLength(2);
    expect(notices[0]).toMatchObject({ phaseId: 42, reason: null, own: false });
    expect(client.calls.slice(0, 4)).toEqual([
      'GET /sessions/10/users',
      'GET /activities/10/phases',
      'GET /activities/10/descriptor',
      'GET /activities/10/responses'
    ]);
    expect(client.calls).toEqual(expect.arrayContaining([
      'GET /phases/41/groups', 'GET /phases/42/groups', 'GET /activities/10/clock'
    ]));
    expect(store.getState().users).toHaveLength(3);
    expect(store.getState().clock.phaseId).toBe(42);

    socket.serverEmit('onResponseSubmitted', { ...response(95, 3, 4), phaseId: 42 });
    expect(participantRows(store, 42).find((row) => row.userId === 3).r1).toBe(4);
  });

  it('notifies no move when the activity stayed at its phase', async () => {
    const { socket, notices } = await startLoaded();

    socket.simulateDisconnect();
    socket.simulateConnect();
    await vi.waitFor(() => expect(notices).toHaveLength(1));

    expect(notices[0].type).toBe(ACTIVITY_NOTICES.RESYNCED);
  });
});

describe('startNextPhase', () => {
  it('starts the next phase with one call, reads the activity again and notifies its own start', async () => {
    const { store, socket, client, server, notices } = await startLoaded();
    const answer = deferred();
    const posted = [];
    client.handlers['POST /activities/10/phases/next'] = (body) => {
      posted.push(body);
      return answer.promise;
    };

    const result = store.startNextPhase();
    expect(store.getState().pending.nextPhase).toBe(true);
    // The server tells every dashboard, this one too, before answering.
    server.startPhase3();
    socket.serverEmit('onPhaseTransition', { sessionId: SESSION_ID, phaseId: 42, phaseNumber: 3, reason: 'teacher' });
    answer.resolve({ status: 'ok', phase: { id: 42, number: 3 } });

    expect(await result).toEqual({ outcome: NEXT_PHASE_OUTCOMES.STARTED, phaseId: 42, phaseNumber: 3 });
    expect(posted).toEqual([{ expectedPhaseNumber: 2 }]);
    expect(store.getState().pending.nextPhase).toBe(false);
    expect(selectStartedPhases(store.getState(), translate).map((phase) => phase.descriptor.id)).toEqual([40, 41, 42]);
    await vi.waitFor(() => expect(notices).toHaveLength(1));
    expect(notices[0]).toMatchObject({ type: ACTIVITY_NOTICES.PHASE_TRANSITION, phaseId: 42, own: true });
    // The held transition event read nothing more.
    await Promise.resolve();
    expect(client.calls.filter((call) => call === 'GET /activities/10/descriptor')).toHaveLength(1);
  });

  it('reads the activity again on PHASE_CHANGED and shows where it is', async () => {
    const { store, client, server, notices } = await startLoaded();
    client.handlers['POST /activities/10/phases/next'] = () => {
      server.startPhase3();
      throw refusal(409, { error: 'The activity is at another phase.', code: 'PHASE_CHANGED' });
    };

    const result = await store.startNextPhase();

    expect(result).toMatchObject({ outcome: NEXT_PHASE_OUTCOMES.MOVED, phaseId: 42, code: 'PHASE_CHANGED' });
    expect(store.getState().descriptor.currentPhase.id).toBe(42);
    expect(notices).toEqual([expect.objectContaining({ phaseId: 42, own: true, reason: null })]);
    expect(store.getState().pending.nextPhase).toBe(false);
  });

  it('reports a phase that needs a case analysis that is not ready', async () => {
    const { store, client } = await startLoaded();
    const body = { error: 'Missing case inputs.', code: 'MISSING_CASE_INPUTS', phaseNumber: 3 };
    client.handlers['POST /activities/10/phases/next'] = () => {
      throw refusal(422, body);
    };

    expect(await store.startNextPhase()).toMatchObject({
      outcome: NEXT_PHASE_OUTCOMES.MISSING_CASE_INPUTS, refusal: body
    });
  });

  it('reports a failed start and leaves the state as it was', async () => {
    const { store, client, notices, logger } = await startLoaded();
    const before = store.getState().descriptor;
    client.handlers['POST /activities/10/phases/next'] = () => {
      throw refusal(500, { error: 'Internal server error' });
    };

    const result = await store.startNextPhase();

    expect(result.outcome).toBe(NEXT_PHASE_OUTCOMES.FAILED);
    expect(result.error).toMatchObject({ status: 500 });
    expect(store.getState().descriptor).toBe(before);
    expect(store.getState().pending.nextPhase).toBe(false);
    expect(notices).toEqual([]);
    expect(logger.error).toHaveBeenCalled();
  });

  it('follows a transition held during a failed start', async () => {
    const { store, socket, client, server, notices } = await startLoaded();
    client.handlers['POST /activities/10/phases/next'] = async () => {
      server.startPhase3();
      socket.serverEmit('onPhaseTransition', { sessionId: SESSION_ID, phaseId: 42, phaseNumber: 3, reason: 'deadline' });
      await Promise.resolve();
      throw refusal(503, null, API_ERROR_KINDS.UNAVAILABLE);
    };

    expect((await store.startNextPhase()).outcome).toBe(NEXT_PHASE_OUTCOMES.FAILED);
    await vi.waitFor(() => expect(notices).toEqual([expect.objectContaining({ phaseId: 42, reason: 'deadline' })]));
  });
});

describe('finishActivity', () => {
  it('finishes the activity and reads it again once, holding its own finish event', async () => {
    const { store, socket, client, server, notices } = await startLoaded();
    client.handlers['POST /activities/10/finish'] = async () => {
      server.finish();
      socket.serverEmit('onActivityFinished', { sessionId: SESSION_ID, finishedAt: null });
      return { status: 'ok' };
    };

    expect(await store.finishActivity()).toEqual({ ok: true, data: { status: 'ok' } });

    expect(store.getState().descriptor.status).toBe('finished');
    expect(store.getState().pending.finish).toBe(false);
    expect(notices).toEqual([{ type: ACTIVITY_NOTICES.RESYNCED, sessionId: SESSION_ID }]);
    expect(client.calls.filter((call) => call === 'GET /activities/10/descriptor')).toHaveLength(1);
  });

  it('reports a failed finish and follows a finish from another dashboard that arrived meanwhile', async () => {
    const { store, socket, client, server, notices } = await startLoaded();
    client.handlers['POST /activities/10/finish'] = async () => {
      server.finish();
      socket.serverEmit('onActivityFinished', { sessionId: SESSION_ID, finishedAt: null });
      throw refusal(500, null);
    };

    const result = await store.finishActivity();

    expect(result).toMatchObject({ ok: false, error: { status: 500 } });
    await vi.waitFor(() => expect(store.getState().descriptor.status).toBe('finished'));
    expect(notices).toEqual([{ type: ACTIVITY_NOTICES.RESYNCED, sessionId: SESSION_ID }]);
  });
});

describe('followCorrection', () => {
  it('reads a correction this dashboard made at once and notifies it', async () => {
    const { store, client, server, notices } = await startLoaded();
    server.descriptor = {
      ...server.descriptor,
      phases: server.descriptor.phases.map((phase) => (phase.id === 41
        ? {
          ...phase,
          items: phase.items.map((entry) => (entry.itemInstanceId === 90 ? { ...entry, revision: 2 } : entry))
        }
        : phase))
    };

    await store.followCorrection({ phaseId: 41, phaseNumber: 2 });

    expect(client.calls).toEqual([
      'GET /activities/10/phases',
      'GET /activities/10/descriptor',
      'GET /activities/10/responses',
      'GET /phases/41/groups',
      'GET /phases/41/message_count'
    ]);
    expect(notices).toEqual([{
      type: ACTIVITY_NOTICES.ITEMS_CORRECTED,
      sessionId: SESSION_ID,
      phaseId: 41,
      phaseNumber: 2,
      items: [],
      instructionsCorrected: false
    }]);
    const { items } = selectPhaseData(store.getState(), 41, translate);
    const corrected = items.find((entry) => entry.itemInstanceId === 90);
    expect(corrected.revision).toBe(2);
  });

  it('reads a restart this dashboard made with the clock, and notifies the restart as its own', async () => {
    const { store, client, server, notices } = await startLoaded();
    // The restarted run has new instances and no responses yet.
    server.descriptor = {
      ...server.descriptor,
      phases: server.descriptor.phases.map((phase) => (phase.id === 41
        ? { ...phase, items: phase.items.map((entry) => ({ ...entry, itemInstanceId: entry.itemInstanceId + 100 })) }
        : phase))
    };
    server.responses = server.responses.map((entry) => (entry.phaseId === 41 ? { ...entry, responses: [] } : entry));
    server.clock = clock(41, 2, '2026-12-29T10:06:00.000Z', { startedAt: '2026-12-29T10:06:00.000Z' });

    await store.followCorrection({ restartedPhaseId: 41 });

    expect(client.calls).toEqual([
      'GET /activities/10/phases',
      'GET /activities/10/descriptor',
      'GET /activities/10/responses',
      'GET /phases/41/groups',
      'GET /phases/41/message_count',
      'GET /activities/10/clock'
    ]);
    expect(notices).toEqual([{
      type: ACTIVITY_NOTICES.PHASE_TRANSITION,
      sessionId: SESSION_ID,
      phaseId: 41,
      phaseNumber: 2,
      reason: 'restart',
      own: true
    }]);
    expect(store.getState().clock.startedAt).toBe('2026-12-29T10:06:00.000Z');
    const items = selectPhaseData(store.getState(), 41, translate).items;
    expect(items.map((phaseItem) => phaseItem.itemInstanceId)).toEqual([190, 191]);
    expect(participantRows(store, 41).map((row) => [row.userId, row.r1])).toEqual([[1, null], [2, null]]);
  });

  it('notifies a move, not a restart, when the activity moved on meanwhile', async () => {
    const { store, server, notices } = await startLoaded();
    server.startPhase3();

    await store.followCorrection({ restartedPhaseId: 41 });

    expect(notices).toEqual([expect.objectContaining({ phaseId: 42, reason: null, own: true })]);
  });
});

describe('refreshPhase', () => {
  it('reads a team phase\'s groups and counts once more when asked while reading', async () => {
    const { store, client } = await startLoaded();

    await Promise.all([store.refreshPhase(41), store.refreshPhase(41), store.refreshPhase(41)]);
    await store.refreshPhase(40);

    expect(client.calls).toEqual([
      'GET /phases/41/groups', 'GET /phases/41/message_count',
      'GET /phases/41/groups', 'GET /phases/41/message_count'
    ]);
  });

  it('keeps a team phase\'s groups when they cannot be read again', async () => {
    const { store, client } = await startLoaded();
    client.handlers['GET /phases/41/groups'] = () => {
      throw refusal(500, null);
    };

    await store.refreshPhase(41);

    expect(participantRows(store, 41).map((row) => row.groupNumber)).toEqual([1, 1]);
  });
});

