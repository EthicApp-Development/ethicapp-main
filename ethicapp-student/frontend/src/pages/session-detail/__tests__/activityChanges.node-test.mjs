import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ACTIVITY_NOTICE_KINDS,
  MAX_ACTIVITY_NOTICES,
  activityNoticesView,
  correctionNotices,
  createActivityChangeSync,
  isPhaseRestart,
  phaseOfState,
  restartNotice,
  withActivityNotices,
  withoutActivityNotice
} from '../activityChanges.js';
import { phaseItemViews } from '@ethicapp/shared/participant-items/itemRenderers.js';
import { phaseInstructions } from '@ethicapp/shared/participant-items/phaseInstructions.js';
import { savedResponsesByItemInstanceId } from '@ethicapp/shared/participant-items/phaseItems.js';
import { effectiveAnswer, savedAnswer } from '@ethicapp/shared/participant-items/semanticDifferentialAnswer.js';
import { createTranslator } from '../../../i18n/translator.js';
import { draftsOfPhaseItems, unsentDrafts } from '../../../utils/phaseDrafts.js';

const es = createTranslator('es_CL');
const en = createTranslator('en_US');

function sdItem(itemInstanceId, order, definition = {}) {
  return {
    itemInstanceId,
    itemKey: `item-${order}`,
    itemType: 'semantic-differential',
    definitionSchema: 'semantic-differential/v1',
    revision: 1,
    order,
    definition: {
      q_text: `Question ${order}`,
      l_pole: 'L',
      r_pole: 'R',
      points: 5,
      just_required: true,
      justification_minimum_length_required: false,
      min_just_length: 0,
      ...definition
    }
  };
}

function phase(id, number, tasks, extra = {}) {
  return { id, number, tasks, responses: [], instructions: `Instructions of phase ${number}`, ...extra };
}

// The activity page as the sync sees it: the state the server answers on a
// reload, the notices, the drafts and what the sync was asked to do.
function createPage({ currentPhaseId = 32, sessionId = 7 } = {}) {
  const page = {
    server: {
      descriptor: { currentPhaseId, currentPhaseNumber: currentPhaseId - 30 },
      phases: [
        phase(31, 1, [sdItem(311, 1)]),
        phase(32, 2, [sdItem(321, 1), sdItem(322, 2)])
      ]
    },
    state: null,
    notices: [],
    drafts: {},
    reloads: [],
    restarts: [],
    contentChanges: 0,
    errors: []
  };
  page.state = structuredClone(page.server);

  const reload = (kind) => {
    page.reloads.push(kind);
    page.state = structuredClone(page.server);
    return Promise.resolve(page.state);
  };

  page.sync = createActivityChangeSync({
    sessionId,
    reloadAfterTransition: () => reload('transition'),
    reloadAfterCorrection: () => reload('correction'),
    showNotices: (notices) => {
      page.notices = withActivityNotices(page.notices, notices);
    },
    clearNotices: () => {
      page.notices = [];
    },
    // What ActivityPage does with the reloaded phase.
    phaseRestartReloaded: (restart) => {
      page.restarts.push(restart);
      page.drafts[restart.phaseId] = draftsOfPhaseItems(restart.phase, page.drafts[restart.phaseId]);
    },
    contentChanged: () => {
      page.contentChanges += 1;
    },
    onError: (error) => page.errors.push(error)
  });
  return page;
}

// What a phase's form shows for each item: its question and the answer.
function formsOf(statePhase, drafts = {}) {
  const saved = savedResponsesByItemInstanceId(statePhase);
  return phaseItemViews(statePhase).map(({ item, itemInstanceId }) => ({
    itemInstanceId,
    question: item.definition.q_text,
    answer: effectiveAnswer(drafts[itemInstanceId], savedAnswer(saved[itemInstanceId]))
  }));
}

test('a correction of the current phase reloads with invalidate, shows the new text and a notice', async () => {
  const page = createPage();
  page.drafts[32] = { 321: { value: 4, justification: 'Mi borrador' } };
  page.server.phases[1].tasks[0] = { ...sdItem(321, 1, { q_text: 'Corrected question' }), revision: 2 };

  await page.sync.itemsCorrected({
    sessionId: 7,
    phaseId: 32,
    phaseNumber: 2,
    items: [{ itemInstanceId: 321, revision: 2 }],
    instructionsCorrected: false
  });

  assert.deepEqual(page.reloads, ['correction']);
  const forms = formsOf(phaseOfState(page.state, 32), page.drafts[32]);
  assert.equal(forms[0].question, 'Corrected question');
  // The draft keeps its text: the correction keeps the item instance.
  assert.deepEqual(forms[0].answer, { value: 4, justification: 'Mi borrador' });
  assert.deepEqual(unsentDrafts(phaseOfState(page.state, 32), page.drafts[32]).map(({ itemInstanceId }) => itemInstanceId), [321]);
  assert.deepEqual(page.notices.map(({ kind, phaseId, phaseNumber }) => ({ kind, phaseId, phaseNumber })), [
    { kind: ACTIVITY_NOTICE_KINDS.QUESTION_CORRECTED, phaseId: 32, phaseNumber: 2 }
  ]);
  assert.equal(page.contentChanges, 1);
});

test('corrected instructions show after the reload, with their own notice', async () => {
  const page = createPage();
  page.server.phases[1].instructions = 'Corrected instructions';

  await page.sync.itemsCorrected({ sessionId: 7, phaseId: 32, phaseNumber: 2, items: [], instructionsCorrected: true });

  assert.equal(phaseInstructions(phaseOfState(page.state, 32)).text, 'Corrected instructions');
  assert.deepEqual(page.notices.map(({ kind }) => kind), [ACTIVITY_NOTICE_KINDS.INSTRUCTIONS_CORRECTED]);
});

test('a correction of an earlier phase reloads, for its previous responses, without a notice', async () => {
  const page = createPage();
  page.server.phases[0].tasks[0] = { ...sdItem(311, 1, { q_text: 'Corrected earlier question' }), revision: 2 };

  await page.sync.itemsCorrected({
    sessionId: 7,
    phaseId: 31,
    phaseNumber: 1,
    items: [{ itemInstanceId: 311, revision: 2 }],
    instructionsCorrected: false
  });

  assert.deepEqual(page.reloads, ['correction']);
  assert.equal(formsOf(phaseOfState(page.state, 31))[0].question, 'Corrected earlier question');
  assert.equal(page.contentChanges, 1);
  assert.deepEqual(page.notices, []);
});

test('a correction with phaseId null, or of another session, is ignored', async () => {
  const page = createPage();

  await page.sync.itemsCorrected({ sessionId: 7, phaseId: null, phaseNumber: null, items: [], instructionsCorrected: false });
  await page.sync.itemsCorrected({ sessionId: 7, phaseId: null, phaseNumber: 3, items: [], instructionsCorrected: true });
  await page.sync.itemsCorrected({ sessionId: 8, phaseId: 32, phaseNumber: 2, items: [{ itemInstanceId: 321, revision: 2 }] });
  await page.sync.itemsCorrected(undefined);

  assert.deepEqual(page.reloads, []);
  assert.deepEqual(page.notices, []);
  assert.equal(page.contentChanges, 0);
});

test('a restart reloads, shows the restart notice, empties the forms and drops the old drafts', async () => {
  const page = createPage();
  page.state.phases[1].responses = [{ itemInstanceId: 321, iteration: 1, body: { value: 2, justification: 'Antes' } }];
  page.drafts = {
    31: { 311: { justification: 'Borrador de otra fase' } },
    32: { 321: { value: 5 }, 322: { justification: 'Texto a medias' } }
  };
  page.notices = withActivityNotices([], correctionNotices({ phaseId: 32, phaseNumber: 2, items: [{ itemInstanceId: 321 }] }));
  // The restarted phase has new item instances, with no responses.
  page.server.phases[1] = phase(32, 2, [sdItem(331, 1), sdItem(332, 2)]);

  await page.sync.phaseTransition({ sessionId: 7, phaseId: 32, phaseNumber: 2, reason: 'restart' });

  assert.deepEqual(page.reloads, ['transition']);
  assert.deepEqual(page.notices.map(({ kind, phaseNumber }) => ({ kind, phaseNumber })), [
    { kind: ACTIVITY_NOTICE_KINDS.PHASE_RESTARTED, phaseNumber: 2 }
  ]);
  assert.equal(page.restarts.length, 1);
  assert.equal(page.restarts[0].phaseId, 32);
  assert.deepEqual(page.restarts[0].phase.tasks.map(({ itemInstanceId }) => itemInstanceId), [331, 332]);
  assert.deepEqual(page.drafts[32], {});
  assert.deepEqual(page.drafts[31], { 311: { justification: 'Borrador de otra fase' } });
  assert.deepEqual(formsOf(phaseOfState(page.state, 32), page.drafts[32]).map(({ itemInstanceId, answer }) => ({ itemInstanceId, answer })), [
    { itemInstanceId: 331, answer: { value: null, justification: '' } },
    { itemInstanceId: 332, answer: { value: null, justification: '' } }
  ]);
});

test('another transition reloads and clears the notices, with no restart', async () => {
  const page = createPage();
  page.notices = withActivityNotices([], [restartNotice({ phaseId: 32, phaseNumber: 2 })]);

  await page.sync.phaseTransition({ sessionId: 7, phaseId: 33, phaseNumber: 3, reason: 'teacher' });

  assert.deepEqual(page.reloads, ['transition']);
  assert.deepEqual(page.notices, []);
  assert.deepEqual(page.restarts, []);

  await page.sync.phaseTransition({ sessionId: 8, phaseId: 32, phaseNumber: 2, reason: 'restart' });
  assert.deepEqual(page.reloads, ['transition'], 'another session is ignored');
});

test('a late restart of a phase that is no longer current shows nothing and keeps the drafts', async () => {
  // The restart of phase 32 reaches the page after the start of phase 33.
  const page = createPage({ currentPhaseId: 33 });
  page.server.phases.push(phase(33, 3, [sdItem(341, 1)]));
  page.state = structuredClone(page.server);
  page.drafts = { 32: { 321: { value: 5 } }, 33: { 341: { justification: 'Respuesta en curso' } } };
  page.notices = withActivityNotices([], correctionNotices({ phaseId: 33, phaseNumber: 3, items: [{ itemInstanceId: 341 }] }));

  await page.sync.phaseTransition({ sessionId: 7, phaseId: 32, phaseNumber: 2, reason: 'restart' });

  assert.deepEqual(page.reloads, ['transition'], 'the reloaded state is kept');
  assert.deepEqual(page.restarts, []);
  assert.deepEqual(page.notices.map(({ kind, phaseId }) => ({ kind, phaseId })), [
    { kind: ACTIVITY_NOTICE_KINDS.QUESTION_CORRECTED, phaseId: 33 }
  ]);
  assert.deepEqual(page.drafts, { 32: { 321: { value: 5 } }, 33: { 341: { justification: 'Respuesta en curso' } } });
});

test('a correction of a phase that the reloaded state no longer has as current shows no notice', async () => {
  const page = createPage({ currentPhaseId: 33 });

  await page.sync.itemsCorrected({ sessionId: 7, phaseId: 32, phaseNumber: 2, items: [{ itemInstanceId: 321, revision: 2 }] });

  assert.deepEqual(page.reloads, ['correction']);
  assert.deepEqual(page.notices, []);
});

test('a restart or correction whose reload a later transition overtook shows nothing', async () => {
  const release = [];
  const notices = [];
  const restarts = [];
  const state = { descriptor: { currentPhaseId: 32 }, phases: [phase(32, 2, [sdItem(331, 1)])] };
  const sync = createActivityChangeSync({
    sessionId: 7,
    reloadAfterTransition: () => new Promise((resolve) => release.push(() => resolve(state))),
    reloadAfterCorrection: () => new Promise((resolve) => release.push(() => resolve(state))),
    showNotices: (added) => notices.push(...added),
    clearNotices: () => {},
    phaseRestartReloaded: (restart) => restarts.push(restart)
  });

  const restarted = sync.phaseTransition({ sessionId: 7, phaseId: 32, phaseNumber: 2, reason: 'restart' });
  const corrected = sync.itemsCorrected({ sessionId: 7, phaseId: 32, phaseNumber: 2, items: [{ itemInstanceId: 331 }] });
  const advanced = sync.phaseTransition({ sessionId: 7, phaseId: 33, phaseNumber: 3, reason: 'teacher' });
  await Promise.resolve();
  release.forEach((resolve) => resolve());
  await Promise.all([restarted, corrected, advanced]);

  assert.deepEqual(notices, []);
  assert.deepEqual(restarts, []);
});

test('a failed reload after a restart reports the error and drops nothing', async () => {
  const failure = new Error('network');
  const restarts = [];
  const errors = [];
  const sync = createActivityChangeSync({
    sessionId: 7,
    reloadAfterTransition: () => Promise.reject(failure),
    reloadAfterCorrection: () => Promise.reject(failure),
    showNotices: () => {},
    clearNotices: () => {},
    phaseRestartReloaded: (restart) => restarts.push(restart),
    onError: (error) => errors.push(error)
  });

  await sync.phaseTransition({ sessionId: 7, phaseId: 32, phaseNumber: 2, reason: 'restart' });
  await sync.itemsCorrected({ sessionId: 7, phaseId: 32, phaseNumber: 2, items: [{ itemInstanceId: 321 }] });

  assert.deepEqual(restarts, []);
  assert.deepEqual(errors, [failure, failure]);
});

test('correction notices: one question, several, the instructions, or nothing', () => {
  const kinds = (payload) => correctionNotices(payload).map(({ kind, count }) => (count ? `${kind}:${count}` : kind));

  assert.deepEqual(kinds({ phaseId: 32, items: [{ itemInstanceId: 321, revision: 2 }] }), ['questionCorrected']);
  assert.deepEqual(kinds({ phaseId: 32, items: [{ itemInstanceId: 321 }, { itemInstanceId: 322 }, { itemInstanceId: 322 }] }), ['questionsCorrected:2']);
  assert.deepEqual(kinds({ phaseId: 32, items: [], instructionsCorrected: true }), ['instructionsCorrected']);
  assert.deepEqual(kinds({ phaseId: 32, items: [], instructionsCorrected: false }), []);
  assert.equal(isPhaseRestart({ reason: 'restart' }), true);
  assert.equal(isPhaseRestart({ reason: 'teacher' }), false);
});

test('notices of the same kind and phase replace each other; the newest are kept; one is dismissed', () => {
  let notices = withActivityNotices([], correctionNotices({ phaseId: 32, phaseNumber: 2, items: [{ itemInstanceId: 321 }] }));
  const first = notices[0].id;
  notices = withActivityNotices(notices, correctionNotices({ phaseId: 32, phaseNumber: 2, items: [{ itemInstanceId: 322 }] }));
  assert.equal(notices.length, 1);
  assert.ok(notices[0].id > first, 'a new id, so it is said again');

  notices = withActivityNotices(notices, correctionNotices({ phaseId: 32, phaseNumber: 2, items: [], instructionsCorrected: true }));
  notices = withActivityNotices(notices, [restartNotice({ phaseId: 32, phaseNumber: 2 })]);
  notices = withActivityNotices(notices, correctionNotices({ phaseId: 32, phaseNumber: 2, items: [{ itemInstanceId: 1 }, { itemInstanceId: 2 }] }));
  assert.equal(notices.length, MAX_ACTIVITY_NOTICES);
  assert.deepEqual(notices.map(({ kind }) => kind), ['instructionsCorrected', 'phaseRestarted', 'questionsCorrected']);

  const dismissed = withoutActivityNotice(notices, notices[1].id);
  assert.deepEqual(dismissed.map(({ kind }) => kind), ['instructionsCorrected', 'questionsCorrected']);
  assert.equal(withoutActivityNotice(notices, 999), notices);
  assert.equal(withActivityNotices(notices, []), notices);
});

test('the notices render in a role="status" region, dismissible, in es_CL and en_US', () => {
  const notices = [
    ...correctionNotices({ phaseId: 32, phaseNumber: 2, items: [{ itemInstanceId: 321 }], instructionsCorrected: true }),
    ...correctionNotices({ phaseId: 31, phaseNumber: 1, items: [{ itemInstanceId: 311 }, { itemInstanceId: 312 }] })
  ].reduce((list, entry) => withActivityNotices(list, [entry]), []);
  const withRestart = withActivityNotices([], [restartNotice({ phaseId: 32, phaseNumber: 2, reason: 'restart' })]);

  const spanish = activityNoticesView(notices, es);
  assert.equal(spanish.role, 'status');
  assert.deepEqual(spanish.notices.map(({ text }) => text), [
    'Se editó una pregunta de la fase 2.',
    'Se editaron las instrucciones de la fase 2.',
    'Se editaron 2 preguntas de la fase 1.'
  ]);
  assert.ok(spanish.notices.every(({ dismissLabel }) => dismissLabel === 'Cerrar aviso'));
  assert.deepEqual(activityNoticesView(withRestart, es).notices.map(({ text, tone }) => ({ text, tone })), [
    { text: 'La fase 2 comienza de nuevo. Responde sus preguntas desde el principio.', tone: 'warning' }
  ]);

  const english = activityNoticesView(notices, en);
  assert.equal(english.role, 'status');
  assert.deepEqual(english.notices.map(({ text }) => text), [
    'A question in phase 2 was edited.',
    'The instructions of phase 2 were edited.',
    '2 questions in phase 1 were edited.'
  ]);
  assert.ok(english.notices.every(({ dismissLabel, tone }) => dismissLabel === 'Dismiss notice' && tone === 'info'));
  assert.deepEqual(activityNoticesView(withRestart, en).notices.map(({ text }) => text), [
    'Phase 2 starts again. Answer its questions from the beginning.'
  ]);

  // The region stays even with nothing to say.
  assert.deepEqual(activityNoticesView([], en), { role: 'status', notices: [] });
});

test('every notice text has an entry in both catalogs', () => {
  Object.values(ACTIVITY_NOTICE_KINDS).forEach((kind) => {
    const view = (t) => activityNoticesView([{ id: 1, kind, phaseId: 32, phaseNumber: 2, count: 2 }], t).notices[0].text;
    assert.doesNotMatch(view(es), /activityChanges\./);
    assert.doesNotMatch(view(en), /activityChanges\./);
    assert.doesNotMatch(view(es), /\{\{/);
    assert.doesNotMatch(view(en), /\{\{/);
  });
});
