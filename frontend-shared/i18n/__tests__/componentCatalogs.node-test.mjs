import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { catalogText, placeholdersOf } from '../catalogs.js';
import { COMPONENT_CATALOGS } from '../componentCatalogs.js';

const SHARED_ROOT = fileURLToPath(new URL('../../', import.meta.url));
const SKIPPED_DIRECTORIES = new Set(['__tests__', 'tooling', 'node_modules']);

function sharedSourceFiles(directory = SHARED_ROOT) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);

    if (entry.isDirectory()) {
      return SKIPPED_DIRECTORIES.has(entry.name) ? [] : sharedSourceFiles(path);
    }

    return /\.(js|jsx)$/.test(entry.name) && entry.name !== 'componentCatalogs.js' ? [path] : [];
  });
}

const usedKeys = [...new Set(sharedSourceFiles().flatMap((file) => (
  [...readFileSync(file, 'utf8').matchAll(/['"`](sessionDetail\.[\w.]+)['"`]/g)].map((match) => match[1])
)))].sort();

test('the shared components use keys under sessionDetail', () => {
  assert.ok(usedKeys.includes('sessionDetail.videoPlay'), 'the key scan found the VideoFacade keys');
  assert.ok(usedKeys.includes('sessionDetail.caseDocumentPageLabel'), 'the key scan found the case document keys');
});

for (const [locale, catalog] of Object.entries(COMPONENT_CATALOGS)) {
  test(`every key a shared component uses has a text in ${locale}`, () => {
    assert.deepEqual(usedKeys.filter((key) => catalogText(catalog, key) === undefined), []);
  });
}

test('the catalogs hold no key that no shared component uses', () => {
  const catalogKeys = Object.keys(COMPONENT_CATALOGS.en_US.sessionDetail).map((key) => `sessionDetail.${key}`);

  assert.deepEqual(catalogKeys.sort(), usedKeys);
});

test('both locales hold the same keys, with the same placeholders', () => {
  const { en_US: english, es_CL: spanish } = COMPONENT_CATALOGS;

  assert.deepEqual(Object.keys(spanish.sessionDetail).sort(), Object.keys(english.sessionDetail).sort());

  for (const [key, text] of Object.entries(english.sessionDetail)) {
    assert.deepEqual(placeholdersOf(spanish.sessionDetail[key]), placeholdersOf(text), key);
  }
});
