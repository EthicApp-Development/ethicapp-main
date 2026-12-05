import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

import { formatAnonymizationDates, renderLegalTemplate } from './legalTemplate.js';

const CONTENT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../content');
const LOCALES = ['es_CL', 'en_US'];

function readContent(relativePath) {
  return readFileSync(path.join(CONTENT_DIR, relativePath), 'utf8');
}

function renderPrivacy(locale, { anonymizationDates = [], aiServices = false } = {}) {
  return renderLegalTemplate(readContent(`legal/privacy/${locale}.md`), {
    institutionName: 'Example University',
    privacyContact: 'privacy@example.com',
    anonymizationDates: formatAnonymizationDates(anonymizationDates, locale),
    aiServices
  });
}

describe('renderLegalTemplate', () => {
  test('replaces variables and leaves nothing for missing ones', () => {
    assert.strictEqual(
      renderLegalTemplate('By **{{ name }}**, {{missing}}.', { name: 'Example' }),
      'By **Example**, .'
    );
  });

  test('keeps the first branch of a block when the variable has a value', () => {
    const markdown = ['Before', '{{#if dates}}', 'On {{dates}}.', '{{else}}', 'Periodically.', '{{/if}}', 'After'].join('\n');

    assert.strictEqual(
      renderLegalTemplate(markdown, { dates: 'June 30' }),
      'Before\nOn June 30.\nAfter'
    );
  });

  test('keeps the else branch when the variable has no value', () => {
    const markdown = ['{{#if dates}}', 'On {{dates}}.', '{{else}}', 'Periodically.', '{{/if}}'].join('\n');

    for (const dates of [undefined, null, false, '']) {
      assert.strictEqual(renderLegalTemplate(markdown, { dates }), 'Periodically.');
    }
  });

  test('removes a conditional list item without splitting its list', () => {
    const markdown = ['- One', '{{#if ai}}', '- Two', '{{/if}}', '- Three'].join('\n');

    assert.strictEqual(renderLegalTemplate(markdown, { ai: false }), '- One\n- Three');
    assert.strictEqual(renderLegalTemplate(markdown, { ai: true }), '- One\n- Two\n- Three');
  });

  test('accepts indented directives and Windows line endings', () => {
    const markdown = '  {{#if ai}}\r\n- Two\r\n  {{/if}}\r\n- Three';

    assert.strictEqual(renderLegalTemplate(markdown, {}), '- Three');
  });

  test('renders with no variables at all', () => {
    assert.strictEqual(renderLegalTemplate('{{#if ai}}\nA\n{{/if}}\nB {{name}}'), 'B ');
  });
});

describe('formatAnonymizationDates', () => {
  test('returns an empty string without dates', () => {
    assert.strictEqual(formatAnonymizationDates([], 'es_CL'), '');
    assert.strictEqual(formatAnonymizationDates(undefined, 'en_US'), '');
  });

  test('writes one date in each locale', () => {
    assert.strictEqual(formatAnonymizationDates(['06-30'], 'es_CL'), '30 de junio');
    assert.strictEqual(formatAnonymizationDates(['06-30'], 'en_US'), 'June 30');
  });

  test('writes several dates in each locale', () => {
    assert.strictEqual(formatAnonymizationDates(['01-01', '07-01'], 'es_CL'), '1 de enero y 1 de julio');
    assert.strictEqual(formatAnonymizationDates(['01-01', '07-01'], 'en_US'), 'January 1 and July 1');
  });

  test('writes the leap day', () => {
    assert.strictEqual(formatAnonymizationDates(['02-29'], 'en_US'), 'February 29');
  });

  test('returns an empty string when an entry is not MM-DD', () => {
    assert.strictEqual(formatAnonymizationDates(['06-30', 'soon'], 'en_US'), '');
  });
});

describe('bundled privacy policy', () => {
  const AI_MENTION = /inteligencia artificial|artificial intelligence/i;
  const DATE_MENTION = /\b(enero|julio|january|july)\b/i;

  for (const locale of LOCALES) {
    test(`${locale}: states no date and no AI services for an installation that configures neither`, () => {
      const rendered = renderPrivacy(locale);

      assert.doesNotMatch(rendered, AI_MENTION);
      assert.doesNotMatch(rendered, DATE_MENTION);
      assert.doesNotMatch(rendered, /\d+ de [a-z]+|\b[A-Z][a-z]+ \d{1,2}\b/);
    });

    test(`${locale}: states the configured date and no other`, () => {
      const rendered = renderPrivacy(locale, { anonymizationDates: ['06-30'] });

      assert.match(rendered, locale === 'es_CL' ? /con fecha 30 de junio de cada año/ : /on June 30 of each year/);
      assert.doesNotMatch(rendered, DATE_MENTION);
    });

    test(`${locale}: mentions AI services three times for an installation that has them`, () => {
      const rendered = renderPrivacy(locale, { aiServices: true });

      assert.strictEqual(rendered.match(new RegExp(AI_MENTION.source, 'gi')).length, 3);
    });

    test(`${locale}: names the installation's institution where the text refers to it`, () => {
      const rendered = renderPrivacy(locale, { aiServices: true, anonymizationDates: ['06-30'] });

      assert.strictEqual(rendered.match(/Example University/g).length, 4);
    });

    test(`${locale}: leaves no template syntax behind`, () => {
      for (const facts of [{}, { aiServices: true, anonymizationDates: ['01-01', '07-01'] }]) {
        assert.doesNotMatch(renderPrivacy(locale, facts), /\{\{|\}\}/);
      }
    });
  }
});

describe('bundled texts', () => {
  const files = [
    ...LOCALES.map((locale) => `legal/privacy/${locale}.md`),
    ...LOCALES.map((locale) => `legal/terms/${locale}.md`),
    ...LOCALES.map((locale) => `notices/cookie/${locale}.md`),
    ...LOCALES.map((locale) => `notices/sign-up/${locale}.md`)
  ];

  test('cover every bundled Markdown file', () => {
    const onDisk = ['legal/privacy', 'legal/terms', 'notices/cookie', 'notices/sign-up']
      .flatMap((dir) => readdirSync(path.join(CONTENT_DIR, dir)).map((name) => `${dir}/${name}`))
      .filter((name) => name.endsWith('.md'))
      .sort();

    assert.deepStrictEqual([...files].sort(), onDisk);
  });

  for (const file of files) {
    test(`${file}: names no specific institution`, () => {
      assert.doesNotMatch(readContent(file), /valladolid|universidad de|university of/i);
    });

    test(`${file}: balances its conditional blocks`, () => {
      let open = false;
      for (const line of readContent(file).split('\n').map((entry) => entry.trim())) {
        if (/^\{\{\s*#if\s/.test(line)) {
          assert.strictEqual(open, false, 'blocks do not nest');
          open = true;
        } else if (/^\{\{\s*(else|\/if)\s*\}\}$/.test(line)) {
          assert.strictEqual(open, true, `${line} outside a block`);
          open = !line.includes('/if') ? open : false;
        } else {
          assert.doesNotMatch(line, /\{\{\s*(#if|else|\/if)/, 'a directive must be alone on its line');
        }
      }
      assert.strictEqual(open, false, 'unclosed block');
    });
  }
});
