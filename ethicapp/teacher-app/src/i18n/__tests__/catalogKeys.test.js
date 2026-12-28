import { describe, expect, it } from 'vitest';
import { catalogText, placeholdersOf } from '@ethicapp/shared/i18n/catalogs.js';
import { COMPONENT_CATALOGS } from '@ethicapp/shared/i18n/componentCatalogs.js';
import { TEACHER_SOURCE_CATALOGS } from '../catalogs.js';
import { keysMissingFrom, staticTranslationKeys } from './translationKeys.js';

// The app's sources under src/, tests excluded, as text.
const SOURCES = Object.values(import.meta.glob(
  ['../../**/*.{js,jsx}', '!../../**/__tests__/**', '!../../**/*.test.{js,jsx}', '!../../test/**'],
  { query: '?raw', import: 'default', eager: true }
));
const LOCALES = ['en_US', 'es_CL'];
const usedKeys = staticTranslationKeys(SOURCES);

// React renders a translation as text, so markup in it would show as is.
const HTML_MARKUP = /<\/?[a-z][^>]*>|&(?:[a-z]+|#\d+|#x[\da-f]+);/i;

describe('the teacher catalogs (ethicapp/frontend/assets/locales/)', () => {
  it('are flat maps of texts, which the shared translator reads by key', () => {
    for (const locale of LOCALES) {
      const entries = Object.entries(TEACHER_SOURCE_CATALOGS[locale]);

      expect(entries.length).toBeGreaterThan(0);
      expect(entries.filter(([key, text]) => key.includes('.') || typeof text !== 'string')).toEqual([]);
    }
  });

  it('do not shadow the shared components\' keys', () => {
    for (const locale of LOCALES) {
      expect(Object.keys(TEACHER_SOURCE_CATALOGS[locale])).not.toContain('sessionDetail');
    }
  });
});

describe('the keys the teacher app uses', () => {
  it('are found in its sources', () => {
    expect(usedKeys).toContain('teacher_app_placeholder_back');
  });

  it.each(LOCALES)('all have a text in %s', (locale) => {
    expect(keysMissingFrom(usedKeys, TEACHER_SOURCE_CATALOGS[locale], COMPONENT_CATALOGS[locale])).toEqual([]);
  });

  it('take the same placeholders in both locales, and hold no HTML', () => {
    const textOf = (locale, key) => (
      catalogText(TEACHER_SOURCE_CATALOGS[locale], key) ?? catalogText(COMPONENT_CATALOGS[locale], key)
    );

    for (const key of usedKeys) {
      expect(placeholdersOf(textOf('es_CL', key)), key).toEqual(placeholdersOf(textOf('en_US', key)));

      for (const locale of LOCALES) {
        expect(HTML_MARKUP.test(textOf(locale, key)), `${locale} ${key}`).toBe(false);
      }
    }
  });
});

describe('the key check', () => {
  it('finds literal keys and skips keys built at run time', () => {
    const sources = [
      "t('first_key'); t(\"second_key\", { count }); t(`third_key`);",
      'split(\'x\'); format("y"); t(`prefix_${name}`); t(variableKey);'
    ];

    expect(staticTranslationKeys(sources)).toEqual(['first_key', 'second_key', 'third_key']);
  });

  it('reports a key that one catalog lacks', () => {
    const english = { present: 'Present', only_english: 'Only English' };
    const spanish = { present: 'Presente' };
    const keys = staticTranslationKeys(["t('present'); t('only_english');"]);

    expect(keysMissingFrom(keys, english)).toEqual([]);
    expect(keysMissingFrom(keys, spanish)).toEqual(['only_english']);
  });
});
