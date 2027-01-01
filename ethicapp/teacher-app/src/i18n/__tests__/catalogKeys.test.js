import { describe, expect, it } from 'vitest';
import { catalogText, placeholdersOf } from '@ethicapp/shared/i18n/catalogs.js';
import { COMPONENT_CATALOGS } from '@ethicapp/shared/i18n/componentCatalogs.js';
import { TEACHER_SOURCE_CATALOGS } from '../catalogs.js';
import { keysMissingFrom, keysWithoutReader, quotedWords, staticTranslationKeys } from './translationKeys.js';

// The app's sources under src/, tests excluded, as text.
const SOURCES = Object.values(import.meta.glob(
  ['../../**/*.{js,jsx}', '!../../**/__tests__/**', '!../../**/*.test.{js,jsx}', '!../../test/**'],
  { query: '?raw', import: 'default', eager: true }
));
// The shared components' sources (frontend-shared/), tests excluded: the rich
// text editor reads its texts from the teacher catalogs.
const SHARED_SOURCES = Object.entries(import.meta.glob(
  '@ethicapp/shared/**/*.{js,jsx,mjs}',
  { query: '?raw', import: 'default', eager: true }
)).filter(([file]) => !/\/__tests__\/|\.test\.|\.node-test\./.test(file)).map(([, text]) => text);
const LOCALES = ['en_US', 'es_CL'];
const usedKeys = staticTranslationKeys(SOURCES);

// Keys the app builds from a prefix and a code the server or a model gives
// (`${prefix}${code}`), each with the module that builds it.
const BUILT_KEY_PREFIXES = [
  'takeout_import_error_', // profile/takeout/takeoutImport.js
  'takeout_import_outcome_', // profile/takeout/takeoutImport.js
  'takeout_import_total_', // profile/takeout/takeoutImport.js
  'takeout_import_reason_', // profile/takeout/takeoutImport.js
  'takeout_import_stage_', // profile/takeout/takeoutImport.js
  'takeout_import_kind_', // profile/takeout/takeoutImport.js
  'case_evaluation_criterion_', // cases/analyses/views/caseEvaluation.js
  'case_evaluation_evaluator_', // cases/analyses/views/caseEvaluation.js
  'service_setting_error_', // designs/editor/phase/ServiceSettingsForm.jsx, dashboard/rail/PhaseServiceList.jsx
  'service_setting_notice_', // designs/editor/phase/ServiceSettingsForm.jsx, dashboard/rail/PhaseServiceList.jsx
  'corrections_phase_status_', // dashboard/tabs/activityDesignView.js
  'corrections_phase_help_', // dashboard/tabs/activityDesignView.js
  'design_case_input_', // designs/model/designCaseInputs.js
  'rights_status_' // cases/model/caseViewBuilder.js, cases/model/casesSharedTable.js
];

// Keys read outside the app's sources: the backend's error page
// (ethicapp/backend/middleware/error-page.js) translates its message and its
// links from these catalogs.
const KEYS_READ_BY_THE_BACKEND = [
  '400_bad_request', '401_unauthorized', '403_forbidden', '404_not_found',
  '500_internal_server_error', 'xxx_unknown_error', 'login', 'register'
];

// React renders a translation as text, so markup in it would show as is.
const HTML_MARKUP = /<\/?[a-z][^>]*>|&(?:[a-z]+|#\d+|#x[\da-f]+);/i;

describe('the teacher catalogs (src/i18n/locales/)', () => {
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
    expect(usedKeys).toContain('teacher_workbench');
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

describe('every key of the teacher catalogs', () => {
  // A key passes when a source names it as a whole string literal, so a word
  // such as "status" passes through `role="status"` as well: the check finds
  // keys no source names at all, and a key that only looks used still needs
  // a look when it is suspected (#1626).
  it('has a reader: a source that names it, a built key\'s prefix, or the backend', () => {
    const words = quotedWords([...SOURCES, ...SHARED_SOURCES]);

    expect(Object.keys(TEACHER_SOURCE_CATALOGS.en_US).length).toBeGreaterThan(0);
    for (const locale of LOCALES) {
      expect(keysWithoutReader(Object.keys(TEACHER_SOURCE_CATALOGS[locale]), {
        words,
        prefixes: BUILT_KEY_PREFIXES,
        readElsewhere: KEYS_READ_BY_THE_BACKEND
      }), locale).toEqual([]);
    }
  });

  it('is in both locales', () => {
    expect(Object.keys(TEACHER_SOURCE_CATALOGS.es_CL).sort())
      .toEqual(Object.keys(TEACHER_SOURCE_CATALOGS.en_US).sort());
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

  it('finds the keys no source names', () => {
    const words = quotedWords([
      "t('named'); const KEYS = { a: \"in_a_map\" }; label(`in_template`);",
      "plural('cases_count', n); t(`built_${code}`); // the teacher's 'commented'"
    ]);
    const keys = ['named', 'in_a_map', 'in_template', 'cases_count_one', 'cases_count_other',
      'built_x', 'commented', 'backend_key', 'nowhere', 'nowhere_one'];

    expect(keysWithoutReader(keys, { words, prefixes: ['built_'], readElsewhere: ['backend_key'] }))
      .toEqual(['nowhere', 'nowhere_one']);
  });

  it('reports a key that one catalog lacks', () => {
    const english = { present: 'Present', only_english: 'Only English' };
    const spanish = { present: 'Presente' };
    const keys = staticTranslationKeys(["t('present'); t('only_english');"]);

    expect(keysMissingFrom(keys, english)).toEqual([]);
    expect(keysMissingFrom(keys, spanish)).toEqual(['only_english']);
  });
});
