import assert from 'node:assert/strict';
import test from 'node:test';
import { createCatalogTranslator } from '../translator.js';

const translations = {
  en_US: { session: { title: 'Session {{ name }}', count: '{{count}} of {{total}}' } },
  es_CL: { session: { title: 'Sesión {{ name }}' } }
};

test('looks a dotted key up in the locale catalog and fills placeholders', () => {
  const t = createCatalogTranslator(translations, 'es_CL', 'en_US');
  assert.equal(t('session.title', { name: 'A' }), 'Sesión A');
});

test('keeps a placeholder without a value, and stringifies the others', () => {
  const t = createCatalogTranslator(translations, 'en_US', 'en_US');
  assert.equal(t('session.count', { count: 0, total: null }), '0 of {{total}}');
  assert.equal(t('session.title'), 'Session {{ name }}');
});

test('returns the key when the catalog has no text for it', () => {
  const t = createCatalogTranslator(translations, 'es_CL', 'en_US');
  assert.equal(t('session.count'), 'session.count');
  assert.equal(t('session.title.deeper'), 'session.title.deeper');
  assert.equal(t('missing'), 'missing');
});

test('falls back to the default locale catalog, then to keys', () => {
  assert.equal(createCatalogTranslator(translations, 'fr_FR', 'en_US')('session.title', { name: 'B' }), 'Session B');
  assert.equal(createCatalogTranslator({}, 'es_CL', 'en_US')('session.title'), 'session.title');
});
