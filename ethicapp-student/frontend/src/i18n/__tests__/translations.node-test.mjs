import assert from 'node:assert/strict';
import test from 'node:test';
import { COMPONENT_CATALOGS } from '@ethicapp/shared/i18n/componentCatalogs.js';
import enUS from '../locales/en_US.js';
import esCL from '../locales/es_CL.js';
import { createTranslator } from '../translator.js';

const OWN_CATALOGS = { en_US: enUS, es_CL: esCL };

// The shared catalogs' groups: `sessionDetail` and `phaseTimer` (#1560).
for (const [locale, componentCatalog] of Object.entries(COMPONENT_CATALOGS)) {
  test(`the translator gives every shared component text in ${locale}`, () => {
    const t = createTranslator(locale);

    for (const [group, texts] of Object.entries(componentCatalog)) {
      for (const [key, text] of Object.entries(texts)) {
        assert.equal(t(`${group}.${key}`), text, `${group}.${key}`);
      }
    }
  });

  test(`a shared component text this app also keeps is the same in ${locale}`, () => {
    const different = Object.entries(componentCatalog).flatMap(([group, texts]) => {
      const own = OWN_CATALOGS[locale][group] ?? {};
      return Object.keys(texts)
        .filter((key) => key in own && own[key] !== texts[key])
        .map((key) => `${group}.${key}`);
    });

    assert.deepEqual(different, []);
  });
}
