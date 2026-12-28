import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_LOCALE, detectBrowserLocale, resolveSupportedLocale } from '../locales.js';

test('Spanish in any region is es_CL', () => {
  for (const candidate of ['es', 'ES', 'es_CL', 'es-CL', 'es-AR', 'es_419', ' es-es ']) {
    assert.equal(resolveSupportedLocale(candidate), 'es_CL', candidate);
  }
});

test('every other language is en_US', () => {
  for (const candidate of ['en', 'en_US', 'en-GB', 'fr', 'pt-BR', 'et', 'eu', 'esperanto', 'x']) {
    assert.equal(resolveSupportedLocale(candidate), 'en_US', candidate);
  }
});

test('an empty value resolves to nothing', () => {
  for (const candidate of [undefined, null, '', '   ']) {
    assert.equal(resolveSupportedLocale(candidate), null);
  }
});

test('the browser\'s first listed language decides', () => {
  assert.equal(detectBrowserLocale({ languages: ['es-MX', 'en-US'], language: 'en-US' }), 'es_CL');
  assert.equal(detectBrowserLocale({ languages: ['de-DE', 'es-CL'], language: 'de-DE' }), 'en_US');
  assert.equal(detectBrowserLocale({ languages: ['', 'es'] }), 'es_CL');
  assert.equal(detectBrowserLocale({ language: 'es-ES' }), 'es_CL');
});

test('a browser that lists no language gets the default locale', () => {
  assert.equal(DEFAULT_LOCALE, 'en_US');
  assert.equal(detectBrowserLocale({}), 'en_US');
  assert.equal(detectBrowserLocale(undefined), 'en_US');
});
