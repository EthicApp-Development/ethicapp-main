// The item panels' results over the store's state (#1532): the shared
// statistics module over the responses the store holds, agreeing with the
// table's rows, and the same results while nothing changed.
import { describe, expect, it } from 'vitest';
import { response, setupStore } from '../../state/__tests__/activityFixtures.js';
import { LOAD_STATUS } from '../../state/activityStore.js';
import { selectPhaseData } from '../../state/selectors.js';
import { selectPhaseItemResults } from '../itemResults.js';
import { itemsServer } from './itemViewsTestSupport.jsx';

const translate = (key) => key;

async function readyStore(server = itemsServer()) {
  const setup = setupStore({ server });
  setup.store.start();
  await expect.poll(() => setup.store.getState().status).toBe(LOAD_STATUS.READY);
  await expect.poll(() => selectPhaseData(setup.store.getState(), 41, translate)).not.toBeNull();
  return setup;
}

function results(store, phaseId) {
  const state = store.getState();
  return selectPhaseItemResults(state, phaseId, selectPhaseData(state, phaseId, translate));
}

describe('selectPhaseItemResults', () => {
  it('gives each item of the phase, in order, with its statistics and how many answered', async () => {
    const { store } = await readyStore();
    const [first, second] = results(store, 40);

    expect(first.item.number).toBe(1);
    expect(first.statistics.distribution.map((point) => point.participantIds)).toEqual([[], [1, 2], [], [3], []]);
    expect(first.statistics.justifiedCount).toBe(1);
    expect(first.answered).toBe(3);
    expect(first.participants).toBe(4);
    expect(first.statistics.groups).toEqual([]);
    expect(second.answered).toBe(1);
  });

  it('groups a team phase\'s members as the table does, with the table\'s figures', async () => {
    const { store } = await readyStore();
    const state = store.getState();
    const [sd, rankable] = results(store, 41);
    const groupRows = selectPhaseData(state, 41, translate).state.filter((row) => row.groupStatistics);

    expect(sd.statistics.groups.map(({ groupId, groupNumber, participantIds, figures }) => ({
      groupId, groupNumber, participantIds, figures
    }))).toEqual([
      { groupId: 7, groupNumber: 1, participantIds: [1, 2], figures: { average: '3.00', cv: '0.33' } },
      { groupId: 9, groupNumber: 2, participantIds: [3, 4], figures: { average: '3.00', cv: '0.67' } }
    ]);
    expect(groupRows.map((row) => ({ average: row.averageR1, cv: row.cvR1 })))
      .toEqual(sd.statistics.groups.map((group) => group.figures));
    expect(rankable.statistics).toEqual({ count: 1, participants: 4 });
  });

  it('gives the same results while nothing changed, and new ones once a response arrives', async () => {
    const { store, socket } = await readyStore();
    const before = results(store, 40);

    expect(results(store, 40)).toBe(before);

    socket.serverEmit('onResponseSubmitted', { ...response(81, 2, 1), phaseId: 40 });

    await expect.poll(() => results(store, 40)).not.toBe(before);
    const after = results(store, 40);
    expect(after[1].answered).toBe(2);
    expect(after[1].statistics.distribution[0].participantIds).toEqual([2]);
  });

  it('reads a value given as text, as the table does, and leaves out a value off the scale', async () => {
    const server = itemsServer();
    server.responses[0].responses = [
      { ...response(80, 1, null), body: { value: '3' } },
      response(80, 2, 9),
      { ...response(80, 3, null), body: { value: 2, justification: '   ' } }
    ];
    const { store } = await readyStore(server);
    const [first] = results(store, 40);

    expect(first.statistics.distribution.map((point) => point.count)).toEqual([0, 1, 1, 0, 0]);
    expect(first.answered).toBe(2);
    expect(first.statistics.justifiedCount).toBe(0);
  });

  it('gives nothing for a phase without data', async () => {
    const { store } = await readyStore();
    expect(selectPhaseItemResults(store.getState(), 99, null)).toEqual([]);
  });
});
