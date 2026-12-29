import assert from 'node:assert/strict';
import test from 'node:test';
import { COMPONENT_CATALOGS } from '@ethicapp/shared/i18n/componentCatalogs.js';
import enUS from '../locales/en_US.js';
import esCL from '../locales/es_CL.js';
import { createTranslator } from '../translator.js';

const OWN_CATALOGS = { en_US: enUS, es_CL: esCL };

for (const [locale, componentCatalog] of Object.entries(COMPONENT_CATALOGS)) {
  test(`the translator gives every shared component text in ${locale}`, () => {
    const t = createTranslator(locale);

    for (const [key, text] of Object.entries(componentCatalog.sessionDetail)) {
      assert.equal(t(`sessionDetail.${key}`), text, key);
    }
  });

  test(`a shared component text this app also keeps is the same in ${locale}`, () => {
    const own = OWN_CATALOGS[locale].sessionDetail;
    const different = Object.keys(componentCatalog.sessionDetail)
      .filter((key) => key in own && own[key] !== componentCatalog.sessionDetail[key]);

    assert.deepEqual(different, []);
  });
}
