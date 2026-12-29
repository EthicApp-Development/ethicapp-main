import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEADLINE_DRAFT_SENDER_DEFAULTS,
  DRAFT_OUTCOMES,
  DRAFT_SEND_TRIGGERS,
  SEND_FAILED,
  createDeadlineDraftSender,
  createPhaseRestartRetirement,
  deadlineNoticeFor,
  nextOutcomeRecord,
  noticeFromRecords,
  outcomeRecordOfPhaseItems,
  previousPhaseId,
  restartedRunItemIds,
  storedOutcomeRecord
} from '../deadlineDraftSender.js';
import { HIDDEN_TIMER_SNAPSHOT } from '../phaseClockTracker.js';
import { createDraftOutcomeStore, draftNoteFor, unsentDrafts } from '../../../utils/phaseDrafts.js';
import { ANSWER_PROBLEMS } from '@ethicapp/shared/participant-items/semanticDifferentialAnswer.js';

const T0 = Date.parse('2026-11-11T15:00:00.000Z');
const SECOND = 1000;
const MINUTE = 60 * SECOND;
const LEAD = DEADLINE_DRAFT_SENDER_DEFAULTS.leadMs;

// A manual device clock with timers that fire when time advances. `sleep`
// moves the time without firing them, as a background tab does.
function createClock(start = T0) {
  let current = start;
  let nextId = 1;
  const pending = new Map();

  return {
    now: () => current,
    timers: {
      setTimeout(callback, delay) {
        const id = nextId++;
        pending.set(id, { at: current + delay, callback });
        return id;
      },
      clearTimeout(id) {
        pending.delete(id);
      }
    },
    pendingCount: () => pending.size,
    async advance(ms) {
      const target = current + ms;
      for (;;) {
        const due = [...pending.entries()]
          .filter(([, timer]) => timer.at <= target)
          .sort(([, a], [, b]) => a.at - b.at)[0];
        if (!due) break;
        const [id, timer] = due;
        pending.delete(id);
        current = timer.at;
        timer.callback();
        await flush();
      }
      current = target;
      await flush();
    },
    sleep(ms) {
      current += ms;
    }
  };
}

async function flush() {
  for (let i = 0; i < 20; i += 1) {
    await Promise.resolve();
  }
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

// A phase of full_state (#1377): two semantic differential item instances,
// the first with a required justification of at least two words.
function sdItem(itemInstanceId, order, definition) {
  return {
    itemInstanceId,
    itemType: 'semantic-differential',
    definitionSchema: 'semantic-differential/v1',
    order,
    definition: {
      q_text: 'Item',
      l_pole: 'L',
      r_pole: 'R',
      points: 5,
      just_required: false,
      justification_minimum_length_required: false,
      min_just_length: 0,
      ...definition
    }
  };
}

function phaseFixture(id, number, responses = []) {
  return {
    id,
    number,
    tasks: [
      sdItem(id * 10 + 1, 1, { just_required: true, justification_minimum_length_required: true, min_just_length: 2 }),
      sdItem(id * 10 + 2, 2)
    ],
    responses
  };
}

// The latest response the server stored for an item instance.
function storedResponse(itemInstanceId, body) {
  return { itemInstanceId, iteration: 1, body };
}

// The sender with the page's drafts and phases, a fake server and a manual
// clock. `respond` decides each submit's answer (resolves by default).
function createHarness({
  respond = () => Promise.resolve({ status: 'ok' }),
  phases,
  loadOutcomes,
  onReport = () => {},
  onReload = () => {},
  clock: sharedClock,
  page: sharedPage
} = {}) {
  const clock = sharedClock ?? createClock();
  const page = sharedPage ?? {
    phases: phases ?? [phaseFixture(31, 1), phaseFixture(32, 2)],
    drafts: {}
  };
  const submits = [];
  const reports = [];
  const reloads = [];

  const sender = createDeadlineDraftSender({
    collectUnsent: (phaseId) => unsentDrafts(page.phases.find((phase) => phase.id === phaseId), page.drafts[phaseId]),
    submit: (payload) => {
      submits.push({ ...payload, at: clock.now() });
      return respond(payload);
    },
    afterSent: (sent) => {
      reloads.push(sent);
      onReload(sent);
    },
    onOutcome: (report) => {
      reports.push(report);
      onReport(report);
    },
    ...(loadOutcomes ? { loadOutcomes } : {}),
    timers: clock.timers,
    now: clock.now
  });

  return {
    clock,
    page,
    sender,
    submits,
    reports,
    reloads,
    finalReports: () => reports.filter((report) => report.final)
  };
}

function hardSnapshot(clock, { phaseId = 31, untilDeadline = 2 * MINUTE, deadlineAt, ...rest } = {}) {
  const at = deadlineAt ?? clock.now() + untilDeadline;
  return {
    ...HIDDEN_TIMER_SNAPSHOT,
    state: 'running',
    timeMode: 'hard',
    phaseId,
    phaseNumber: phaseId - 30,
    isLastPhase: false,
    deadlineAt: at,
    remainingSeconds: Math.max(0, Math.ceil((at - clock.now()) / SECOND)),
    deadlineReached: at <= clock.now(),
    hardDeadline: true,
    ...rest
  };
}

const VALID = { value: 3, justification: 'Porque corresponde' };

test('sends a hard phase\'s unsent answers shortly before its deadline, to that phase', async () => {
  const { clock, page, sender, submits, reports, reloads } = createHarness();
  page.drafts[31] = { 311: VALID };

  sender.timerChanged(hardSnapshot(clock, { untilDeadline: 2 * MINUTE }));
  await clock.advance(2 * MINUTE - LEAD - 1);
  assert.equal(submits.length, 0);

  await clock.advance(1);
  // The request of POST /activities/:id/response (#1377): the item instance
  // and the response body, nothing else.
  assert.deepEqual(submits.map(({ phaseId, itemInstanceId, body }) => ({ phaseId, itemInstanceId, body })), [
    { phaseId: 31, itemInstanceId: 311, body: { value: 3, justification: 'Porque corresponde' } }
  ]);
  // `at` is the harness's own record of when it was sent.
  assert.deepEqual(Object.keys(submits[0]).sort(), ['at', 'body', 'itemInstanceId', 'phaseId']);
  assert.equal(submits[0].at, T0 + 2 * MINUTE - LEAD);
  assert.deepEqual(reloads, [{ phaseId: 31, itemInstanceIds: [311] }]);
  assert.equal(reports.at(-1).trigger, DRAFT_SEND_TRIGGERS.BEFORE_DEADLINE);
  assert.equal(reports.at(-1).final, false, 'nothing is said before 00:00');
  assert.deepEqual(reports.at(-1).outcomes, { 311: { status: DRAFT_OUTCOMES.SENT, reason: null } });
});

test('sends at 00:00 only what changed since, and reports the phase\'s outcome', async () => {
  const { clock, page, sender, submits, finalReports } = createHarness();
  page.drafts[31] = { 311: VALID };

  sender.timerChanged(hardSnapshot(clock, { untilDeadline: MINUTE }));
  await clock.advance(MINUTE - LEAD);
  assert.equal(submits.length, 1);

  // The page has not reloaded the stored answers yet; the student goes on.
  page.drafts[31] = { 311: VALID, 312: { value: 5 } };
  await clock.advance(LEAD);

  assert.deepEqual(submits.map(({ itemInstanceId }) => itemInstanceId), [311, 312]);
  assert.equal(finalReports().length, 1);
  assert.equal(finalReports()[0].trigger, DRAFT_SEND_TRIGGERS.DEADLINE);
  assert.deepEqual(finalReports()[0].outcomes, {
    311: { status: DRAFT_OUTCOMES.SENT, reason: null },
    312: { status: DRAFT_OUTCOMES.SENT, reason: null }
  });
});

test('after an advance at the deadline, sends to the previous phase', async () => {
  const { clock, page, sender, submits, finalReports } = createHarness();

  sender.timerChanged(hardSnapshot(clock, { untilDeadline: 30 * SECOND }));
  await clock.advance(30 * SECOND);
  assert.equal(submits.length, 0, 'nothing was typed yet');

  // Typed during the last second, after the 00:00 send.
  page.drafts[31] = { 311: VALID };
  sender.timerChanged(HIDDEN_TIMER_SNAPSHOT);
  await sender.phaseTransition({ sessionId: 7, phaseId: 32, phaseNumber: 2, reason: 'deadline' }, 31);

  assert.deepEqual(submits.map(({ phaseId, itemInstanceId }) => [phaseId, itemInstanceId]), [[31, 311]]);
  assert.equal(finalReports().at(-1).trigger, DRAFT_SEND_TRIGGERS.TRANSITION);
  assert.equal(finalReports().at(-1).phaseId, 31);
});

test('the 00:00 send and the transition send an answer once', async () => {
  const answer = deferred();
  const { clock, page, sender, submits } = createHarness({ respond: () => answer.promise });
  page.drafts[31] = { 311: VALID };

  // The page loaded with less than the lead left: both timers fire at once.
  sender.timerChanged(hardSnapshot(clock, { untilDeadline: 5 * SECOND }));
  await clock.advance(5 * SECOND);
  assert.equal(submits.length, 1, 'the 00:00 send skips the answer in flight');

  // The transition arrives while the send is in flight, then again (duplicate event).
  const transition = sender.phaseTransition({ phaseId: 32, phaseNumber: 2, reason: 'deadline' }, 31);
  answer.resolve({ status: 'ok' });
  await transition;
  await sender.phaseTransition({ phaseId: 32, phaseNumber: 2, reason: 'deadline' }, 31);
  await flush();

  assert.equal(submits.length, 1);
});

test('does not send again an answer sent with the same content, before the reload', async () => {
  const { clock, page, sender, submits } = createHarness();
  page.drafts[31] = { 311: VALID };

  sender.timerChanged(hardSnapshot(clock, { untilDeadline: 20 * SECOND }));
  await clock.advance(20 * SECOND);
  await sender.phaseTransition({ phaseId: 32, phaseNumber: 2, reason: 'deadline' }, 31);

  assert.equal(submits.length, 1);
});

test('does not send an answer the student already submitted', async () => {
  const { clock, page, sender, submits } = createHarness({
    phases: [phaseFixture(31, 1, [storedResponse(311, { value: 3, justification: 'Porque corresponde' })])]
  });
  // The draft equals the stored answer.
  page.drafts[31] = { 311: { ...VALID, justification: ' Porque corresponde ' } };

  sender.timerChanged(hardSnapshot(clock, { untilDeadline: 20 * SECOND }));
  await clock.advance(20 * SECOND);

  assert.equal(submits.length, 0);
});

test('the student\'s own submit holds the automatic one back, and counts as sent', async () => {
  const manual = deferred();
  const { clock, page, sender, submits, finalReports } = createHarness();
  page.drafts[31] = { 311: VALID };

  sender.timerChanged(hardSnapshot(clock, { untilDeadline: 20 * SECOND }));
  const own = sender.trackManual({ phaseId: 31, itemInstanceId: 311, body: VALID }, () => manual.promise);

  await clock.advance(20 * SECOND - LEAD);
  assert.equal(submits.length, 0, 'the task has a submit in flight');

  manual.resolve({ ok: true });
  assert.deepEqual(await own, { ok: true });
  await clock.advance(LEAD);

  assert.equal(submits.length, 0, 'the same content is not sent again');
  assert.deepEqual(finalReports().at(-1)?.outcomes ?? {}, {}, 'nothing was sent for the student');
});

test('never sends what the server would refuse, and says why it was kept', async () => {
  const { clock, page, sender, submits, finalReports } = createHarness();
  page.drafts[31] = {
    311: { value: 3, justification: 'corta' },
    312: { justification: 'Sin valor elegido' }
  };

  sender.timerChanged(hardSnapshot(clock, { untilDeadline: 20 * SECOND }));
  await clock.advance(20 * SECOND);

  assert.equal(submits.length, 0);
  assert.deepEqual(finalReports().at(-1).outcomes, {
    311: { status: DRAFT_OUTCOMES.KEPT, reason: ANSWER_PROBLEMS.JUSTIFICATION_TOO_SHORT },
    312: { status: DRAFT_OUTCOMES.KEPT, reason: ANSWER_PROBLEMS.MISSING_VALUE }
  });
});

test('a draft completed after the first trigger is sent by the next one', async () => {
  const { clock, page, sender, submits, finalReports } = createHarness();
  page.drafts[31] = { 311: { value: 3 } };

  sender.timerChanged(hardSnapshot(clock, { untilDeadline: 20 * SECOND }));
  await clock.advance(20 * SECOND - LEAD);
  assert.equal(submits.length, 0);

  page.drafts[31] = { 311: VALID };
  await clock.advance(LEAD);

  assert.equal(submits.length, 1);
  assert.deepEqual(finalReports().at(-1).outcomes, { 311: { status: DRAFT_OUTCOMES.SENT, reason: null } });
});

test('a failed send is kept only once time ran out, and only a later trigger tries it again', async () => {
  const refusal = Object.assign(new Error('Conflict'), { response: { status: 409, data: { code: 'PHASE_CHANGED' } } });
  let refuse = true;
  const { clock, page, sender, submits, reports, finalReports } = createHarness({
    respond: () => (refuse ? Promise.reject(refusal) : Promise.resolve({ status: 'ok' }))
  });
  page.drafts[31] = { 311: VALID };

  sender.timerChanged(hardSnapshot(clock, { untilDeadline: 20 * SECOND }));
  await clock.advance(20 * SECOND - LEAD);
  assert.equal(submits.length, 1);
  assert.deepEqual(reports.at(-1).outcomes, {}, 'before the deadline the student is still at work');

  refuse = false;
  await clock.advance(LEAD);
  assert.equal(submits.length, 2);
  assert.deepEqual(finalReports().at(-1).outcomes, { 311: { status: DRAFT_OUTCOMES.SENT, reason: null } });

  refuse = true;
  page.drafts[31] = { 311: { ...VALID, value: 4 } };
  await sender.phaseTransition({ phaseId: 32, phaseNumber: 2, reason: 'deadline' }, 31);
  await clock.advance(MINUTE);
  assert.equal(submits.length, 3, 'one try at the transition, no loop');
  assert.deepEqual(finalReports().at(-1).outcomes, { 311: { status: DRAFT_OUTCOMES.KEPT, reason: SEND_FAILED } });
});

test('sends nothing in soft mode or without a time mode', async () => {
  const { clock, page, sender, submits } = createHarness();
  page.drafts[31] = { 311: VALID };

  sender.timerChanged(hardSnapshot(clock, { timeMode: 'soft', hardDeadline: false, untilDeadline: 20 * SECOND }));
  await clock.advance(MINUTE);
  sender.timerChanged(hardSnapshot(clock, { timeMode: 'soft', hardDeadline: false, untilDeadline: 0, state: 'timeUp' }));
  await clock.advance(MINUTE);
  sender.timerChanged(HIDDEN_TIMER_SNAPSHOT);
  await sender.phaseTransition({ phaseId: 32, phaseNumber: 2, reason: 'teacher' }, 31);
  await clock.advance(MINUTE);

  assert.equal(submits.length, 0);
  assert.equal(clock.pendingCount(), 0);
});

test('a teacher\'s advance before the deadline cancels the sends', async () => {
  const { clock, page, sender, submits } = createHarness();
  page.drafts[31] = { 311: VALID };

  sender.timerChanged(hardSnapshot(clock, { untilDeadline: MINUTE }));
  await clock.advance(30 * SECOND);
  await sender.phaseTransition({ phaseId: 32, phaseNumber: 2, reason: 'teacher' }, 31);
  await clock.advance(MINUTE);

  assert.equal(submits.length, 0);
  assert.equal(clock.pendingCount(), 0);
});

test('a duplicate transition of the current phase leaves its deadline watched', async () => {
  const { clock, page, sender, submits } = createHarness();
  page.drafts[32] = { 321: VALID };

  sender.timerChanged(hardSnapshot(clock, { phaseId: 32, untilDeadline: MINUTE }));
  await sender.phaseTransition({ phaseId: 32, phaseNumber: 2, reason: 'teacher' }, 31);
  await clock.advance(MINUTE);

  assert.deepEqual(submits.map(({ phaseId }) => phaseId), [32]);
});

test('a page that sees the deadline only after it passed sends nothing for it', async () => {
  const { clock, page, sender, submits } = createHarness();
  page.drafts[31] = { 311: VALID };

  sender.timerChanged(hardSnapshot(clock, { untilDeadline: -5 * SECOND, state: 'timeUp', isLastPhase: true }));
  await clock.advance(MINUTE);

  assert.equal(submits.length, 0);
});

test('added time re-arms the sends for the new deadline', async () => {
  const { clock, page, sender, submits } = createHarness();
  page.drafts[31] = { 311: VALID };
  const firstDeadline = clock.now() + 20 * SECOND;

  sender.timerChanged(hardSnapshot(clock, { deadlineAt: firstDeadline }));
  await clock.advance(20 * SECOND - LEAD);
  assert.equal(submits.length, 1);

  // A clock read again moves the deadline by a few milliseconds: same deadline.
  sender.timerChanged(hardSnapshot(clock, { deadlineAt: firstDeadline + 40 }));
  // "+1 min".
  sender.timerChanged(hardSnapshot(clock, { deadlineAt: firstDeadline + MINUTE }));
  page.drafts[31] = { 311: { ...VALID, value: 1 } };
  await clock.advance(LEAD);
  assert.equal(submits.length, 1, 'the old 00:00 no longer applies');

  await clock.advance(MINUTE - LEAD - 1);
  assert.equal(submits.length, 1);
  await clock.advance(1);
  assert.equal(submits.length, 2, `${LEAD} ms before the new deadline`);
  assert.equal(submits[1].body.value, 1);
});

test('on the last phase, sends before and at 00:00 and reports, with no transition', async () => {
  const { clock, page, sender, submits, finalReports } = createHarness({ phases: [phaseFixture(31, 1)] });
  page.drafts[31] = { 311: { value: 2 } };

  sender.timerChanged(hardSnapshot(clock, { untilDeadline: 20 * SECOND, isLastPhase: true }));
  await clock.advance(20 * SECOND - LEAD);
  page.drafts[31] = { 311: VALID };
  await clock.advance(LEAD);
  sender.timerChanged(hardSnapshot(clock, { deadlineAt: T0 + 20 * SECOND, isLastPhase: true, state: 'timeUp' }));
  await clock.advance(MINUTE);

  assert.equal(submits.length, 1);
  assert.equal(finalReports().length, 1);
  assert.equal(finalReports()[0].trigger, DRAFT_SEND_TRIGGERS.DEADLINE);
});

test('a snapshot at 00:00 sends when a background tab held the timer back', async () => {
  const { clock, page, sender, submits } = createHarness();
  page.drafts[31] = { 311: VALID };

  sender.timerChanged(hardSnapshot(clock, { untilDeadline: 30 * SECOND }));
  clock.sleep(31 * SECOND);
  sender.timerChanged(hardSnapshot(clock, { deadlineAt: T0 + 30 * SECOND, state: 'advancing' }));
  await flush();

  assert.equal(submits.length, 1);
  await clock.advance(SECOND);
  assert.equal(submits.length, 1, 'the late timers find nothing left to send');
});

test('a transition at the deadline without a known previous phase sends nothing', async () => {
  const { page, sender, submits } = createHarness();
  page.drafts[31] = { 311: VALID };

  await sender.phaseTransition({ phaseId: 31, phaseNumber: 1, reason: 'deadline' }, null);

  assert.equal(submits.length, 0);
});

test('sends nothing once disposed', async () => {
  const { clock, page, sender, submits } = createHarness();
  page.drafts[31] = { 311: VALID };

  sender.timerChanged(hardSnapshot(clock, { untilDeadline: MINUTE }));
  sender.dispose();
  await clock.advance(2 * MINUTE);
  await sender.phaseTransition({ phaseId: 32, phaseNumber: 2, reason: 'deadline' }, 31);

  assert.equal(submits.length, 0);
});

test('finds the phase before an advance', () => {
  const phases = [{ id: 31, number: 1 }, { id: 33, number: 3 }, { id: 32, number: 2 }];
  assert.equal(previousPhaseId(phases, 3), 32);
  assert.equal(previousPhaseId(phases, 4), 33);
  assert.equal(previousPhaseId(phases, 1), null);
  assert.equal(previousPhaseId(phases, null), null);
  assert.equal(previousPhaseId(undefined, 2), null);
});

test('builds the notice from the outcomes', () => {
  assert.deepEqual(deadlineNoticeFor(31, 1, {
    1: { status: DRAFT_OUTCOMES.SENT },
    2: { status: DRAFT_OUTCOMES.SENT },
    3: { status: DRAFT_OUTCOMES.KEPT, reason: SEND_FAILED }
  }), { phaseId: 31, phaseNumber: 1, sent: 2, kept: 1 });
  assert.equal(deadlineNoticeFor(31, 1, {}), null);
  assert.equal(deadlineNoticeFor(31, 1, { 1: { status: DRAFT_OUTCOMES.SENDING } }), null);
});

// A Storage with the methods the stores use.
function createMemoryStorage() {
  const items = new Map();
  return {
    get length() {
      return items.size;
    },
    key: (index) => [...items.keys()][index] ?? null,
    getItem: (key) => (items.has(key) ? items.get(key) : null),
    setItem: (key, value) => {
      items.set(key, String(value));
    },
    removeItem: (key) => {
      items.delete(key);
    }
  };
}

// What useDeadlineDraftSender keeps of the sender's reports: a record per
// phase, in memory and on the device.
function createPageRecords(store, base = { userId: 5, sessionId: 7 }) {
  const records = {};
  const scope = (phaseId) => ({ ...base, phaseId });
  return {
    records,
    loadOutcomes: (phaseId) => records[phaseId]?.tasks ?? store.load(scope(phaseId))?.tasks ?? {},
    apply(report) {
      const previous = records[report.phaseId] ?? store.load(scope(report.phaseId));
      records[report.phaseId] = nextOutcomeRecord(previous, report);
      store.save(scope(report.phaseId), storedOutcomeRecord(records[report.phaseId]));
    },
    restore(phases) {
      phases.forEach((phase) => {
        const record = store.load(scope(phase.id));
        if (record) records[phase.id] = record;
      });
    }
  };
}

// The note a phase's tab shows under an item (SemanticDifferentialItemView).
function noteOnTab(page, records, phaseId, itemInstanceId, phaseOver) {
  const phase = page.phases.find((candidate) => candidate.id === phaseId);
  return draftNoteFor({
    outcome: records[phaseId]?.tasks?.[itemInstanceId],
    unsent: unsentDrafts(phase, page.drafts[phaseId]).find((draft) => draft.itemInstanceId === itemInstanceId),
    phaseOver
  });
}

function storeAnswer(page, phaseId, response) {
  page.phases = page.phases.map((phase) => (
    phase.id === phaseId ? { ...phase, responses: [...phase.responses, response] } : phase
  ));
}

test('after a send 10 s before the deadline and the advance, the previous phase\'s tab and the notice say it was sent, also after a reload', async () => {
  const storage = createMemoryStorage();
  const clock = createClock();
  const outcomeStore = createDraftOutcomeStore({ getStorage: () => storage, now: () => clock.now() });
  const page = { phases: [phaseFixture(31, 1), phaseFixture(32, 2)], drafts: { 31: { 311: VALID } } };
  const view = createPageRecords(outcomeStore);
  const { sender, submits } = createHarness({
    clock,
    page,
    loadOutcomes: view.loadOutcomes,
    onReport: (report) => view.apply(report),
    // The page reloads the activity: the answer is stored.
    onReload: () => storeAnswer(page, 31, storedResponse(311, { value: 3, justification: 'Porque corresponde' }))
  });

  // The page was reloaded 16 s before 00:00, with the draft restored.
  sender.timerChanged(hardSnapshot(clock, { untilDeadline: 16 * SECOND }));
  await clock.advance(6 * SECOND);
  assert.deepEqual(submits.map(({ phaseId, itemInstanceId }) => [phaseId, itemInstanceId]), [[31, 311]]);
  assert.equal(noticeFromRecords(view.records, page.phases), null, 'nothing is said before 00:00');

  await clock.advance(10 * SECOND);
  sender.timerChanged(HIDDEN_TIMER_SNAPSHOT);
  await sender.phaseTransition({ sessionId: 7, phaseId: 32, phaseNumber: 2, reason: 'deadline' }, 31);
  sender.timerChanged(hardSnapshot(clock, { phaseId: 32, untilDeadline: MINUTE }));

  assert.equal(submits.length, 1);
  const expectedNotice = { phaseId: 31, phaseNumber: 1, sent: 1, kept: 0 };
  assert.deepEqual(noticeFromRecords(view.records, page.phases), expectedNotice, 'on the phase 2 tab');

  // The student opens the phase 1 tab: the phase is over.
  assert.deepEqual(noteOnTab(page, view.records, 31, 311, true), { kind: 'sent', problem: null });
  assert.deepEqual(noticeFromRecords(view.records, page.phases), expectedNotice, 'on the phase 1 tab');

  // A reload, or the sender created again: the device has the outcome.
  sender.dispose();
  const reloaded = createPageRecords(outcomeStore);
  reloaded.restore(page.phases);
  const again = createHarness({
    clock,
    page,
    loadOutcomes: reloaded.loadOutcomes,
    onReport: (report) => reloaded.apply(report)
  });
  assert.deepEqual(noteOnTab(page, reloaded.records, 31, 311, true), { kind: 'sent', problem: null });
  assert.deepEqual(noticeFromRecords(reloaded.records, page.phases), expectedNotice);

  // A late duplicate of the transition reaches the new sender: the outcome stays.
  await again.sender.phaseTransition({ phaseId: 32, phaseNumber: 2, reason: 'deadline' }, 31);
  assert.equal(again.submits.length, 0);
  assert.deepEqual(noteOnTab(page, reloaded.records, 31, 311, true), { kind: 'sent', problem: null });
});

test('on the last phase, an incomplete draft is reported once time ran out, with its reason, until the student submits it', async () => {
  const storage = createMemoryStorage();
  const clock = createClock();
  const outcomeStore = createDraftOutcomeStore({ getStorage: () => storage, now: () => clock.now() });
  const page = { phases: [phaseFixture(31, 1)], drafts: { 31: { 311: { value: 3 } } } };
  const view = createPageRecords(outcomeStore);
  const { sender, submits } = createHarness({
    clock,
    page,
    loadOutcomes: view.loadOutcomes,
    onReport: (report) => view.apply(report)
  });

  sender.timerChanged(hardSnapshot(clock, { untilDeadline: 20 * SECOND, isLastPhase: true }));
  await clock.advance(20 * SECOND - LEAD);
  assert.equal(noteOnTab(page, view.records, 31, 311, false), null, 'still time to finish it');
  assert.equal(noticeFromRecords(view.records, page.phases), null);

  await clock.advance(LEAD);
  assert.equal(submits.length, 0);
  assert.deepEqual(noteOnTab(page, view.records, 31, 311, false), {
    kind: 'open',
    problem: ANSWER_PROBLEMS.MISSING_JUSTIFICATION
  });
  assert.deepEqual(noticeFromRecords(view.records, page.phases), { phaseId: 31, phaseNumber: 1, sent: 0, kept: 1 });

  // The student completes and submits it while the activity is open.
  page.drafts[31] = { 311: VALID };
  const result = await sender.trackManual({ phaseId: 31, itemInstanceId: 311, body: VALID }, () => {
    storeAnswer(page, 31, storedResponse(311, { value: 3, justification: 'Porque corresponde' }));
    return { ok: true };
  });

  assert.deepEqual(result, { ok: true });
  assert.equal(noteOnTab(page, view.records, 31, 311, false), null);
  assert.equal(noticeFromRecords(view.records, page.phases), null);
  assert.equal(outcomeStore.load({ userId: 5, sessionId: 7, phaseId: 31 }), null, 'nothing left on the device');
});

test('a closed notice stays closed until what it says changes', () => {
  const sent = { 1: { status: DRAFT_OUTCOMES.SENT, reason: null } };
  const first = nextOutcomeRecord(null, { outcomes: sent, final: true });
  assert.deepEqual(first, { tasks: sent, final: true, dismissed: false });

  const dismissed = { ...first, dismissed: true };
  assert.equal(nextOutcomeRecord(dismissed, { outcomes: sent, final: true }).dismissed, true);
  assert.equal(nextOutcomeRecord(dismissed, {
    outcomes: { ...sent, 2: { status: DRAFT_OUTCOMES.KEPT, reason: SEND_FAILED } },
    final: true
  }).dismissed, false);
  assert.equal(nextOutcomeRecord(first, { outcomes: sent, final: false }).final, true, 'once final, always final');
});

test('the notice is the latest phase whose time ran out, unless closed', () => {
  const phases = [{ id: 31, number: 1 }, { id: 32, number: 2 }];
  const sent = { 1: { status: DRAFT_OUTCOMES.SENT } };
  const kept = { 2: { status: DRAFT_OUTCOMES.KEPT, reason: SEND_FAILED } };

  assert.deepEqual(noticeFromRecords({
    31: { tasks: sent, final: true, dismissed: false },
    32: { tasks: kept, final: true, dismissed: false }
  }, phases), { phaseId: 32, phaseNumber: 2, sent: 0, kept: 1 });
  assert.deepEqual(noticeFromRecords({
    31: { tasks: sent, final: true, dismissed: false },
    32: { tasks: kept, final: true, dismissed: true }
  }, phases), { phaseId: 31, phaseNumber: 1, sent: 1, kept: 0 });
  assert.equal(noticeFromRecords({ 32: { tasks: sent, final: false, dismissed: false } }, phases), null);
  assert.equal(noticeFromRecords({}, phases), null);
});

// Restarts (epic #1414, #1422): the phase keeps its id, its item instances
// are new. Phase 31's old run has instances 311 and 312; the new run 351 and
// 352.
function restartedPhase31(responses = []) {
  return {
    id: 31,
    number: 1,
    tasks: [
      sdItem(351, 1, { just_required: true, justification_minimum_length_required: true, min_just_length: 2 }),
      sdItem(352, 2)
    ],
    responses
  };
}

// What the hook does on `onPhaseTransition` with reason "restart".
function restart(page, sender, phaseId = 31) {
  sender.phaseRestarted(phaseId, restartedRunItemIds(
    page.phases.find((phase) => phase.id === phaseId),
    page.drafts[phaseId]
  ));
  sender.phaseTransition({ sessionId: 7, phaseId, phaseNumber: phaseId - 30, reason: 'restart' }, null);
}

test('the old run\'s instances are the ones the page lists and the ones its drafts name', () => {
  assert.deepEqual(restartedRunItemIds(phaseFixture(31, 1), { 312: VALID, 399: VALID, bad: VALID }), [311, 312, 399]);
  assert.deepEqual(restartedRunItemIds(null, null), []);
});

test('a restart stops watching the old run\'s deadline; the new run\'s deadline sends only new instances', async () => {
  const { clock, page, sender, submits, finalReports } = createHarness();
  page.drafts[31] = { 311: VALID, 312: { value: 2 } };
  sender.timerChanged(hardSnapshot(clock, { untilDeadline: 2 * MINUTE }));

  await clock.advance(30 * SECOND);
  restart(page, sender);
  // The old run's deadline passes: nothing is sent.
  await clock.advance(2 * MINUTE);
  assert.equal(submits.length, 0);
  assert.equal(finalReports().length, 0);

  // The phase is reloaded with its new instances, and the participant
  // answers them; the old drafts are still on the page.
  page.phases[0] = restartedPhase31();
  page.drafts[31] = { ...page.drafts[31], 352: { value: 4 } };
  sender.phaseReloaded(31, [351, 352]);
  sender.timerChanged(hardSnapshot(clock, { untilDeadline: 5 * MINUTE }));
  await clock.advance(5 * MINUTE);

  assert.deepEqual(submits.map(({ phaseId, itemInstanceId }) => ({ phaseId, itemInstanceId })), [
    { phaseId: 31, itemInstanceId: 352 }
  ]);
});

test('a send already queued when the restart arrives never reaches the server', async () => {
  const { clock, page, sender, submits, reports, reloads } = createHarness();
  page.drafts[31] = { 311: VALID, 312: { value: 2 } };
  const deadlineAt = clock.now() + 2 * MINUTE;
  sender.timerChanged(hardSnapshot(clock, { deadlineAt }));

  // A background tab: the timers were held back, and the snapshot says
  // 00:00. The deadline trigger runs at once; its requests leave on the
  // next microtask, after the restart that arrives meanwhile.
  clock.sleep(2 * MINUTE);
  sender.timerChanged(hardSnapshot(clock, { deadlineAt, deadlineReached: true }));
  restart(page, sender);
  await flush();

  assert.equal(submits.length, 0);
  assert.equal(reloads.length, 0);
  assert.ok(reports.every((report) => report.final === false), 'nothing of the old run is reported as final');
});

test('a send of the old run that settles after the restart reports nothing', async () => {
  const pending = deferred();
  const { clock, page, sender, submits, reports, reloads } = createHarness({ respond: () => pending.promise });
  page.drafts[31] = { 312: { value: 2 } };

  sender.timerChanged(hardSnapshot(clock, { untilDeadline: LEAD + SECOND }));
  await clock.advance(SECOND);
  assert.equal(submits.length, 1);
  const reportsBefore = reports.length;

  restart(page, sender);
  pending.resolve({ status: 'ok' });
  await flush();

  assert.equal(reloads.length, 0, 'no reload for the old run');
  assert.equal(reports.length, reportsBefore, 'no outcome of the old run');
});

test('a stale clock of the old run, or a page not reloaded yet, sends no old instance', async () => {
  const { clock, page, sender, submits } = createHarness();
  page.drafts[31] = { 311: VALID, 312: { value: 2 } };
  restart(page, sender);

  // The page still lists the old instances, and a deadline comes due.
  sender.timerChanged(hardSnapshot(clock, { untilDeadline: LEAD + SECOND }));
  await clock.advance(LEAD + SECOND);
  assert.equal(submits.length, 0);
});

test('a reload after the restart never retires the instances it lists', async () => {
  const { clock, page, sender, submits } = createHarness();
  // A page that somehow already held the new run when the restart arrived.
  page.phases[0] = restartedPhase31();
  page.drafts[31] = { 352: { value: 4 } };
  restart(page, sender);
  sender.phaseReloaded(31, [351, 352]);

  sender.timerChanged(hardSnapshot(clock, { untilDeadline: LEAD + SECOND }));
  await clock.advance(SECOND);
  assert.deepEqual(submits.map(({ itemInstanceId }) => itemInstanceId), [352]);
});

test('the new run starts with no outcomes of the old one', async () => {
  const { clock, page, sender, submits, finalReports } = createHarness({
    phases: [phaseFixture(31, 1)]
  });
  page.drafts[31] = { 312: { value: 2 } };
  // The last phase of a hard-mode activity stays current after 00:00.
  sender.timerChanged(hardSnapshot(clock, { untilDeadline: 2 * MINUTE, isLastPhase: true }));
  await clock.advance(2 * MINUTE);
  assert.deepEqual(submits.map(({ itemInstanceId }) => itemInstanceId), [312]);

  restart(page, sender);
  page.phases[0] = restartedPhase31();
  page.drafts[31] = { 352: { value: 1 } };
  sender.phaseReloaded(31, [351, 352]);
  sender.timerChanged(hardSnapshot(clock, { untilDeadline: 3 * MINUTE, isLastPhase: true }));
  await clock.advance(3 * MINUTE);

  assert.deepEqual(submits.slice(1).map(({ itemInstanceId }) => itemInstanceId), [352]);
  assert.deepEqual(Object.keys(finalReports().at(-1).outcomes), ['352']);
});

// The page applies a restart only once the reload finds the phase still
// current (createPhaseRestartRetirement, wave 3 review L2).
test('a restart event that arrives after the deadline transition retires nothing, and the '
  + 'transition\'s send of the phase\'s drafts is reported', async () => {
  const pending = deferred();
  const { clock, page, sender, submits, reloads, finalReports } = createHarness({
    respond: () => pending.promise
  });
  const retirement = createPhaseRestartRetirement(sender);
  page.drafts[31] = { 312: { value: 2 } };
  sender.timerChanged(hardSnapshot(clock, { phaseId: 32, untilDeadline: 5 * MINUTE }));

  // Phase 32 started at 31's deadline; its transition sends 31's drafts.
  const transition = sender.phaseTransition({ sessionId: 7, phaseId: 32, phaseNumber: 2, reason: 'deadline' }, 31);
  await flush();
  assert.deepEqual(submits.map(({ itemInstanceId }) => itemInstanceId), [312]);

  // A late restart of phase 31: the page still holds its instances, and the
  // reload that follows finds phase 32 current, so it is never applied.
  retirement.restartAnnounced(31, restartedRunItemIds(page.phases[0], page.drafts[31]));
  sender.phaseTransition({ sessionId: 7, phaseId: 31, phaseNumber: 1, reason: 'restart' }, null);
  pending.resolve({ status: 'ok' });
  await transition;

  assert.equal(reloads.length, 1, 'the stored answers are reloaded');
  assert.deepEqual(finalReports().at(-1).outcomes, { 312: { status: DRAFT_OUTCOMES.SENT, reason: null } });
  assert.equal(clock.pendingCount() > 0, true, 'phase 32\'s deadline is still watched');
});

test('a restart is applied on the reload: the held instances are retired, the reloaded ones are not', async () => {
  const { clock, page, sender, submits } = createHarness();
  const retirement = createPhaseRestartRetirement(sender);
  page.drafts[31] = { 311: VALID, 312: { value: 2 } };
  sender.timerChanged(hardSnapshot(clock, { untilDeadline: 2 * MINUTE }));

  retirement.restartAnnounced(31, restartedRunItemIds(page.phases[0], page.drafts[31]));
  assert.equal(clock.pendingCount(), 0, 'the old run\'s deadline is no longer watched at once');

  page.phases[0] = restartedPhase31();
  page.drafts[31] = { ...page.drafts[31], 352: { value: 4 } };
  assert.equal(retirement.restartReloaded(31, [351, 352]), true);
  assert.equal(retirement.restartReloaded(31, [351, 352]), false, 'applied once');
  assert.equal(retirement.restartReloaded(32, []), false, 'no restart announced');

  sender.timerChanged(hardSnapshot(clock, { untilDeadline: LEAD + SECOND }));
  await clock.advance(LEAD + SECOND);
  assert.deepEqual(submits.map(({ itemInstanceId }) => itemInstanceId), [352]);
});

// A restart the page never saw (wave 3 review L3).
test('an outcome record keeps only the item instances the phase lists', () => {
  const record = {
    tasks: {
      311: { status: DRAFT_OUTCOMES.SENT, reason: null },
      351: { status: DRAFT_OUTCOMES.KEPT, reason: SEND_FAILED }
    },
    final: true,
    dismissed: false
  };

  assert.deepEqual(outcomeRecordOfPhaseItems(record, restartedPhase31()), {
    tasks: { 351: { status: DRAFT_OUTCOMES.KEPT, reason: SEND_FAILED } },
    final: true,
    dismissed: false
  });
  assert.equal(outcomeRecordOfPhaseItems({ ...record, tasks: { 311: record.tasks[311] } }, restartedPhase31()),
    null, 'dropped when none remains');
  assert.equal(outcomeRecordOfPhaseItems(record, phaseFixture(31, 1)) === null, false);
  const unchanged = { ...record, tasks: { 351: record.tasks[351] } };
  assert.equal(outcomeRecordOfPhaseItems(unchanged, restartedPhase31()), unchanged, 'the same record');
  assert.equal(outcomeRecordOfPhaseItems(record, { id: 31, tasks: [] }), record, 'a phase without items keeps it');
  assert.equal(outcomeRecordOfPhaseItems(null, restartedPhase31()), null);
  assert.equal(noticeFromRecords({ 31: outcomeRecordOfPhaseItems({ ...record, tasks: { 311: record.tasks[311] } },
    restartedPhase31()) }, [restartedPhase31()]), null, 'the old run\'s notice does not come back');
});
