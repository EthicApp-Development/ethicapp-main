import assert from 'node:assert/strict';
import test from 'node:test';
import { createCatalogTranslator } from '../../i18n/translator.js';
import { COMPONENT_CATALOGS } from '../../i18n/componentCatalogs.js';
import { TIMER_STATES, formatRemaining, phaseTimerAnnouncement, remainingParts, spokenRemaining } from '../phaseTimerText.js';

const spanish = createCatalogTranslator(COMPONENT_CATALOGS, 'es_CL', 'en_US');
const english = createCatalogTranslator(COMPONENT_CATALOGS, 'en_US', 'en_US');

test('the timer states are the ones the student app counts with', () => {
  assert.deepEqual(Object.values(TIMER_STATES), ['hidden', 'running', 'lastMinute', 'advancing', 'timeUp']);
});

test('formatRemaining and remainingParts split the time left', () => {
  assert.equal(formatRemaining(20 * 60), '20:00');
  assert.equal(formatRemaining(3600 + 61), '1:01:01');
  assert.deepEqual(remainingParts(3600 + 61), { hours: 1, minutes: 1, seconds: 1 });
});

test('the timer reads its words from the shared catalogs, in both locales', () => {
  assert.equal(spokenRemaining(754, spanish), '12 minutos y 34 segundos');
  assert.equal(spokenRemaining(754, english), '12 minutes and 34 seconds');
  assert.equal(
    phaseTimerAnnouncement({ kind: 'newPhase', id: 1, remainingSeconds: 600 }, english),
    'A new phase started. Time left: 10 minutes.'
  );
});
