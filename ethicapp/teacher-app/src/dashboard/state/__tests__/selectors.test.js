// The dashboard state's selectors (#1526) over a loaded activity.
import { describe, expect, it, vi } from 'vitest';
import { LOAD_STATUS } from '../activityStore.js';
import {
  selectActivityStatus,
  selectCurrentPhaseId,
  selectDesign,
  selectGroupMessageCount,
  selectIsFinished,
  selectLastPhaseDeadlineNotice,
  selectLastPhaseReached,
  selectPhaseData,
  selectPhaseGroups,
  selectPhaseRows,
  selectPseudonymNumbers,
  selectStartedPhases,
  selectStudentCount
} from '../selectors.js';
import { DESIGN, SESSION_ID, clock, response, setupStore } from './activityFixtures.js';

const translate = (key) => key;

async function loadedStore(options) {
  const setup = setupStore(options);
  setup.store.start();
  await vi.waitFor(() => expect(setup.store.getState().status).toBe(LOAD_STATUS.READY));
  return setup;
}

describe('selectors', () => {
  it('read the activity\'s status, phases and participants', async () => {
    const { store } = await loadedStore();
    const state = store.getState();

    expect(selectDesign(state)).toEqual(DESIGN);
    expect(selectActivityStatus(state)).toBe('in_progress');
    expect(selectIsFinished(state)).toBe(false);
    expect(selectCurrentPhaseId(state)).toBe(41);
    expect(selectLastPhaseReached(state)).toBe(false);
    expect(selectStudentCount(state)).toBe(2);
    expect(selectPseudonymNumbers(state).size).toBe(0);
  });

  it('give no current phase once the activity is finished', async () => {
    const { store, server, socket } = await loadedStore();
    server.finish();
    socket.serverEmit('onActivityFinished', { sessionId: SESSION_ID });
    await vi.waitFor(() => expect(selectIsFinished(store.getState())).toBe(true));

    expect(selectCurrentPhaseId(store.getState())).toBeNull();
    expect(selectActivityStatus(store.getState())).toBe('finished');
  });

  it('give a team phase\'s groups and a group\'s messages, every author\'s', async () => {
    const { store } = await loadedStore();
    const state = store.getState();

    expect(selectPhaseGroups(state, 41).map((group) => group.id)).toEqual([7]);
    expect(selectPhaseGroups(state, 40)).toBeNull();
    expect(selectGroupMessageCount(state, 41, 7)).toBe(4);
    expect(selectGroupMessageCount(state, 41, 8)).toBe(0);
    expect(selectPhaseRows(state, 99, translate)).toEqual([]);
  });

  it('keep the same phase data and list while their inputs stay the same', async () => {
    const { store, socket } = await loadedStore();
    const before = store.getState();
    const phases = selectStartedPhases(before, translate);
    const individual = selectPhaseData(before, 40, translate);

    socket.serverEmit('onPhaseClock', clock(41, 2, '2026-12-29T10:06:00.000Z'));
    expect(selectStartedPhases(store.getState(), translate)).toBe(phases);

    socket.serverEmit('onResponseSubmitted', { ...response(90, 2, 5), phaseId: 41 });
    const after = selectStartedPhases(store.getState(), translate);
    expect(after).not.toBe(phases);
    expect(after[0]).toBe(individual);
    expect(after[1]).not.toBe(phases[1]);
  });

  it('show a team phase only once its groups are read', async () => {
    const { store, client } = setupStore();
    let answerGroups;
    client.handlers['GET /phases/41/groups'] = () => new Promise((resolve) => {
      answerGroups = resolve;
    });
    store.start();
    await vi.waitFor(() => expect(answerGroups).toBeTypeOf('function'));

    expect(selectStartedPhases(store.getState(), translate).map((phase) => phase.descriptor.id)).toEqual([40]);
    answerGroups({ groups: [] });
    await vi.waitFor(() => expect(selectStartedPhases(store.getState(), translate)).toHaveLength(2));
  });

  it('give the last phase\'s deadline notice of a hard-mode activity', async () => {
    const { store, socket } = await loadedStore();
    const endsAt = '2026-12-29T10:30:00.000Z';
    socket.serverEmit('onPhaseClock', clock(41, 2, '2026-12-29T10:06:00.000Z', {
      timeMode: 'hard', isLastPhase: true, endsAt
    }));
    const beforeDeadline = Date.parse('2026-12-29T10:20:00.000Z');

    expect(selectLastPhaseDeadlineNotice(store.getState(), { localNowMs: beforeDeadline })).toBeNull();

    socket.serverEmit('onPhaseDeadlineReached', { sessionId: SESSION_ID, phaseId: 41, isLastPhase: true });
    const notice = selectLastPhaseDeadlineNotice(store.getState(), { localNowMs: beforeDeadline });
    expect(notice).toEqual({ key: `41|${endsAt}`, phaseId: 41, endsAt });
    expect(selectLastPhaseDeadlineNotice(store.getState(), {
      localNowMs: beforeDeadline, dismissedKey: notice.key
    })).toBeNull();
  });
});
